/**
 * Mock API of the Sheets journal migration (A-01, contract: lane 3-5a `SheetMigrationController`, web 3-5b):
 * POST …/migration/preview (multipart), POST …/migration/apply (`dryRun`), GET …/migration/imports and
 * POST …/migration/imports/{importId}/undo.
 *
 * The mock sits on top of the gradebook mock, as `SheetMigrationService` sits on the journal in core: it reads the
 * gradebook with a plain GET …/gradebooks/{id} (role, columns, roster, entries, revision) and writes with a plain
 * POST …/entries/batch (so 403, subgroup rules, «пара ще не почалася» and the audit are the gradebook mock's own).
 * Core writes source IMPORT through `EntryBatchService`; the public batch API refuses that source, so the mock
 * writes as PASTE (the closest public source) — the audit source is the only difference. The undo is one atomic batch with `baseVersion` per cell, exactly like core.
 *
 * The mock does not parse workbooks (the web has no spreadsheet reader). Whatever .xlsx/.xls/.csv arrives, it
 * builds the same deterministic «messy» sheet from the gradebook: dates written «24.вер.», «01.Жов», «09.24»;
 * one column one day off (placed on the nearest free lesson, TIMETABLE), one placed by AI with low confidence,
 * one nobody can place (UNRESOLVED), КП and «Сер.» skipped; one name with a typo (FUZZY), one with initials
 * (NORMALISED), one not in the group (NONE), one repeated row (merged), one value «5+» (INVALID). Names are the
 * generated students of the gradebook mock, never real people.
 *
 * File problems for tests: `.ods` → 422 SHEETS_FORMAT_UNSUPPORTED, an empty file → 422 SHEETS_EMPTY, a name with
 * «layout-missing» → 422 SHEETS_LAYOUT_NOT_FOUND, over 20 MB → 413 SHEETS_FILE_TOO_LARGE.
 */
import { http, HttpResponse } from 'msw';
import type {
  SheetsApplyRequest,
  SheetsApplyResultDto,
  SheetsCellDto,
  SheetsCellState,
  SheetsColumnDto,
  SheetsColumnKind,
  SheetsColumnStatus,
  SheetsImportDto,
  SheetsPreviewDto,
  SheetsStudentMatch,
  SheetsStudentRowDto,
  SheetsSummaryDto,
  SheetsTargetDto,
  SheetsUndoResultDto,
} from '@/api/sheets-migration';
import type {
  GradebookColumnDto,
  GradebookDto,
  GradebookEntryBatchRequest,
  GradebookEntryBatchResponse,
  GradebookEntryDto,
  GradebookEntryOp,
  GradebookStudentDto,
  IsoDate,
  Uuid,
} from '@/api/types';
import { addDays } from '@/lib/date';
import { mockId } from '../ids';
import { apiPath, badRequest, problem, readJson } from '../kit';
import { createMockStore } from '../store';

const MAX_BYTES = 20 * 1024 * 1024;
const BATCH_MAX = 500;
const HEADER_ROW = 3;
const SHEETS = ['Журнал', 'Пропуски'];
/** See the file comment: the public batch API does not take IMPORT. */
const WRITE_SOURCE = 'PASTE' as const;
const KP_REASON = 'Перенесено з Google Sheets';
const MONTHS_LOWER = ['січ.', 'лют.', 'бер.', 'квіт.', 'трав.', 'черв.', 'лип.', 'серп.', 'вер.', 'жовт.', 'лист.', 'груд.'];
const MONTHS_TITLE = ['Січ', 'Лют', 'Бер', 'Кві', 'Тра', 'Чер', 'Лип', 'Сер', 'Вер', 'Жов', 'Лис', 'Гру'];
/** How many past lessons the synthetic sheet covers. */
const SHEET_LESSONS = 12;

// ───────────────────────── State ─────────────────────────

interface SheetColumn {
  index: number;
  header: string;
  kind: SheetsColumnKind;
  status: SheetsColumnStatus;
  targetColumnId: Uuid | null;
  sheetDate: IsoDate | null;
  confidence: number;
  note: string | null;
  /** Values by sheet row. */
  values: Map<number, string>;
}

interface SheetRow {
  row: number;
  name: string;
  match: SheetsStudentMatch;
  studentId: Uuid | null;
  candidates: Uuid[];
  similarity: number;
  mergedInto: number | null;
}

interface Session {
  id: Uuid;
  gradebookId: Uuid;
  fileName: string;
  sheet: string;
  revision: number;
  columns: SheetColumn[];
  rows: SheetRow[];
}

interface ImportItem {
  columnId: Uuid;
  studentId: Uuid;
  /** Value before the import; null — the cell was empty. */
  before: { grade: number | null; markCode: string | null; overrideReason: string | null } | null;
  versionAfter: number;
}

interface ImportRecord extends Omit<SheetsImportDto, 'undoable'> {
  gradebookId: Uuid;
  items: ImportItem[];
}

const sessions = createMockStore<Map<Uuid, Session>>(() => new Map());
const imports = createMockStore<ImportRecord[]>(() => []);
let sessionSeq = 0;

// ───────────────────────── Gradebook through its mock ─────────────────────────

async function passThrough(response: Response): Promise<never> {
  throw new Response(await response.text(), {
    status: response.status,
    headers: { 'Content-Type': response.headers.get('Content-Type') ?? 'application/problem+json' },
  });
}

function forwardHeaders(request: Request): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const auth = request.headers.get('Authorization');
  if (auth) headers.Authorization = auth;
  return headers;
}

async function readGradebook(request: Request, id: string): Promise<GradebookDto> {
  const response = await fetch(new URL(apiPath(`/me/journal/gradebooks/${id}`), request.url), { headers: forwardHeaders(request) });
  if (!response.ok) return passThrough(response);
  return (await response.json()) as GradebookDto;
}

async function postBatch(request: Request, id: string, body: GradebookEntryBatchRequest): Promise<GradebookEntryBatchResponse | Response> {
  const response = await fetch(new URL(apiPath(`/me/journal/gradebooks/${id}/entries/batch`), request.url), {
    method: 'POST',
    headers: { ...forwardHeaders(request), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (response.status === 422) return response;
  if (!response.ok) return passThrough(response);
  return (await response.json()) as GradebookEntryBatchResponse;
}

/** Owner and ADMIN only, as `JournalAccess.resolveForManagement` in core. */
function requireManager(gradebook: GradebookDto): void {
  const role = gradebook.gradebook.role;
  if (role !== 'OWNER' && role !== 'ADMIN') {
    throw problem({ status: 403, slug: 'forbidden', code: 'JOURNAL_NOT_OWNER', detail: 'Переносити журнал із Google Sheets може лише викладач цього журналу.' });
  }
}

function requireReason(gradebook: GradebookDto, reason: string | null | undefined): string | null {
  const stripped = reason?.trim() || null;
  if (gradebook.writeNeedsReason && !stripped) throw badRequest('Перевірте запит.', [{ field: 'reason', message: 'Вкажіть причину: адміністратор змінює чужий журнал.' }]);
  return stripped;
}

// ───────────────────────── The synthetic sheet ─────────────────────────

/** Deterministic 0..1 from a key (FNV-1a). */
function noise(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 10000) / 10000;
}

function letter(index: number): string {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    out = String.fromCharCode(65 + rest) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function messyDate(iso: IsoDate, style: number): string {
  const [, m, d] = iso.split('-').map(Number) as [number, number, number];
  const dd = String(d).padStart(2, '0');
  const mm = String(m).padStart(2, '0');
  switch (style % 4) {
    case 0:
      return `${d}.${MONTHS_LOWER[m - 1]}`;
    case 1:
      return `${dd}.${MONTHS_TITLE[m - 1]}`;
    case 2:
      return `${mm}.${dd}`;
    default:
      return `${dd}.${mm}`;
  }
}

function gradeRange(gradebook: GradebookDto): { min: number; max: number } {
  const scale = gradebook.scale;
  if (scale) return { min: Math.max(scale.min, scale.max >= 12 ? 4 : 2), max: scale.max };
  return gradebook.gradebook.gradeScale === 'TWELVE' ? { min: 4, max: 12 } : { min: 2, max: 5 };
}

function cellValue(gradebook: GradebookDto, key: string): string | null {
  const roll = noise(key);
  if (roll < 0.16) return null;
  if (roll < 0.26) return 'н';
  const { min, max } = gradeRange(gradebook);
  return String(min + Math.floor(noise(`${key}|g`) * (max - min + 1)));
}

function activeStudents(gradebook: GradebookDto): GradebookStudentDto[] {
  return gradebook.students.filter((s) => s.memberTo === null).sort((a, b) => a.position - b.position);
}

function pastLessons(gradebook: GradebookDto): GradebookColumnDto[] {
  return gradebook.columns
    .filter((c) => c.kind === 'LESSON' && c.state === 'ACTIVE' && c.writable && c.subgroupNumber === 0)
    .sort((a, b) => (a.date === b.date ? (a.pair ?? 0) - (b.pair ?? 0) : a.date < b.date ? -1 : 1))
    .slice(0, SHEET_LESSONS);
}

function typo(name: string): string {
  // swap two inner letters of the surname: «Мельник» → «Мелньик»
  const [last = name, ...rest] = name.split(' ');
  if (last.length < 5) return `${last}о ${rest.join(' ')}`.trim();
  const chars = [...last];
  [chars[3], chars[4]] = [chars[4] as string, chars[3] as string];
  return [chars.join(''), ...rest].join(' ');
}

function buildSession(gradebook: GradebookDto, fileName: string, sheet: string): Session {
  const lessons = pastLessons(gradebook);
  const students = activeStudents(gradebook);
  const kpColumn = gradebook.columns.find((c) => c.kind === 'CONTROL_PERIOD' && c.state === 'ACTIVE');

  // rows: header at 3 (month band at 2), students from 4, then one stranger and one repeated row
  const rows: SheetRow[] = students.map((s, i) => {
    const row = HEADER_ROW + 1 + i;
    const base = { row, candidates: [] as Uuid[], mergedInto: null };
    if (i === 2) return { ...base, name: typo(`${s.student.lastName} ${s.student.firstName}`), match: 'FUZZY' as const, studentId: s.student.id, candidates: [s.student.id], similarity: 0.86 };
    if (i === 4) return { ...base, name: s.student.shortName, match: 'NORMALISED' as const, studentId: s.student.id, similarity: 0.97 };
    return { ...base, name: `${s.student.lastName} ${s.student.firstName}`, match: 'EXACT' as const, studentId: s.student.id, similarity: 1 };
  });
  const after = HEADER_ROW + 1 + students.length;
  rows.push({ row: after, name: 'Олійник Марта', match: 'NONE', studentId: null, candidates: students.slice(0, 2).map((s) => s.student.id), similarity: 0.41, mergedInto: null });
  const repeated = students[1];
  if (repeated) {
    rows.push({ row: after + 1, name: `${repeated.student.lastName} ${repeated.student.firstName}`, match: 'EXACT', studentId: repeated.student.id, candidates: [], similarity: 1, mergedInto: HEADER_ROW + 2 });
  }

  const columns: SheetColumn[] = [];
  let index = 0;
  const push = (column: Omit<SheetColumn, 'index' | 'values'>, fill: boolean) => {
    const values = new Map<number, string>();
    if (fill) {
      for (const r of rows) {
        const value = cellValue(gradebook, `${gradebook.gradebook.id}|${column.header}|${r.studentId ?? r.name}`);
        if (value !== null) values.set(r.row, value);
      }
    }
    columns.push({ ...column, index, values });
    index += 1;
  };

  push({ header: '№', kind: 'NUMBER', status: 'SKIPPED', targetColumnId: null, sheetDate: null, confidence: 1, note: 'Номер рядка — не переносимо.' }, false);
  index += 1; // B: the student names
  lessons.forEach((lesson, i) => {
    const shifted = i === 3;
    const byAi = i === 6;
    const lost = i === 9;
    const date = shifted ? addDays(lesson.date, -1) : lesson.date;
    if (lost) {
      push({
        header: 'Л.р.?',
        kind: 'LAB',
        status: 'UNRESOLVED',
        targetColumnId: null,
        sheetDate: null,
        confidence: 0,
        note: 'Заголовок без дати, і вільної пари поруч немає. Виберіть пару самі або пропустіть стовпець.',
      }, true);
      return;
    }
    push({
      header: byAi ? `Пр.${i}` : messyDate(date, i),
      kind: byAi ? 'LAB' : 'LESSON',
      status: shifted ? 'TIMETABLE' : byAi ? 'AI' : 'RULES',
      targetColumnId: lesson.id,
      sheetDate: byAi ? null : date,
      confidence: shifted ? 0.84 : byAi ? 0.62 : 0.97,
      note: shifted ? `Пари ${date.slice(8)}.${date.slice(5, 7)} у розкладі немає. Найближча вільна — наступного дня, ${lesson.pair} пара.` : byAi ? 'ШІ поставив за порядком практичних. Перевірте дату.' : null,
    }, true);
  });
  // the «5+» nobody can read
  const firstPlaced = columns.find((c) => c.status === 'RULES');
  const firstRow = rows[0];
  if (firstPlaced && firstRow) firstPlaced.values.set(firstRow.row, '5+');

  push({
    header: 'КП1',
    kind: 'CONTROL_PERIOD',
    status: 'SKIPPED',
    targetColumnId: kpColumn?.id ?? null,
    sheetDate: null,
    confidence: 0.9,
    note: 'КП журнал рахує сам. Щоб перенести ці значення як ручні, виберіть стовпець КП.',
  }, true);
  push({ header: 'Сер.', kind: 'AVERAGE', status: 'SKIPPED', targetColumnId: null, sheetDate: null, confidence: 1, note: 'Середнє журнал рахує сам.' }, false);

  sessionSeq += 1;
  return {
    id: mockId('sheets-preview', `${gradebook.gradebook.id}|${Date.now()}|${sessionSeq}`),
    gradebookId: gradebook.gradebook.id,
    fileName,
    sheet,
    revision: gradebook.revision,
    columns,
    rows,
  };
}

// ───────────────────────── The plan ─────────────────────────

interface Plan {
  preview: SheetsPreviewDto;
  /** Cells to write: target column, student, value. */
  writes: Array<{ columnId: Uuid; studentId: Uuid; value: string; existing: GradebookEntryDto | null; kp: boolean }>;
}

function targetsOf(gradebook: GradebookDto): SheetsTargetDto[] {
  return gradebook.columns
    .filter((c) => c.state !== 'ORPHANED')
    .map((c) => ({
      id: c.id,
      kind: c.kind,
      subgroup: c.subgroupNumber,
      date: c.date,
      pair: c.pair,
      lessonKind: c.lesson?.lessonKind ?? null,
      title: c.title,
      writable: c.state === 'ACTIVE',
    }));
}

function sameValue(entry: GradebookEntryDto | null, value: string, markCodes: Map<Uuid, string>): boolean {
  if (!entry) return false;
  if (entry.markId) return markCodes.get(entry.markId) === value;
  return entry.grade !== null && String(entry.grade) === value;
}

function hasValue(entry: GradebookEntryDto | null): boolean {
  return !!entry && (entry.grade !== null || entry.markId !== null);
}

function validValue(gradebook: GradebookDto, value: string): boolean {
  if (gradebook.marks.some((m) => m.code === value)) return true;
  if (!/^\d{1,3}$/.test(value)) return false;
  const n = Number(value);
  const { max } = gradeRange(gradebook);
  return n >= 0 && n <= max;
}

function invalidOverride(detail: string): Response {
  return problem({ status: 422, slug: 'business-rule', code: 'SHEETS_OVERRIDE_INVALID', detail });
}

function plan(session: Session, gradebook: GradebookDto, request: Pick<SheetsApplyRequest, 'overrides' | 'overwrite'>): Plan {
  const targets = targetsOf(gradebook);
  const targetIds = new Map(targets.map((t) => [t.id, t]));
  const roster = activeStudents(gradebook);
  const rosterIds = new Set(roster.map((s) => s.student.id));
  const markCodes = new Map(gradebook.marks.map((m) => [m.id, m.code]));
  const entries = new Map(gradebook.entries.map((e) => [`${e.columnId}:${e.studentId}`, e]));
  const columnsById = new Map(gradebook.columns.map((c) => [c.id, c]));
  const memberships = new Map(gradebook.students.map((s) => [s.student.id, s.memberships]));
  const isMember = (studentId: Uuid, date: IsoDate) =>
    (memberships.get(studentId) ?? []).some((p) => p.from <= date && (p.to === null || date <= p.to));
  const overwrite = request.overwrite === true;

  const columnOverrides = new Map((request.overrides?.columns ?? []).map((o) => [o.index, o.targetColumnId]));
  const studentOverrides = new Map((request.overrides?.students ?? []).map((o) => [o.row, o.studentId]));

  for (const [index, target] of columnOverrides) {
    if (!session.columns.some((c) => c.index === index)) throw invalidOverride(`У таблиці немає стовпця з номером ${index}.`);
    if (target !== null && !targetIds.has(target)) throw invalidOverride('Такого стовпця в журналі немає. Оновіть перегляд.');
  }
  for (const [row, studentId] of studentOverrides) {
    if (!session.rows.some((r) => r.row === row)) throw invalidOverride(`У таблиці немає рядка ${row}.`);
    if (studentId !== null && !rosterIds.has(studentId)) throw invalidOverride('Цього студента немає у списку групи журналу.');
  }

  const columns: SheetsColumnDto[] = session.columns.map((c) => {
    if (!columnOverrides.has(c.index)) return { ...toColumnDto(c, columnsById), filled: c.values.size, writes: 0 };
    const target = columnOverrides.get(c.index) ?? null;
    const column = target ? columnsById.get(target) : undefined;
    return {
      ...toColumnDto(c, columnsById),
      status: target ? 'MANUAL' : 'SKIPPED',
      targetColumnId: target,
      date: column && column.kind === 'LESSON' ? column.date : null,
      pair: column?.pair ?? null,
      confidence: target ? 1 : c.confidence,
      note: target ? null : 'Не переносимо: так вирішили ви.',
      filled: c.values.size,
      writes: 0,
    };
  });
  const placedTargets = new Map<Uuid, number>();
  for (const c of columns) {
    if (!c.targetColumnId || c.status === 'SKIPPED' || c.status === 'UNRESOLVED') continue;
    const other = placedTargets.get(c.targetColumnId);
    if (other !== undefined) throw invalidOverride(`Стовпці ${letter(other)} і ${c.letter} ведуть в один стовпець журналу. Залиште один.`);
    placedTargets.set(c.targetColumnId, c.index);
  }

  const students: SheetsStudentRowDto[] = session.rows.map((r) => {
    if (!studentOverrides.has(r.row)) return { ...r, needsConfirmation: r.match === 'FUZZY' };
    const studentId = studentOverrides.get(r.row) ?? null;
    return { ...r, match: studentId ? 'MANUAL' : 'SKIPPED', studentId, needsConfirmation: false };
  });
  const applied = new Map(students.filter((s) => s.studentId && !s.needsConfirmation && s.match !== 'NONE').map((s) => [s.row, s.studentId as Uuid]));

  const cells: SheetsCellDto[] = [];
  const writes: Plan['writes'] = [];
  const skipped: Record<string, number> = {};
  const skip = (reason: string) => {
    skipped[reason] = (skipped[reason] ?? 0) + 1;
  };
  let grades = 0;
  let marks = 0;
  let overwrites = 0;
  for (const c of columns) {
    if (!c.targetColumnId || c.status === 'SKIPPED' || c.status === 'UNRESOLVED') continue;
    const source = session.columns.find((s) => s.index === c.index);
    const column = columnsById.get(c.targetColumnId);
    if (!source || !column) continue;
    const kp = column.kind === 'CONTROL_PERIOD';
    const seen = new Set<Uuid>();
    for (const r of students) {
      const raw = source.values.get(r.row);
      if (raw === undefined) continue;
      const studentId = applied.get(r.row);
      let state: SheetsCellState;
      if (!studentId) state = 'SKIPPED';
      else if (seen.has(studentId)) state = 'SKIPPED';
      else if (!validValue(gradebook, raw)) state = 'INVALID';
      else if (!column.writable) state = 'SKIPPED';
      else if (column.kind === 'LESSON' && !isMember(studentId, column.date)) {
        state = 'SKIPPED';
        skip('NOT_MEMBER');
      } else {
        const existing = entries.get(`${column.id}:${studentId}`) ?? null;
        if (sameValue(existing, raw, markCodes)) state = 'SAME';
        else if (hasValue(existing)) state = overwrite ? 'OVERWRITE' : 'KEPT';
        else state = 'NEW';
        if (state === 'NEW' || state === 'OVERWRITE') {
          writes.push({ columnId: column.id, studentId, value: raw, existing, kp });
          if (/^\d+$/.test(raw)) grades += 1;
          else marks += 1;
          if (state === 'OVERWRITE') overwrites += 1;
          c.writes += 1;
        }
      }
      if (studentId) seen.add(studentId);
      if (state === 'INVALID') skip('INVALID');
      if (state === 'SAME') skip('UNCHANGED');
      if (state === 'KEPT') skip('KEPT_EXISTING');
      if (state === 'SKIPPED' && studentId && !column.writable) skip('NOT_STARTED');
      if (state === 'SKIPPED' && r.mergedInto !== null) skip('DUPLICATE_CONFLICT');
      cells.push({ row: r.row, index: c.index, value: raw, state });
    }
  }

  const summary: SheetsSummaryDto = {
    writes: writes.length,
    grades,
    marks,
    overwrites,
    skipped,
    columnsPlaced: columns.filter((c) => c.targetColumnId && c.status !== 'SKIPPED' && c.status !== 'UNRESOLVED').length,
    columnsUnresolved: columns.filter((c) => c.status === 'UNRESOLVED').length,
    studentsMatched: students.filter((s) => s.studentId && !s.needsConfirmation && s.match !== 'NONE' && s.mergedInto === null).length,
    studentsToConfirm: students.filter((s) => s.needsConfirmation).length,
    studentsUnmatched: students.filter((s) => s.match === 'NONE').length,
  };
  const aiColumns = session.columns.filter((c) => c.status === 'AI' || c.status === 'UNRESOLVED').length;
  return {
    preview: {
      suggestionId: session.id,
      gradebookRevision: session.revision,
      fileName: session.fileName,
      sheet: session.sheet,
      sheets: SHEETS,
      headerRow: HEADER_ROW,
      columns,
      students,
      targets,
      roster: roster.map((s) => ({ id: s.student.id, name: s.student.fullName })),
      cells,
      summary,
      ai: { mode: 'DEMO', asked: aiColumns, placed: session.columns.filter((c) => c.status === 'AI').length, failureCode: null, failureMessage: null, warnings: [] },
      warnings: ['Рядок 2 — назви місяців над датами, його не переносимо.'],
    },
    writes,
  };
}

function toColumnDto(c: SheetColumn, columnsById: Map<Uuid, GradebookColumnDto>): Omit<SheetsColumnDto, 'filled' | 'writes'> {
  const column = c.targetColumnId ? columnsById.get(c.targetColumnId) : undefined;
  const placed = c.status !== 'SKIPPED' && c.status !== 'UNRESOLVED';
  return {
    index: c.index,
    letter: letter(c.index),
    header: c.header,
    kind: c.kind,
    status: c.status,
    targetColumnId: c.targetColumnId,
    sheetDate: c.sheetDate,
    date: placed && column?.kind === 'LESSON' ? column.date : null,
    pair: placed ? (column?.pair ?? null) : null,
    confidence: c.confidence,
    note: c.note,
  };
}

// ───────────────────────── Sessions ─────────────────────────

function sessionFor(gradebookId: string, suggestionId: unknown): Session {
  const session = typeof suggestionId === 'string' ? sessions.get().get(suggestionId) : undefined;
  if (!session || session.gradebookId !== gradebookId) {
    throw problem({ status: 404, slug: 'not-found', code: 'SHEETS_PREVIEW_EXPIRED', detail: 'Перегляд застарів: додайте таблицю ще раз.' });
  }
  return session;
}

function requireRevision(session: Session, gradebook: GradebookDto, revision: unknown): void {
  if (typeof revision !== 'number') throw badRequest('Перевірте запит.', [{ field: 'gradebookRevision', message: 'Немає ревізії журналу.' }]);
  if (revision !== gradebook.revision || session.revision !== gradebook.revision) {
    throw problem({
      status: 409,
      slug: 'conflict',
      code: 'SHEETS_REVISION_CHANGED',
      detail: 'Поки ви переглядали, журнал змінився. Перевірте перенесення ще раз.',
      extensions: { currentRevision: gradebook.revision },
    });
  }
}

function opFor(write: Plan['writes'][number], reason: string | null): GradebookEntryOp {
  const numeric = /^\d+$/.test(write.value);
  return {
    opId: crypto.randomUUID(),
    columnId: write.columnId,
    studentId: write.studentId,
    baseVersion: write.existing?.version ?? null,
    ...(numeric ? { grade: Number(write.value) } : { markCode: write.value }),
    ...(write.kp ? { overrideReason: reason ?? KP_REASON } : {}),
  };
}

// ───────────────────────── Handlers ─────────────────────────

const base = '/me/journal/gradebooks/:id/migration';

export const handlers = [
  http.post(apiPath(`${base}/preview`), async ({ params, request }) => {
    const gradebook = await readGradebook(request, String(params.id));
    requireManager(gradebook);
    const form = await request.formData();
    const file = form.get('file');
    if (!(file instanceof File)) return problem({ status: 422, slug: 'business-rule', code: 'SHEETS_EMPTY', detail: 'Додайте файл журналу.' });
    if (file.size > MAX_BYTES) return problem({ status: 413, slug: 'payload-too-large', code: 'SHEETS_FILE_TOO_LARGE', detail: 'Файл більший за 20 МБ.' });
    const ext = (file.name.split('.').pop() ?? '').toLowerCase();
    if (!['xlsx', 'xls', 'csv'].includes(ext)) {
      return problem({ status: 422, slug: 'business-rule', code: 'SHEETS_FORMAT_UNSUPPORTED', detail: 'Цей формат не читається. Збережіть таблицю як .xlsx і додайте знову.' });
    }
    if (file.size === 0) return problem({ status: 422, slug: 'business-rule', code: 'SHEETS_EMPTY', detail: 'У файлі немає жодного заповненого аркуша.' });
    if (file.name.includes('layout-missing')) {
      return problem({ status: 422, slug: 'business-rule', code: 'SHEETS_LAYOUT_NOT_FOUND', detail: 'Не знайшли стовпця з прізвищами студентів. Перевірте, що це аркуш журналу.' });
    }
    const sheetParam = form.get('sheet');
    const sheet = typeof sheetParam === 'string' && SHEETS.includes(sheetParam) ? sheetParam : (SHEETS[0] as string);
    const session = buildSession(gradebook, file.name, sheet);
    sessions.update((all) => {
      const next = new Map(all);
      next.set(session.id, session);
      return next;
    });
    return HttpResponse.json(plan(session, gradebook, {}).preview);
  }),

  http.post(apiPath(`${base}/apply`), async ({ params, request }) => {
    const id = String(params.id);
    const dryRun = new URL(request.url).searchParams.get('dryRun') === 'true';
    const body = await readJson<SheetsApplyRequest>(request);
    const gradebook = await readGradebook(request, id);
    requireManager(gradebook);
    const session = sessionFor(id, body.suggestionId);
    const result = plan(session, gradebook, body);
    if (dryRun) return HttpResponse.json(result.preview);

    requireRevision(session, gradebook, body.gradebookRevision);
    const reason = requireReason(gradebook, body.reason);
    if (result.writes.length === 0) {
      return problem({ status: 422, slug: 'business-rule', code: 'SHEETS_NOTHING_TO_APPLY', detail: 'Нічого переносити: усі клітинки вже в журналі або пропущені.' });
    }

    const items: ImportItem[] = [];
    const rejected = new Map<string, { detail: string; count: number }>();
    let revision = gradebook.revision;
    for (let start = 0; start < result.writes.length; start += BATCH_MAX) {
      const chunk = result.writes.slice(start, start + BATCH_MAX);
      const ops = chunk.map((w) => opFor(w, reason));
      const response = await postBatch(request, id, { atomic: false, source: WRITE_SOURCE, reason, ops });
      if (response instanceof Response) return passThrough(response);
      revision = response.revision;
      response.results.forEach((res, i) => {
        const write = chunk[i];
        if (!write) return;
        if (res.status === 'APPLIED' && res.entry) {
          const existing = write.existing;
          items.push({
            columnId: write.columnId,
            studentId: write.studentId,
            before: hasValue(existing)
              ? { grade: existing?.grade ?? null, markCode: existing?.markId ? (gradebook.marks.find((m) => m.id === existing.markId)?.code ?? null) : null, overrideReason: existing?.overrideReason ?? null }
              : null,
            versionAfter: res.entry.version,
          });
        } else {
          const code = res.problem?.code ?? res.status;
          const row = rejected.get(code) ?? { detail: res.problem?.detail ?? 'Клітинку не записано.', count: 0 };
          row.count += 1;
          rejected.set(code, row);
        }
      });
    }
    const record: ImportRecord = {
      id: mockId('sheets-import', `${session.id}|${Date.now()}`),
      gradebookId: id,
      appliedAt: new Date().toISOString(),
      actor: gradebook.gradebook.teachers[0]?.shortName ?? 'Викладач',
      cells: items.length,
      undoneAt: null,
      items,
    };
    imports.update((all) => [record, ...all]);
    sessions.update((all) => {
      const next = new Map(all);
      next.delete(session.id);
      return next;
    });
    const answer: SheetsApplyResultDto = {
      importId: record.id,
      revision,
      applied: items.length,
      rejected: [...rejected].map(([code, r]) => ({ code, detail: r.detail, count: r.count })),
      summary: result.preview.summary,
    };
    return HttpResponse.json(answer);
  }),

  http.get(apiPath(`${base}/imports`), async ({ params, request }) => {
    const id = String(params.id);
    const gradebook = await readGradebook(request, id);
    requireManager(gradebook);
    const list: SheetsImportDto[] = imports
      .get()
      .filter((r) => r.gradebookId === id)
      .slice(0, 20)
      .map(({ items: _items, gradebookId: _gradebookId, ...r }) => ({ ...r, undoable: r.undoneAt === null && r.cells > 0 }));
    return HttpResponse.json(list);
  }),

  http.post(apiPath(`${base}/imports/:importId/undo`), async ({ params, request }) => {
    const id = String(params.id);
    const gradebook = await readGradebook(request, id);
    requireManager(gradebook);
    const text = await request.text();
    const reason = requireReason(gradebook, text ? ((JSON.parse(text) as { reason?: string | null }).reason ?? null) : null);
    const record = imports.get().find((r) => r.id === String(params.importId) && r.gradebookId === id);
    if (!record) return problem({ status: 404, slug: 'not-found', code: 'SHEETS_IMPORT_NOT_FOUND', detail: 'Такого перенесення немає.' });
    if (record.undoneAt) return problem({ status: 409, slug: 'conflict', code: 'SHEETS_IMPORT_ALREADY_UNDONE', detail: 'Це перенесення вже скасовано.' });

    const entries = new Map(gradebook.entries.map((e) => [`${e.columnId}:${e.studentId}`, e]));
    const changed = record.items.filter((item) => entries.get(`${item.columnId}:${item.studentId}`)?.version !== item.versionAfter).length;
    if (changed > 0) {
      return problem({
        status: 409,
        slug: 'conflict',
        code: 'SHEETS_UNDO_CONFLICT',
        detail: `Після перенесення змінено ${changed} з ${record.items.length} клітинок. Скасувати все разом уже не можна — виправте їх у журналі.`,
        extensions: { changedCells: changed },
      });
    }
    let revision = gradebook.revision;
    if (record.items.length > 0) {
      const ops: GradebookEntryOp[] = record.items.map((item) => ({
        opId: crypto.randomUUID(),
        columnId: item.columnId,
        studentId: item.studentId,
        baseVersion: item.versionAfter,
        ...(item.before === null
          ? { clear: true }
          : item.before.markCode
            ? { markCode: item.before.markCode }
            : { grade: item.before.grade, ...(item.before.overrideReason ? { overrideReason: item.before.overrideReason } : {}) }),
      }));
      const response = await postBatch(request, id, { atomic: true, source: WRITE_SOURCE, reason, ops });
      if (response instanceof Response) {
        return problem({ status: 409, slug: 'conflict', code: 'SHEETS_UNDO_CONFLICT', detail: 'Частину клітинок уже змінили. Скасувати все разом не можна.', extensions: { changedCells: 1 } });
      }
      revision = response.revision;
    }
    const undoneAt = new Date().toISOString();
    imports.update((all) => all.map((r) => (r.id === record.id ? { ...r, undoneAt } : r)));
    const answer: SheetsUndoResultDto = { importId: record.id, revision, restored: record.items.length };
    return HttpResponse.json(answer);
  }),
];
