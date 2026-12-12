/**
 * Мок імпорту списку групи (S-10, контракт — `src/api/roster-import.ts`). Справжній core читає xlsx через POI; мок
 * файлів не розбирає: будь-яка таблиця .xlsx/.xls/.csv дає один і той самий «брудний» ДЕМО-аркуш (заголовок групи
 * зверху, порожній рядок, стовпець «Здобувач освіти», якого правила не знають). Вставлений текст мок розбирає
 * по-справжньому (TSV). Ролі стовпців: заголовки за синонімами (правила), решту — «ШІ» за формою значень, коли
 * ціль `STUDENT_LIST_LAYOUT` увімкнена (`GET /api/capabilities`). Перевірку рядків робить мок вставки
 * `POST /api/admin/students/bulk` (contingent.ts): тут лише складаємо з таблиці TSV зі стовпцями, які він знає.
 *
 * ДЕМО-дані: усі імена ЗГЕНЕРОВАНІ (три — студенти демо-групи 4КІ1 з fixtures/students.ts, решта вигадані),
 * номери заліковок, адреси й телефони вигадані.
 */
import { http, HttpResponse } from 'msw';
import type { CapabilitiesDto } from '@/api/assist';
import type {
  RosterColumnDto,
  RosterColumnRole,
  RosterGroupBulkDto,
  RosterImportApplyRequest,
  RosterImportPreviewDto,
  RosterMappingDto,
  RosterMappingSource,
} from '@/api/roster-import';
import type { BulkStudentsRequest, BulkStudentsResultDto, FieldErrorDto, ProblemDetail, Uuid } from '@/api/types';
import { findGroup, findGroupByCode, generatedStudents, groupRef } from '../fixtures';
import { apiPath, badRequest, problem, readJson } from '../kit';
import { createMockStore } from '../store';

const FILE_MAX_BYTES = 20 * 1024 * 1024;
const PREVIEW_ROWS = 3;

// ───────────────────────── ДЕМО-аркуш ─────────────────────────

const [first, second, third] = generatedStudents(3).map((s) => `${s.lastName} ${s.firstName} ${s.middleName}`);

/** Аркуш «Список» з «брудною» шапкою, як у справжніх списках відділень (структура, не дані). */
export const DEMO_SHEET: readonly (readonly string[])[] = [
  ['Список здобувачів освіти групи 4КІ1'],
  ['Спеціальність 123 Компʼютерна інженерія, денна форма'],
  [],
  ['№ з/п', 'Здобувач освіти', 'Номер залік. книжки', 'Ел. пошта', 'Тел.', 'Форма фін.', 'П/г', 'Примітка'],
  ['1', first ?? '', 'КІ-23-001', '', '+380 67 000 00 01', 'бюджет', '1', ''],
  ['2', second ?? '', 'КІ-23-002', 'student.demo2@example.com', '+380 67 000 00 02', 'бюджет', '2', 'староста'],
  ['3', third ?? '', 'КІ-23-003', '', '+380 67 000 00 03', 'бюджет', '1', ''],
  ['4', 'Нестеренко Ілля Олегович', 'КІ-26-901', 'illia.demo@example.com', '+380 67 000 00 04', 'контракт', '1', 'з 4КІ2'],
  ['5', 'Кириленко Мирослава Андріївна', 'КІ-26-902', '', '+380 67 000 00 05', 'бюджет', '2', ''],
  ['6', 'Федорчук Остап Ігорович', 'КІ-26-903', 'ostap.demo@example', '+380 67 000 00 06', 'бюджет', '2', ''],
  ['7', 'Демченко Злата Романівна', 'КІ-26-904', '', '+380 67 000 00 07', 'к', '1', ''],
];
export const DEMO_SHEETS = ['Список', 'Аркуш2'];

// ───────────────────────── Розпізнавання ─────────────────────────

/** Ролі за текстом заголовка (правила). Порядок важливий: «підгрупа» раніше за «група». */
const HEADER_RULES: ReadonlyArray<[RegExp, RosterColumnRole]> = [
  [/^(№|n|#)(\s*з\/?п)?$|^з\/п$/i, 'ROW_NUMBER'],
  [/піб|прізвище,?\s*ім|^студент/i, 'FULL_NAME'],
  [/по\s*батькові/i, 'MIDDLE_NAME'],
  [/прізвище/i, 'LAST_NAME'],
  [/^ім[ʼ'’]?я/i, 'FIRST_NAME'],
  [/залік|книжк/i, 'RECORD_BOOK'],
  [/mail|пошт/i, 'EMAIL'],
  [/тел/i, 'PHONE'],
  [/фін|бюджет|контракт/i, 'FUNDING'],
  [/підгруп|^п\/г$/i, 'SUBGROUP'],
  [/груп/i, 'GROUP'],
  [/народж/i, 'BIRTH_DATE'],
  [/примітк|коментар/i, 'NOTE'],
];

export function headerRole(cell: string): RosterColumnRole | null {
  const text = cell.trim();
  if (!text) return null;
  return HEADER_RULES.find(([re]) => re.test(text))?.[1] ?? null;
}

const NAME_RE = /^[А-ЯІЇЄҐ][а-яіїєґʼ'’-]+(\s+[А-ЯІЇЄҐ][а-яіїєґʼ'’-]+){1,2}$/u;

/** Роль за формою значень стовпця («ШІ» мока; справжній бачить лише маски). */
export function shapeRole(values: readonly string[]): RosterColumnRole {
  const filled = values.map((v) => v.trim()).filter(Boolean);
  if (filled.length === 0) return 'IGNORE';
  const share = (test: (v: string) => boolean) => filled.filter(test).length / filled.length;
  if (share((v) => v.includes('@')) >= 0.6) return 'EMAIL';
  if (share((v) => NAME_RE.test(v)) >= 0.6) return 'FULL_NAME';
  if (share((v) => /^\+?[\d\s()-]{10,}$/.test(v)) >= 0.6) return 'PHONE';
  if (share((v) => /^\d{1,2}\.\d{1,2}\.\d{4}$/.test(v)) >= 0.6) return 'BIRTH_DATE';
  if (share((v) => /^[1-4]$/.test(v)) >= 0.8) return 'SUBGROUP';
  if (share((v) => /^\d+\.?$/.test(v)) >= 0.8) return 'ROW_NUMBER';
  if (share((v) => /^[А-ЯІЇЄҐA-Z]{1,3}-?\d{2}-?\d{2,4}$/u.test(v)) >= 0.6) return 'RECORD_BOOK';
  return 'NOTE';
}

const UNIQUE_SKIP: ReadonlySet<RosterColumnRole> = new Set(['IGNORE', 'NOTE']);

interface Layout {
  headerRow: number | null;
  firstDataRow: number;
  lastDataRow: number | null;
  columns: RosterColumnDto[];
  source: RosterMappingSource;
  confidence: number;
}

/** Структура таблиці: рядок заголовка, діапазон рядків, ролі стовпців. `ai` — режим цілі ШІ. */
export function detectLayout(table: readonly (readonly string[])[], ai: 'LIVE' | 'DEMO' | 'OFF'): Layout {
  const scan = Math.min(table.length, 10);
  let headerIndex: number | null = null;
  for (let i = 0; i < scan; i += 1) {
    const hits = (table[i] ?? []).filter((cell) => headerRole(cell) !== null).length;
    if (hits >= 2) {
      headerIndex = i;
      break;
    }
  }
  const dataStart = headerIndex === null ? table.findIndex((row) => row.some((c) => c.trim() !== '')) : headerIndex + 1;
  const start = Math.max(0, dataStart);
  let end = table.length - 1;
  while (end >= start && !(table[end] ?? []).some((c) => c.trim() !== '')) end -= 1;
  const data = table.slice(start, end + 1).filter((row) => row.some((c) => c.trim() !== ''));
  const width = Math.max(0, ...table.slice(headerIndex ?? start).map((row) => row.length));
  const header = headerIndex === null ? [] : (table[headerIndex] ?? []);

  const used = new Set<RosterColumnRole>();
  const take = (role: RosterColumnRole | null): RosterColumnRole | null => {
    if (!role) return null;
    if (!UNIQUE_SKIP.has(role) && used.has(role)) return null;
    used.add(role);
    return role;
  };
  const columns: RosterColumnDto[] = [];
  let guessed = false;
  for (let index = 0; index < width; index += 1) {
    const values = data.map((row) => row[index] ?? '');
    const headerText = (header[index] ?? '').trim() || null;
    // без рядка заголовка правила дивляться на форму імен, e-mail і номерів, як core для вставки
    let role = take(headerText ? headerRole(headerText) : headerIndex === null ? shapeRole(values) : null);
    let confidence = role ? 0.95 : 0;
    if (!role && ai !== 'OFF') {
      role = take(shapeRole(values));
      if (role) {
        confidence = 0.8;
        guessed = true;
      }
    }
    columns.push({
      index,
      header: headerText,
      samples: values.filter((v) => v.trim() !== '').slice(0, PREVIEW_ROWS),
      role: role ?? 'IGNORE',
      confidence,
    });
  }
  const known = columns.filter((c) => c.confidence > 0).length;
  return {
    headerRow: headerIndex === null ? null : headerIndex + 1,
    firstDataRow: start + 1,
    lastDataRow: end >= start ? end + 1 : null,
    columns,
    source: guessed ? (ai === 'LIVE' ? 'AI' : 'DEMO') : 'RULES',
    confidence: columns.length === 0 ? 0 : Math.round((known / columns.length) * 100) / 100,
  };
}

// ───────────────────────── Стан ─────────────────────────

interface Suggestion {
  id: Uuid;
  table: string[][];
  sheet: string | null;
  sheets: string[];
  layout: Layout;
  version: number;
}

const suggestions = createMockStore<Map<Uuid, Suggestion>>(() => new Map());

// ───────────────────────── Перевірка ─────────────────────────

const has = (columns: readonly RosterColumnDto[], role: RosterColumnRole) => columns.some((c) => c.role === role);
const cell = (row: readonly string[], columns: readonly RosterColumnDto[], role: RosterColumnRole) => {
  const column = columns.find((c) => c.role === role);
  return column ? (row[column.index] ?? '').trim() : '';
};

function nameOf(row: readonly string[], columns: readonly RosterColumnDto[]): string {
  if (has(columns, 'FULL_NAME')) return cell(row, columns, 'FULL_NAME').replace(/\s+/g, ' ');
  return ['LAST_NAME', 'FIRST_NAME', 'MIDDLE_NAME']
    .map((role) => cell(row, columns, role as RosterColumnRole))
    .filter(Boolean)
    .join(' ');
}

/** Проблеми ролей (400 від справжнього core — `ROSTER_MAPPING_INVALID`). */
function roleErrors(columns: readonly RosterColumnDto[]): string[] {
  const errors: string[] = [];
  const counts = new Map<RosterColumnRole, number>();
  for (const c of columns) counts.set(c.role, (counts.get(c.role) ?? 0) + 1);
  for (const [role, count] of counts) if (count > 1 && !UNIQUE_SKIP.has(role)) errors.push(`Роль «${role}» позначено в ${count} стовпцях.`);
  const full = has(columns, 'FULL_NAME');
  const parts = has(columns, 'LAST_NAME') || has(columns, 'FIRST_NAME') || has(columns, 'MIDDLE_NAME');
  if (full && parts) errors.push('ПІБ і окремі частини імені разом позначати не можна.');
  return errors;
}

function missingRoles(columns: readonly RosterColumnDto[]): RosterColumnRole[] {
  return has(columns, 'FULL_NAME') || (has(columns, 'LAST_NAME') && has(columns, 'FIRST_NAME')) ? [] : ['FULL_NAME'];
}

/** Рядки → TSV зі стовпцями, які знає вставка: ПІБ, залікова, e-mail, фінансування, підгрупа. */
function toTsv(rows: readonly (readonly string[])[], columns: readonly RosterColumnDto[]): string {
  const lines = rows.map((row) =>
    [nameOf(row, columns), cell(row, columns, 'RECORD_BOOK'), cell(row, columns, 'EMAIL'), cell(row, columns, 'FUNDING'), cell(row, columns, 'SUBGROUP')].join('\t'),
  );
  return ['ПІБ\tНомер залікової книжки\tE-mail\tФінансування\tПідгрупа', ...lines].join('\n');
}

interface Params {
  groupId: Uuid | null;
  enrolledOn: string;
  orderRef: string | null;
}

/** Помилка вставки → одне речення для групи. */
function bulkProblem(body: ProblemDetail | null): string {
  const fields = Array.isArray(body?.errors) ? body.errors.map((e) => e.message) : [];
  return [body?.detail ?? 'Не вдалося перевірити список.', ...fields].join(' ');
}

async function runBulk(origin: string, body: BulkStudentsRequest, dryRun: boolean): Promise<BulkStudentsResultDto | string> {
  const response = await fetch(new URL(`${apiPath('/admin/students/bulk')}?dryRun=${dryRun}`, origin), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer mock-dev-staff' },
    body: JSON.stringify(body),
  });
  if (response.ok) return (await response.json()) as BulkStudentsResultDto;
  return bulkProblem((await response.json().catch(() => null)) as ProblemDetail | null);
}

/** Перевірка (або запис) по групах. Без ролей імені — нічого не перевіряємо, лише кажемо, чого бракує. */
async function check(origin: string, s: Suggestion, columns: RosterColumnDto[], params: Params, dryRun: boolean): Promise<RosterImportPreviewDto> {
  const { layout } = s;
  // номер рядка таблиці (з 1) іде разом з рядком: у відповіді `line` — рядок файлу, а не TSV
  const data = s.table
    .map((cells, i) => ({ cells, line: i + 1 }))
    .slice(layout.firstDataRow - 1, layout.lastDataRow ?? undefined)
    .filter(({ cells }) => cells.some((c) => c.trim() !== ''));
  const missing = missingRoles(columns);
  const byGroup = new Map<string, { cells: string[]; line: number }[]>();
  const chosen = params.groupId ? findGroup(params.groupId) : undefined;
  for (const row of data) {
    const code = has(columns, 'GROUP') ? cell(row.cells, columns, 'GROUP') || (chosen?.code ?? '') : (chosen?.code ?? '');
    byGroup.set(code, [...(byGroup.get(code) ?? []), row]);
  }
  const bulk: RosterGroupBulkDto[] = [];
  for (const [code, rows] of byGroup) {
    const group = code ? findGroupByCode(code) : undefined;
    const entry: RosterGroupBulkDto = { groupCode: code || '—', group: group ? groupRef(group) : null, rows: rows.length, result: null, problem: null };
    if (!code) entry.problem = 'Оберіть групу: у файлі немає стовпця з кодом групи.';
    else if (!group) entry.problem = `Групи «${code}» немає в довіднику. Виправте код у файлі або додайте групу.`;
    else if (missing.length > 0) entry.problem = 'Позначте стовпець з ПІБ — тоді перевіримо рядки.';
    else {
      const tsv = toTsv(
        rows.map((r) => r.cells),
        columns,
      );
      const outcome = await runBulk(origin, { groupId: group.id, enrolledOn: params.enrolledOn, orderRef: params.orderRef, text: tsv }, dryRun);
      if (typeof outcome === 'string') entry.problem = outcome;
      // рядок TSV n (1 — заголовок) → рядок файлу
      else entry.result = { ...outcome, rows: outcome.rows.map((r) => ({ ...r, line: rows[r.line - 2]?.line ?? r.line })) };
    }
    bulk.push(entry);
  }
  const warnings: string[] = [];
  const skipped = columns.filter((c) => c.role === 'PHONE' || c.role === 'BIRTH_DATE').map((c) => c.header ?? `стовпець ${c.index + 1}`);
  if (skipped.length > 0) warnings.push(`Не зберігаються: ${skipped.join(', ').replace(/\.$/, '')}.`);
  return {
    suggestionId: s.id,
    version: s.version,
    dryRun,
    mapping: { sheet: s.sheet, sheets: s.sheets, headerRow: layout.headerRow, firstDataRow: layout.firstDataRow, lastDataRow: layout.lastDataRow, nameOrder: 'LAST_FIRST_MIDDLE', columns } satisfies RosterMappingDto,
    mappingSource: layout.source,
    confidence: layout.confidence,
    missingRoles: missing,
    warnings,
    bulk,
    canApply: missing.length === 0 && bulk.length > 0 && bulk.every((b) => b.result?.canApply === true),
  };
}

async function aiMode(origin: string): Promise<'LIVE' | 'DEMO' | 'OFF'> {
  const response = await fetch(new URL(apiPath('/capabilities'), origin), { headers: { Authorization: 'Bearer mock-dev-staff' } });
  if (!response.ok) return 'OFF';
  const dto = (await response.json()) as CapabilitiesDto;
  return dto.ai.purposes.STUDENT_LIST_LAYOUT ?? 'OFF';
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function formParams(form: FormData): Params {
  const text = (name: string) => {
    const value = form.get(name);
    return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
  };
  return { groupId: text('groupId'), enrolledOn: text('enrolledOn') ?? '', orderRef: text('orderRef') };
}

function paramErrors(params: Params): FieldErrorDto[] {
  const errors: FieldErrorDto[] = [];
  if (!ISO_DATE.test(params.enrolledOn)) errors.push({ field: 'enrolledOn', message: 'Дата у форматі РРРР-ММ-ДД' });
  if (params.groupId && !findGroup(params.groupId)) errors.push({ field: 'groupId', message: 'Групу не знайдено.' });
  return errors;
}

// ───────────────────────── Обробники ─────────────────────────

export const handlers = [
  http.get(apiPath('/admin/students/import/template.xlsx'), () =>
    // мок віддає лише заголовок xlsx-контейнера: справжній шаблон будує core (POI)
    new HttpResponse(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent('Шаблон списку групи.xlsx')}`,
      },
    }),
  ),

  http.post(apiPath('/admin/students/import/preview'), async ({ request }) => {
    const form = await request.formData();
    const params = formParams(form);
    const errors = paramErrors(params);
    const file = form.get('file');
    const text = form.get('text');
    let table: string[][];
    let sheet: string | null = null;
    let sheets: string[] = [];
    if (file instanceof File) {
      const ext = (file.name.split('.').pop() ?? '').toLowerCase();
      if (file.size > FILE_MAX_BYTES) return problem({ status: 413, code: 'ROSTER_FILE_TOO_LARGE', detail: 'Файл більший за 20 МБ.' });
      if (!['xlsx', 'xls', 'csv'].includes(ext)) {
        return problem({
          status: 422,
          slug: 'business-rule',
          code: 'ROSTER_FORMAT_UNSUPPORTED',
          detail: ext === 'ods' ? 'Файли ODS не читаються: збережіть таблицю як .xlsx.' : 'Підходять лише файли .xlsx, .xls або .csv.',
        });
      }
      table = DEMO_SHEET.map((row) => [...row]);
      if (ext !== 'csv') {
        sheet = 'Список';
        sheets = DEMO_SHEETS;
      }
    } else if (typeof text === 'string' && text.trim() !== '') {
      table = text.split(/\r?\n/).map((line) => line.split('\t').map((c) => c.trim().replace(/^"(.*)"$/s, '$1')));
    } else {
      errors.push({ field: 'file', message: 'Додайте файл або вставте рядки з таблиці.' });
      table = [];
    }
    if (errors.length > 0) return badRequest('Перевірте дані імпорту.', errors);
    const layout = detectLayout(table, await aiMode(request.url));
    if (layout.lastDataRow === null) return problem({ status: 422, slug: 'business-rule', code: 'ROSTER_EMPTY', detail: 'У таблиці не знайшлося жодного рядка зі студентом.' });
    const suggestion: Suggestion = { id: crypto.randomUUID(), table, sheet, sheets, layout, version: 1 };
    suggestions.get().set(suggestion.id, suggestion);
    return HttpResponse.json(await check(request.url, suggestion, layout.columns, params, true));
  }),

  http.post(apiPath('/admin/students/import/apply'), async ({ request }) => {
    const dryRun = new URL(request.url).searchParams.get('dryRun') === 'true';
    const body = await readJson<RosterImportApplyRequest>(request);
    const s = body?.suggestionId ? suggestions.get().get(body.suggestionId) : undefined;
    if (!s) throw problem({ status: 404, code: 'ROSTER_IMPORT_EXPIRED', detail: 'Сервер уже не памʼятає цей файл. Завантажте його ще раз.' });
    if (body.version !== s.version) {
      throw problem({ status: 409, code: 'ROSTER_IMPORT_CHANGED', detail: 'Перевірку вже оновлено в іншій вкладці. Перевірте список ще раз.' });
    }
    const params: Params = { groupId: body.groupId ?? null, enrolledOn: body.enrolledOn, orderRef: body.orderRef?.trim() || null };
    const errors = paramErrors(params);
    const indexes = new Set(s.layout.columns.map((c) => c.index));
    (body.overrides ?? []).forEach((o, i) => {
      if (!indexes.has(o.index)) errors.push({ field: `overrides[${i}].index`, message: 'Такого стовпця в таблиці немає.' });
    });
    if (errors.length > 0) throw badRequest('Перевірте дані імпорту.', errors);
    const overrides = new Map((body.overrides ?? []).map((o) => [o.index, o.role]));
    const columns = s.layout.columns.map((c) => (overrides.has(c.index) ? { ...c, role: overrides.get(c.index) as RosterColumnRole, confidence: 1 } : c));
    const invalid = roleErrors(columns);
    if (invalid.length > 0) {
      throw problem({ status: 422, slug: 'business-rule', code: 'ROSTER_MAPPING_INVALID', detail: invalid.join(' '), errors: [{ field: 'overrides', message: invalid.join(' ') }] });
    }
    if (dryRun) {
      s.version += 1;
      return HttpResponse.json(await check(request.url, s, columns, params, true));
    }
    const checked = await check(request.url, s, columns, params, true);
    if (!checked.canApply) {
      throw problem({ status: 422, slug: 'business-rule', code: 'ROSTER_IMPORT_INVALID', detail: 'У списку є помилки. Нічого не збережено.' });
    }
    const saved = await check(request.url, s, columns, params, false);
    suggestions.get().delete(s.id);
    return HttpResponse.json(saved);
  }),
];

/** Для тестів: чи памʼятає мок пропозицію. */
export function hasMockSuggestion(id: Uuid): boolean {
  return suggestions.get().has(id);
}
