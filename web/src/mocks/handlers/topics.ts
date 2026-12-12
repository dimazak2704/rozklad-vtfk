/**
 * Мок-API плану тем журналу (J-02, контракт — docs/CHANGELOG-CONTRACTS.md «Diploma wave 2»): GET/PUT …/topic-plan з версією,
 * POST …/topic-plan/paste і …/import-program з `dryRun`, GET …/topic-suggestions і POST …/topic-suggestions/accept.
 *
 * Мок стоїть над моком журналу, як `TopicSuggestionService` над `LessonLogService` у core: роль, стовпці пар,
 * записи про пари й `hoursPerPair` він читає звичайним запитом GET …/gradebooks/{id}, а прийняту тему пише
 * звичайним PUT …/columns/{id}/log (тож 403 для куратора, 409 і аудит — ті самі, що в журналі). Привʼязку пари
 * до теми плану (`lesson_log.plan_item_id`) мок журналу не зберігає — її тримає цей мок.
 *
 * ДЕМО-дані (не з документів): теми програми — загальні ЗГЕНЕРОВАНІ назви для кожної дисципліни, крім «КМ» (у неї
 * програми з темами немає, щоб було видно `PROGRAM_TOPICS_MISSING`); план «СТП» скопійовано з програми.
 */
import { http, HttpResponse } from 'msw';
import type {
  AcceptResultDto,
  AcceptSuggestionsRequest,
  AcceptedLogDto,
  ProgramCopyRequest,
  TopicImportMode,
  TopicImportResultDto,
  TopicItemDto,
  TopicKind,
  TopicPasteRequest,
  TopicPlanDto,
  TopicPlanRequest,
  TopicProgressDto,
  TopicRowDto,
  TopicSource,
  TopicSuggestionDto,
  TopicSuggestionsDto,
  TopicWarningDto,
} from '@/api/topics';
import { TOPIC_LIMITS } from '@/api/topics-limits';
import type { FieldErrorDto, GradebookDto, GradebookLessonLogDto, LessonKind, Uuid } from '@/api/types';
import { compareIsoDates, kyivClock } from '@/lib/date';
import { mockId } from '../ids';
import { apiPath, badRequest, businessRule, problem, readJson } from '../kit';
import { createMockStore } from '../store';
import { mockNow } from './meta';

// ───────────────────────── Сховище ─────────────────────────

interface StoredTopic {
  id: Uuid;
  section: string | null;
  title: string;
  kind: TopicKind;
  hours: number;
  source: TopicSource;
}

interface StoredPlan {
  version: number;
  items: StoredTopic[];
}

interface ProgramTopics {
  topics: Omit<StoredTopic, 'id' | 'source'>[];
  importedAt: string;
}

interface TopicsState {
  plans: Map<Uuid, StoredPlan>;
  /** Тема плану, яку пройшла пара (`lesson_log.plan_item_id`), за id стовпця. */
  links: Map<Uuid, Uuid>;
  /** Теми програм за id дисципліни (null — програми з темами немає). */
  programs: Map<Uuid, ProgramTopics | null>;
}

const store = createMockStore<TopicsState>(() => ({ plans: new Map(), links: new Map(), programs: new Map() }));

/** Дисципліна без програми з темами (демо `PROGRAM_TOPICS_MISSING`). */
const WITHOUT_PROGRAM = 'КМ';
/** Журнал, план якого вже скопійовано з програми. */
const SEEDED_PLAN = 'СТП';

/** ЗГЕНЕРОВАНІ загальні назви тем — не з програм коледжу. */
const DEMO_PROGRAM: ReadonlyArray<Omit<StoredTopic, 'id' | 'source'>> = [
  { section: 'Розділ 1. Основи', title: 'Вступ до дисципліни. Мета й зміст курсу', kind: 'LECTURE', hours: 2 },
  { section: 'Розділ 1. Основи', title: 'Основні поняття й терміни', kind: 'LECTURE', hours: 4 },
  { section: 'Розділ 1. Основи', title: 'Ознайомлення з робочим середовищем', kind: 'LAB', hours: 2 },
  { section: 'Розділ 1. Основи', title: 'Моделі й методи предметної області', kind: 'LECTURE', hours: 2 },
  { section: 'Розділ 1. Основи', title: 'Побудова простої моделі', kind: 'PRACTICE', hours: 2 },
  { section: 'Розділ 1. Основи', title: 'Аналіз вимог до системи', kind: 'LAB', hours: 4 },
  { section: 'Розділ 2. Проєктування', title: 'Етапи проєктування', kind: 'LECTURE', hours: 2 },
  { section: 'Розділ 2. Проєктування', title: 'Архітектурні рішення', kind: 'LECTURE', hours: 4 },
  { section: 'Розділ 2. Проєктування', title: 'Проєктування структури даних', kind: 'LAB', hours: 4 },
  { section: 'Розділ 2. Проєктування', title: 'Інтерфейс користувача', kind: 'LECTURE', hours: 2 },
  { section: 'Розділ 2. Проєктування', title: 'Макет інтерфейсу', kind: 'PRACTICE', hours: 2 },
  { section: 'Розділ 3. Реалізація', title: 'Реалізація основних модулів', kind: 'LAB', hours: 6 },
  { section: 'Розділ 3. Реалізація', title: 'Тестування й налагодження', kind: 'LECTURE', hours: 2 },
  { section: 'Розділ 3. Реалізація', title: 'Тестування модулів', kind: 'LAB', hours: 4 },
  { section: 'Розділ 3. Реалізація', title: 'Документування проєкту', kind: 'LECTURE', hours: 2 },
  { section: 'Розділ 3. Реалізація', title: 'Захист проєкту', kind: 'PRACTICE', hours: 2 },
];

function programOf(gradebook: GradebookDto): ProgramTopics | null {
  const { programs } = store.get();
  const disciplineId = gradebook.gradebook.discipline.id;
  if (!programs.has(disciplineId)) {
    programs.set(
      disciplineId,
      gradebook.gradebook.discipline.shortName === WITHOUT_PROGRAM ? null : { topics: DEMO_PROGRAM.map((t) => ({ ...t })), importedAt: '2026-09-01T08:00:00Z' },
    );
  }
  return programs.get(disciplineId) ?? null;
}

function planOf(gradebook: GradebookDto): StoredPlan {
  const { plans } = store.get();
  const id = gradebook.gradebook.id;
  let plan = plans.get(id);
  if (!plan) {
    const program = gradebook.gradebook.discipline.shortName === SEEDED_PLAN ? programOf(gradebook) : null;
    plan = { version: 0, items: (program?.topics ?? []).map((topic, index) => ({ ...topic, id: mockId('topic-plan-item', `${id}|seed|${index}`), source: 'PROGRAM' })) };
    plans.set(id, plan);
  }
  return plan;
}

let topicSeq = 0;
const newTopicId = (gradebookId: Uuid) => {
  topicSeq += 1;
  return mockId('topic-plan-item', `${gradebookId}|${Date.now()}|${topicSeq}`);
};

// ───────────────────────── Журнал через його мок ─────────────────────────

/** Відповідь як помилка MSW: кинута, вона стає відповіддю обробника. */
async function passThrough(response: Response): Promise<never> {
  throw new Response(await response.text(), { status: response.status, headers: { 'Content-Type': response.headers.get('Content-Type') ?? 'application/problem+json' } });
}

function forwardHeaders(request: Request): HeadersInit {
  const headers: Record<string, string> = { Accept: 'application/json' };
  const auth = request.headers.get('Authorization');
  if (auth) headers.Authorization = auth;
  return headers;
}

/** Журнал цілком з моку журналу: 404 і 403 (чужий журнал) ідуть далі як є. */
async function readGradebook(request: Request, id: string): Promise<GradebookDto> {
  const response = await fetch(new URL(apiPath(`/me/journal/gradebooks/${id}`), request.url), { headers: forwardHeaders(request) });
  if (!response.ok) return passThrough(response);
  return (await response.json()) as GradebookDto;
}

async function writeLog(request: Request, columnId: Uuid, body: { topic: string; version: number | null; reason: string | null }): Promise<GradebookLessonLogDto> {
  const response = await fetch(new URL(apiPath(`/me/journal/columns/${columnId}/log`), request.url), {
    method: 'PUT',
    headers: { ...forwardHeaders(request), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!response.ok) return passThrough(response);
  return (await response.json()) as GradebookLessonLogDto;
}

const editable = (gradebook: GradebookDto) => gradebook.gradebook.role === 'OWNER' || gradebook.gradebook.role === 'ADMIN';

/** Пишуть план власник і ADMIN (з причиною), як `TopicPlanService` у core; решта — 403 `JOURNAL_NOT_OWNER`. */
function requireWriter(gradebook: GradebookDto, reason: string | null | undefined): string | null {
  if (!editable(gradebook)) {
    throw problem({ status: 403, slug: 'forbidden', code: 'JOURNAL_NOT_OWNER', detail: 'План тем веде викладач дисципліни.' });
  }
  const stripped = reason?.trim() || null;
  if (gradebook.writeNeedsReason && !stripped) throw badRequest('Перевірте запит.', [{ field: 'reason', message: 'Вкажіть причину змін.' }]);
  return stripped;
}

function staleData(): Response {
  return problem({ status: 409, slug: 'stale-data', title: 'Дані змінилися', detail: 'План тем щойно змінив хтось інший. Оновіть сторінку й внесіть зміни ще раз.' });
}

function requireVersion(version: unknown): number {
  if (typeof version !== 'number') throw badRequest('Перевірте запит.', [{ field: 'version', message: 'Потрібна версія плану тем.' }]);
  return version;
}

// ───────────────────────── Підказки (як TopicSuggester у core) ─────────────────────────

const PAIR_KIND: Readonly<Record<LessonKind, TopicKind | null>> = { LECTURE: 'LECTURE', PRACTICE: 'PRACTICE', LAB: 'LAB', SEMINAR: 'SEMINAR', MIXED: null };

const partsOf = (hours: number, hoursPerPair: number) => Math.max(1, Math.ceil(hours / Math.max(1, hoursPerPair)));

function topicText(title: string, part: number, parts: number): string {
  const suffix = parts > 1 ? ` (ч. ${part}/${parts})` : '';
  return title.length + suffix.length <= TOPIC_LIMITS.titleMax ? title + suffix : title.slice(0, TOPIC_LIMITS.titleMax - suffix.length).trim() + suffix;
}

interface Computed {
  suggestions: TopicSuggestionDto[];
  covered: Map<Uuid, number>;
  progress: TopicProgressDto;
}

function compute(gradebook: GradebookDto, plan: StoredPlan, today: string): Computed {
  const { links } = store.get();
  const byId = new Map(plan.items.map((t) => [t.id, t]));
  const logOf = new Map(gradebook.log.map((l) => [l.columnId, l]));
  // пари, що відбулися чи відбудуться: без скасованих і прихованих — їхня тема переходить на наступну пару
  const pairs = gradebook.columns
    .filter((c) => c.kind === 'LESSON' && c.state === 'ACTIVE')
    .sort((a, b) => compareIsoDates(a.date, b.date) || (a.pair ?? 0) - (b.pair ?? 0) || a.subgroupNumber - b.subgroupNumber);
  const coverage = new Map<number, Map<Uuid, number>>();
  const bump = (subgroup: number, id: Uuid) => {
    const track = coverage.get(subgroup) ?? new Map<Uuid, number>();
    track.set(id, (track.get(id) ?? 0) + 1);
    coverage.set(subgroup, track);
  };
  for (const pair of pairs) {
    const topic = logOf.get(pair.id)?.topic?.trim();
    const link = links.get(pair.id);
    if (topic && link && byId.has(link)) bump(pair.subgroupNumber, link);
  }
  const covered = new Map<Uuid, number>();
  for (const track of coverage.values()) for (const [id, count] of track) covered.set(id, Math.max(covered.get(id) ?? 0, count));
  const done = (subgroup: number, id: Uuid) => (coverage.get(subgroup)?.get(id) ?? 0) + (subgroup === 0 ? 0 : (coverage.get(0)?.get(id) ?? 0));

  const suggestions: TopicSuggestionDto[] = [];
  for (const pair of pairs) {
    if (logOf.get(pair.id)?.topic?.trim()) continue;
    const kind = pair.lesson ? PAIR_KIND[pair.lesson.lessonKind] : null;
    const sameKind = kind ? plan.items.filter((t) => t.kind === kind) : [];
    const queue = sameKind.length > 0 ? sameKind : plan.items;
    for (const topic of queue) {
      const parts = partsOf(topic.hours, gradebook.hoursPerPair);
      const already = done(pair.subgroupNumber, topic.id);
      if (already < parts) {
        suggestions.push({
          columnId: pair.id,
          date: pair.date,
          pair: pair.pair ?? 0,
          subgroup: pair.subgroupNumber,
          planItemId: topic.id,
          part: already + 1,
          parts,
          title: topic.title,
          topic: topicText(topic.title, already + 1, parts),
        });
        bump(pair.subgroupNumber, topic.id);
        break;
      }
    }
  }
  const full = plan.items.filter((t) => (covered.get(t.id) ?? 0) >= partsOf(t.hours, gradebook.hoursPerPair));
  const progress: TopicProgressDto = {
    topics: plan.items.length,
    coveredTopics: full.length,
    plannedHours: plan.items.reduce((sum, t) => sum + t.hours, 0),
    coveredHours: plan.items.reduce((sum, t) => sum + Math.min(t.hours, (covered.get(t.id) ?? 0) * Math.max(1, gradebook.hoursPerPair)), 0),
    lagPairs: suggestions.filter((s) => compareIsoDates(s.date, today) < 0).length,
  };
  return { suggestions, covered, progress };
}

const todayOf = () => kyivClock(mockNow()).date;

function planDto(gradebook: GradebookDto, plan: StoredPlan): TopicPlanDto {
  const { covered, progress } = compute(gradebook, plan, todayOf());
  const program = programOf(gradebook);
  const items: TopicItemDto[] = plan.items.map((t, index) => ({
    ...t,
    position: index,
    pairs: partsOf(t.hours, gradebook.hoursPerPair),
    coveredPairs: Math.min(covered.get(t.id) ?? 0, partsOf(t.hours, gradebook.hoursPerPair)),
  }));
  return {
    gradebookId: gradebook.gradebook.id,
    version: plan.version,
    editable: editable(gradebook),
    writeNeedsReason: gradebook.writeNeedsReason,
    hoursPerPair: gradebook.hoursPerPair,
    items,
    progress,
    program: program ? { topics: program.topics.length, hours: program.topics.reduce((s, t) => s + t.hours, 0), importedAt: program.importedAt } : null,
  };
}

// ───────────────────────── Вставка (спрощений TopicPasteParser) ─────────────────────────

const SECTION_LINE = /^(розділ|модуль|змістовий модуль|[IVXІ]+\.)\s*/iu;
const TOTAL_LINE = /^(усього|всього|разом)(\s|:|$)/iu;
const TRAILING_HOURS = /\s*[—–-]\s*(\d+)\s*год\.?\s*$/iu;
const NUMBERING = /^(тема\s*)?\d+(\.\d+)*[.)]?\s+/iu;

function kindOfLine(line: string): TopicKind {
  const lower = line.toLowerCase();
  if (lower.includes('лаб')) return 'LAB';
  if (lower.includes('практ')) return 'PRACTICE';
  if (lower.includes('семін')) return 'SEMINAR';
  return 'LECTURE';
}

export function parsePastedTopics(text: string, hoursPerPair: number): { rows: TopicRowDto[]; warnings: TopicWarningDto[] } {
  const rows: TopicRowDto[] = [];
  const warnings: TopicWarningDto[] = [];
  let section: string | null = null;
  text.split(/\r?\n/).forEach((raw, index) => {
    const line = index + 1;
    const trimmed = raw.trim();
    if (!trimmed) return;
    const cells = trimmed.split('\t').map((c) => c.trim()).filter(Boolean);
    const textCells = cells.filter((c) => !/^\d+([.,]\d+)?$/.test(c));
    // номер рядка таблиці («1	Вступ	2») — не години: беремо числа після назви
    const numeric = cells.map((c) => /^\d+$/.test(c));
    const firstText = numeric.indexOf(false);
    const numbers = cells.filter((_cell, i) => numeric[i] && (firstText < 0 || i > firstText)).map(Number);
    if (TOTAL_LINE.test(trimmed)) return;
    if (SECTION_LINE.test(trimmed) && numbers.length === 0 && !TRAILING_HOURS.test(trimmed)) {
      section = trimmed.slice(0, TOPIC_LIMITS.sectionMax);
      return;
    }
    let title = (textCells.sort((a, b) => b.length - a.length)[0] ?? '').replace(NUMBERING, '');
    let hours: number | null = numbers.find((n) => n >= TOPIC_LIMITS.hoursMin && n <= TOPIC_LIMITS.hoursMax) ?? null;
    const trailing = TRAILING_HOURS.exec(title);
    if (trailing) {
      hours = Number(trailing[1]);
      title = title.replace(TRAILING_HOURS, '');
    }
    title = title.trim();
    if (!title) return;
    if (title.length > TOPIC_LIMITS.titleMax) {
      warnings.push({ line, message: `Назву скорочено до ${TOPIC_LIMITS.titleMax} символів.` });
      title = title.slice(0, TOPIC_LIMITS.titleMax);
    }
    const guessed = hours === null;
    if (guessed) warnings.push({ line, message: 'Годин не знайшли — поставили одну пару.' });
    rows.push({ line, section, title, kind: kindOfLine(trimmed), hours: hours ?? Math.max(1, hoursPerPair), hoursGuessed: guessed });
  });
  return { rows, warnings };
}

// ───────────────────────── Обробники ─────────────────────────

function validateItems(body: TopicPlanRequest, plan: StoredPlan): FieldErrorDto[] {
  const errors: FieldErrorDto[] = [];
  if (!Array.isArray(body.items)) return [{ field: 'items', message: 'Потрібен список тем.' }];
  if (body.items.length > TOPIC_LIMITS.topicsMax) errors.push({ field: 'items', message: 'У плані може бути не більше 300 тем.' });
  const known = new Set(plan.items.map((t) => t.id));
  const seen = new Set<string>();
  body.items.forEach((item, i) => {
    if (item.id) {
      if (!known.has(item.id) || seen.has(item.id)) errors.push({ field: `items[${i}].id`, message: 'Такої теми в плані немає.' });
      seen.add(item.id);
    }
    if (!item.title?.trim()) errors.push({ field: `items[${i}].title`, message: 'Вкажіть назву теми.' });
    else if (item.title.trim().length > TOPIC_LIMITS.titleMax) errors.push({ field: `items[${i}].title`, message: 'Назва теми — не більше 500 символів.' });
    if ((item.section ?? '').length > TOPIC_LIMITS.sectionMax) errors.push({ field: `items[${i}].section`, message: 'Назва розділу — не більше 200 символів.' });
    if (!['LECTURE', 'PRACTICE', 'LAB', 'SEMINAR', 'OTHER'].includes(item.kind)) errors.push({ field: `items[${i}].kind`, message: 'Вкажіть вид занять теми.' });
    if (!Number.isInteger(item.hours) || item.hours < TOPIC_LIMITS.hoursMin || item.hours > TOPIC_LIMITS.hoursMax) {
      errors.push({ field: `items[${i}].hours`, message: 'Години теми — від 1 до 200.' });
    }
  });
  return errors;
}

/** Нові теми вставки чи програми стають у план (REPLACE — замість усіх тем, APPEND — після останньої). */
function applyRows(gradebook: GradebookDto, plan: StoredPlan, rows: readonly TopicRowDto[], mode: TopicImportMode, source: TopicSource): void {
  const added = rows.map((row) => ({ id: newTopicId(gradebook.gradebook.id), section: row.section, title: row.title, kind: row.kind, hours: row.hours, source }));
  plan.items = mode === 'REPLACE' ? added : [...plan.items, ...added];
  plan.version += 1;
}

async function importTopics(request: Request, id: string, source: 'paste' | 'program'): Promise<Response> {
  const dryRun = new URL(request.url).searchParams.get('dryRun') !== 'false';
  const gradebook = await readGradebook(request, id);
  const body = await readJson<TopicPasteRequest & ProgramCopyRequest>(request);
  const version = requireVersion(body.version);
  if (!dryRun) requireWriter(gradebook, body.reason);
  else if (!editable(gradebook)) requireWriter(gradebook, body.reason);
  const plan = planOf(gradebook);
  if (version !== plan.version) return staleData();
  const mode: TopicImportMode = body.mode ?? (source === 'paste' ? 'APPEND' : 'REPLACE');
  let rows: TopicRowDto[];
  let warnings: TopicWarningDto[] = [];
  if (source === 'paste') {
    if (!body.text?.trim()) throw badRequest('Перевірте запит.', [{ field: 'text', message: 'Вставте текст із темами.' }]);
    if (body.text.length > TOPIC_LIMITS.pasteMax) throw badRequest('Перевірте запит.', [{ field: 'text', message: 'Текст із темами — не більше 100 000 символів.' }]);
    ({ rows, warnings } = parsePastedTopics(body.text, gradebook.hoursPerPair));
  } else {
    const program = programOf(gradebook);
    if (!program || program.topics.length === 0) return businessRule('PROGRAM_TOPICS_MISSING', 'У програми дисципліни ще немає тем. Їх додає адміністратор, коли імпортує програму.');
    rows = program.topics.map((t) => ({ line: 0, section: t.section, title: t.title, kind: t.kind, hours: t.hours, hoursGuessed: false }));
  }
  const total = (mode === 'REPLACE' ? 0 : plan.items.length) + rows.length;
  if (total > TOPIC_LIMITS.topicsMax) return businessRule('TOPIC_PLAN_TOO_LARGE', 'У плані може бути не більше 300 тем.');
  if (dryRun) return HttpResponse.json<TopicImportResultDto>({ applied: false, mode, rows, warnings, plan: null });
  if (rows.length === 0) return businessRule('TOPIC_PASTE_EMPTY', 'У тексті не знайшли жодної теми.');
  applyRows(gradebook, plan, rows, mode, source === 'paste' ? 'PASTE' : 'PROGRAM');
  return HttpResponse.json<TopicImportResultDto>({ applied: true, mode, rows, warnings, plan: planDto(gradebook, plan) });
}

export const handlers = [
  http.get(apiPath('/me/journal/gradebooks/:id/topic-plan'), async ({ params, request }) => {
    const gradebook = await readGradebook(request, String(params.id));
    return HttpResponse.json(planDto(gradebook, planOf(gradebook)));
  }),

  http.put(apiPath('/me/journal/gradebooks/:id/topic-plan'), async ({ params, request }) => {
    const gradebook = await readGradebook(request, String(params.id));
    const body = await readJson<TopicPlanRequest>(request);
    const version = requireVersion(body.version);
    requireWriter(gradebook, body.reason);
    const plan = planOf(gradebook);
    if (version !== plan.version) return staleData();
    const errors = validateItems(body, plan);
    if (errors.length > 0) return badRequest('Перевірте план тем.', errors);
    const previous = new Map(plan.items.map((t) => [t.id, t]));
    plan.items = body.items.map((item) => ({
      id: item.id ?? newTopicId(gradebook.gradebook.id),
      section: item.section?.trim() || null,
      title: item.title.trim(),
      kind: item.kind,
      hours: item.hours,
      source: item.id ? (previous.get(item.id)?.source ?? 'MANUAL') : 'MANUAL',
    }));
    plan.version += 1;
    // видалена тема відвʼязує свої пари (ON DELETE SET NULL у core)
    const kept = new Set(plan.items.map((t) => t.id));
    for (const [columnId, itemId] of store.get().links) if (!kept.has(itemId)) store.get().links.delete(columnId);
    return HttpResponse.json(planDto(gradebook, plan));
  }),

  http.post(apiPath('/me/journal/gradebooks/:id/topic-plan/paste'), ({ params, request }) => importTopics(request, String(params.id), 'paste')),
  http.post(apiPath('/me/journal/gradebooks/:id/topic-plan/import-program'), ({ params, request }) => importTopics(request, String(params.id), 'program')),

  http.get(apiPath('/me/journal/gradebooks/:id/topic-suggestions'), async ({ params, request }) => {
    const gradebook = await readGradebook(request, String(params.id));
    const plan = planOf(gradebook);
    const today = todayOf();
    const { suggestions, progress } = compute(gradebook, plan, today);
    return HttpResponse.json<TopicSuggestionsDto>({ gradebookId: gradebook.gradebook.id, planVersion: plan.version, today, editable: editable(gradebook), suggestions, progress });
  }),

  http.post(apiPath('/me/journal/gradebooks/:id/topic-suggestions/accept'), async ({ params, request }) => {
    const id = String(params.id);
    const gradebook = await readGradebook(request, id);
    const body = await readJson<AcceptSuggestionsRequest>(request);
    const version = requireVersion(body.version);
    const reason = requireWriter(gradebook, body.reason);
    const hasColumns = Array.isArray(body.columnIds) && body.columnIds.length > 0;
    if (!hasColumns && !body.until) return badRequest('Перевірте запит.', [{ field: 'until', message: 'Вкажіть пари або дату, до якої прийняти теми.' }]);
    const plan = planOf(gradebook);
    if (version !== plan.version) return staleData();
    const wanted = new Set(body.columnIds ?? []);
    const chosen = compute(gradebook, plan, todayOf()).suggestions.filter((s) =>
      hasColumns ? wanted.has(s.columnId) : compareIsoDates(s.date, body.until as string) <= 0,
    );
    const logOf = new Map(gradebook.log.map((l) => [l.columnId, l]));
    const logs: AcceptedLogDto[] = [];
    for (const suggestion of chosen) {
      const written = await writeLog(request, suggestion.columnId, { topic: suggestion.topic, version: logOf.get(suggestion.columnId)?.version ?? null, reason });
      store.get().links.set(suggestion.columnId, suggestion.planItemId);
      logs.push({ columnId: suggestion.columnId, topic: suggestion.topic, planItemId: suggestion.planItemId, version: written.version });
    }
    const revision = logs.length > 0 ? (await readGradebook(request, id)).revision : gradebook.revision;
    return HttpResponse.json<AcceptResultDto>({ accepted: logs.length, logs, revision });
  }),
];
