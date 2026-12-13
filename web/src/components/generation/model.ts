/** Генератор: параметри форми, перетворення в запит, тривалості й причина зупинки, «Було / Стало», параметри задачі. */
import { DEFAULT_WEIGHTS, jobHardScore, normalizeWeights, parseScore, solvedWithConflicts } from '@/api/generation';
import type {
  ConstraintAnalysisDto,
  GenerationJobDto,
  GenerationJobRequest,
  GenerationOutcomeDto,
  GenerationWeights,
  GroupRef,
  MetricsDto,
  TimetableVersionDto,
  Uuid,
} from '@/api/types';
import { countLabel, formatCount, plural } from '@/lib/labels';
import { withFixedRules } from './priorities';

export type ScopeMode = 'all' | 'courses' | 'groups';

export interface GenerationFormState {
  scope: ScopeMode;
  courses: number[];
  groupIds: Uuid[];
  /** null — без базової версії (одиниці з навантаження). */
  baseVersionId: Uuid | null;
  weights: GenerationWeights;
}

export function initialForm(baseVersionId: Uuid | null): GenerationFormState {
  return {
    scope: 'all',
    courses: [],
    groupIds: [],
    baseVersionId,
    weights: { ...DEFAULT_WEIGHTS },
  };
}

/** Помилки форми до відправлення (сервер перевірить ще раз). Порожньо — можна запускати. */
export function validateForm(form: GenerationFormState): Partial<Record<'scope', string>> {
  const errors: Partial<Record<'scope', string>> = {};
  if (form.scope === 'courses' && form.courses.length === 0) errors.scope = 'Оберіть хоча б один курс';
  if (form.scope === 'groups' && form.groupIds.length === 0) errors.scope = 'Додайте хоча б одну групу';
  return errors;
}

/**
 * Запит несе всі 14 ваг (і ті, що не показані як пріоритети, — з типовими значеннями): core прийняв би й
 * частину, але так задача точно та, яку бачила людина. Ліміту часу немає: генерація зупиняється сама, коли розклад
 * перестає покращуватися (автоматичний режим). «Без базової» — це явний `fromScratch`: без нього core бере
 * за базову опубліковану версію.
 */
export function toJobRequest(form: GenerationFormState, semesterId: Uuid): GenerationJobRequest {
  return {
    semesterId,
    scope: {
      ...(form.scope === 'courses' ? { courses: form.courses } : {}),
      ...(form.scope === 'groups' ? { groupIds: form.groupIds } : {}),
    },
    baseVersionId: form.baseVersionId,
    ...(form.baseVersionId ? {} : { fromScratch: true }),
    weights: form.weights,
  };
}

/** «1 хв 05 с», «45 с». */
export function formatSeconds(totalSeconds: number): string {
  const seconds = Math.max(0, Math.round(totalSeconds));
  if (seconds < 60) return `${seconds}\u00a0с`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return rest === 0 ? `${minutes}\u00a0хв` : `${minutes}\u00a0хв ${String(rest).padStart(2, '0')}\u00a0с`;
}

/** Скільки секунд задача розвʼязувалась (за останньою точкою прогресу або моментами старту й кінця). */
export function elapsedSeconds(job: GenerationJobDto): number {
  if (job.startedAt && job.finishedAt) return (Date.parse(job.finishedAt) - Date.parse(job.startedAt)) / 1000;
  return job.progress.at(-1)?.t ?? 0;
}

/**
 * Скільки секунд задача йде зараз — лічильник «Минуло» тикає й тоді, коли покращень немає (саме тоді вона
 * зупиниться сама). `startedAt` core ставить на першу точку прогресу, тож додаємо її час від старту розвʼязувача.
 */
export function liveElapsedSeconds(job: GenerationJobDto, nowMs: number): number {
  const lastPoint = job.progress.at(-1)?.t ?? 0;
  if (!job.startedAt) return lastPoint;
  const sinceStart = (nowMs - Date.parse(job.startedAt)) / 1000 + (job.progress[0]?.t ?? 0);
  return Math.max(lastPoint, sinceStart);
}

/**
 * Час задачі для панелі й рядка історії — однаковий: поки задача розвʼязується, він тикає (`liveElapsedSeconds`),
 * а не стоїть на моменті останнього покращення; завершена — від старту до кінця.
 */
export function shownElapsedSeconds(job: GenerationJobDto, nowMs: number): number {
  return job.status === 'RUNNING' ? liveElapsedSeconds(job, nowMs) : elapsedSeconds(job);
}

/** Що бачить диспетчер, поки генерація йде без ліміту часу. */
export const AUTO_STOP_SENTENCE =
  'Генерація зупиниться сама, коли розклад перестане покращуватися. Можна зупинити раніше — збережеться найкращий варіант.';

/**
 * Чому задача зупинилась — одним реченням для панелі. Старі задачі причини не мають: для них лише ліміт, з яким
 * їх запускали. null — задача ще йде або закінчилась без розкладу (тоді пояснює статус).
 */
export function stopReasonSentence(job: GenerationJobDto): string | null {
  if (job.status !== 'SOLVED') return null;
  const limit = job.timeLimitSeconds ? formatSeconds(job.timeLimitSeconds) : null;
  switch (job.stopReason) {
    case 'NO_IMPROVEMENT':
      return limit ? `Зупинилась раніше ліміту ${limit}: розклад перестав покращуватися.` : 'Зупинилась сама: розклад перестав покращуватися.';
    case 'STOPPED':
      return 'Зупинено вручну — збережено найкращий варіант на той момент.';
    case 'SAFETY_CAP':
      return 'Зупинилась на найдовшому часі, який дозволяє сервер; розклад ще міг покращитися.';
    case 'TIME_LIMIT':
      return limit ? `Зупинилась на ліміті часу ${limit} (старий режим із фіксованим лімітом).` : null;
    // стара задача: причини сервер не знав
    case null:
    case undefined:
      return limit ? `Запуск зі старим фіксованим лімітом ${limit}.` : null;
  }
}

/** Причина зупинки двома-трьома словами для рядка історії; null — немає що сказати. */
export function stopReasonLabel(job: GenerationJobDto): string | null {
  if (isActiveStatus(job.status)) return job.stopRequested ? 'зупиняється' : null;
  if (job.status !== 'SOLVED') return null;
  const limit = job.timeLimitSeconds ? `ліміт ${formatSeconds(job.timeLimitSeconds)}` : null;
  switch (job.stopReason) {
    case 'NO_IMPROVEMENT':
      return 'зупинилась сама';
    case 'STOPPED':
      return 'зупинено вручну';
    case 'SAFETY_CAP':
      return 'межа часу сервера';
    case 'TIME_LIMIT':
    case null:
    case undefined:
      return limit;
  }
}

const isActiveStatus = (status: GenerationJobDto['status']) => status === 'QUEUED' || status === 'RUNNING';

// ───────────────────────── «Було / Стало» ─────────────────────────

export interface ComparisonRow {
  key: string;
  label: string;
  /** null — «Було» невідоме (сервер не порахував метрики бази): показуємо лише «Стало». */
  before: number | null;
  after: number;
  /** Правило цього показника задача не враховувала («Не враховувати», вага 0): різниця — нейтральна. */
  ignored?: boolean;
}

type CountKey = Exclude<keyof MetricsDto, 'perGroup' | 'hardConflicts'>;

/** Яка вага керує показником «Було / Стало» (як `ConstraintWeights` у scheduler). */
const METRIC_WEIGHT: Partial<Record<CountKey, keyof GenerationWeights>> = {
  groupWindows: 'windows',
  teacherWindows: 'teacherWindows',
  teacherShiftWaits: 'teacherShiftWait',
  brokenDays: 'brokenDays',
  latePairs: 'latePairs',
  studentOnePairDays: 'studentOnePairDay',
  loneSubgroupSlots: 'subgroupsTogether',
  teacherDays: 'teacherDays',
  teacherOnePairDays: 'teacherDays',
  teacherOverloadDays: 'teacherOverload',
};

/** Яка вага керує обмеженням розвʼязувача (`constraintId`, як `ConstraintWeights` у scheduler). */
const CONSTRAINT_WEIGHT: Record<string, keyof GenerationWeights> = {
  'Group windows': 'windows',
  'Teacher windows': 'teacherWindows',
  'Teacher shift wait': 'teacherShiftWait',
  'Broken day': 'brokenDays',
  'Halves paired': 'brokenDays',
  'Late pair': 'latePairs',
  'Group one pair day': 'studentOnePairDay',
  'Subgroup alone': 'subgroupsTogether',
  'Subgroups apart': 'subgroupsTogether',
  'Teacher one pair day': 'teacherDays',
  'Teacher extra day': 'teacherDays',
  'Teacher overload': 'teacherOverload',
  'Discipline twice': 'disciplineTwice',
  'Unwanted slot': 'preferences',
  'Room preference': 'homeRoom',
  'Unit moved': 'stability',
  'Room changed': 'stability',
  'Special room lost': 'specialRooms',
};

/**
 * Правила, які задача не враховувала: вага 0 («Не враховувати»). Порожньо, коли ваг немає (стара задача): тоді
 * нічого не вигадуємо й показуємо все як раніше.
 */
export function ignoredWeights(job: Pick<GenerationJobDto, 'weights'>): ReadonlySet<keyof GenerationWeights> {
  const ignored = new Set<keyof GenerationWeights>();
  if (!job.weights) return ignored;
  for (const [key, value] of Object.entries(job.weights)) {
    if (value === 0) ignored.add(key as keyof GenerationWeights);
  }
  return ignored;
}

/** Обмеження розвʼязувача, яке задача не враховувала. */
export function constraintIgnored(item: Pick<ConstraintAnalysisDto, 'constraintId'>, ignored: ReadonlySet<keyof GenerationWeights>): boolean {
  const weight = item.constraintId ? CONSTRAINT_WEIGHT[item.constraintId] : undefined;
  return weight !== undefined && ignored.has(weight);
}

/** Показники «Було / Стало» у порядку таблиці; нові (genfix §3.3) — лише коли сервер їх порахував. */
const METRIC_ROWS: ReadonlyArray<{ key: CountKey; label: string }> = [
  { key: 'groupWindows', label: 'Вікна груп' },
  { key: 'teacherWindows', label: 'Вікна викладачів' },
  { key: 'teacherShiftWaits', label: 'Очікування між змінами' },
  { key: 'brokenDays', label: 'Рвані дні' },
  { key: 'latePairs', label: '4-та пара зміни' },
  { key: 'studentOnePairDays', label: 'Дні груп з однією парою' },
  { key: 'loneSubgroupSlots', label: 'Підгрупа на парі, інша без заняття' },
  { key: 'teacherDays', label: 'Робочі дні викладачів' },
  { key: 'teacherOnePairDays', label: 'Дні викладачів з однією парою' },
  { key: 'teacherOverloadDays', label: 'Перевантажені дні викладачів' },
  { key: 'maxPairsPerDay', label: 'Макс. пар на день' },
];

const BASE_KEYS = ['groupWindows', 'teacherWindows', 'brokenDays', 'latePairs', 'maxPairsPerDay'] as const;

/**
 * Метрики, яким можна вірити як «Було». Нульовий набір — це не «ідеальний розклад», а метрики, яких
 * не порахували (у версії з парами «Макс. пар на день» не буває 0), тому такий набір відкидаємо.
 */
export function usableMetrics(metrics: MetricsDto | null | undefined): MetricsDto | null {
  if (!metrics) return null;
  return BASE_KEYS.every((key) => metrics[key] === 0) ? null : metrics;
}

const numberOrNull = (value: number | null | undefined): number | null => (typeof value === 'number' ? value : null);

/** Базова версія задачі, як її знає список версій. */
export type BaseVersionInfo = Pick<TimetableVersionDto, 'metrics' | 'hardConflicts'>;

/** «Було» метрик: з задачі, а якщо там порожньо — з базової версії. */
function metricsBefore(job: GenerationJobDto, base: BaseVersionInfo | null | undefined): MetricsDto | null {
  return usableMetrics(job.metricsBefore) ?? (job.baseVersionId ? usableMetrics(base?.metrics) : null);
}

/**
 * «Було» конфліктів редактора — з бази, а не з першої точки прогресу (genfix B2): розвʼязувач стартує
 * зі своїх тимчасових накладок, і «34 → 0» для бази без конфліктів було б неправдою. Порядок:
 * `metricsBefore.hardConflicts`, далі конфлікти базової версії; нічого — «Було» не показуємо.
 *
 * Це число перевірки конфліктів core (накладки, аудиторії, зміни, недоступність), а не жорстких правил
 * розвʼязувача: пʼятниці понад межу й вікна груп вона не рахує, тож у рядок «Жорсткі порушення» воно не йде.
 */
export function conflictsBefore(job: GenerationJobDto, base?: BaseVersionInfo | null): number | null {
  const fromJob = numberOrNull(job.metricsBefore?.hardConflicts);
  if (fromJob !== null) return fromJob;
  return job.baseVersionId && base ? base.hardConflicts : null;
}

/**
 * Жорсткі порушення результату за правилами розвʼязувача — тими самими, що й графік «Наживо», речення
 * «N жорстких порушень» і «Готово з конфліктами». null — оцінки немає.
 */
export function hardAfter(job: GenerationJobDto): number | null {
  const hard = jobHardScore(job);
  return hard === null ? null : Math.abs(hard);
}

/**
 * «Було» жорстких порушень: оцінка бази розвʼязувачем до розвʼязання (`baseHardScore`) — ті самі правила й ваги,
 * що й «Стало» (з пʼятницею понад межу й вікнами груп). null — оцінки немає (з нуля, стара задача).
 */
export function hardBefore(job: Pick<GenerationJobDto, 'baseHardScore'>): number | null {
  const hard = numberOrNull(job.baseHardScore);
  return hard === null ? null : Math.abs(hard);
}

/**
 * Рядки «Було / Стало»: жорсткі порушення, конфлікти редактора і метрики версії. Якщо «Було» невідоме, його
 * не показуємо зовсім, щоб «0 → 18» не виглядало погіршенням.
 *
 * «Було» жорстких порушень — лише з оцінки бази розвʼязувачем; число перевірки конфліктів — інший набір правил
 * («0 → 0», коли графік показує 2 → 0), тож воно йде окремим рядком «Конфлікти в редакторі».
 */
export function comparisonRows(job: GenerationJobDto, base?: BaseVersionInfo | null): ComparisonRow[] {
  const after = job.metricsAfter;
  if (!after) return [];
  const ignored = ignoredWeights(job);
  const before = metricsBefore(job, base);
  const rows: ComparisonRow[] = [];
  const hard = hardAfter(job);
  if (hard !== null) rows.push({ key: 'hard', label: 'Жорсткі порушення', before: hardBefore(job), after: hard });
  const conflicts = numberOrNull(after.hardConflicts);
  if (conflicts !== null) rows.push({ key: 'conflicts', label: 'Конфлікти в редакторі', before: conflictsBefore(job, base), after: conflicts });
  for (const { key, label } of METRIC_ROWS) {
    const value = numberOrNull(after[key]);
    if (value === null) continue;
    const weight = METRIC_WEIGHT[key];
    rows.push({ key, label, before: before ? numberOrNull(before[key]) : null, after: value, ignored: weight !== undefined && ignored.has(weight) });
  }
  return rows;
}

// ───────────────────────── Аналіз обмежень (genfix B7) ─────────────────────────

export interface AnalysisRow {
  key: string;
  constraint: string;
  count: number;
  hard: boolean;
}

export interface AnalysisSplit {
  /** Порушення, що зачіпають пари, які генератор міг рухати. */
  remaining: AnalysisRow[];
  /** Бонуси (половинки в парі): це досягнення, а не порушення. */
  achieved: AnalysisRow[];
  /** Обмеження без порушень у вибраних групах. */
  clean: string[];
  /** Порушення лише в закріплених парах поза вибором. */
  outsideScope: number;
  /** Правила, які задача не враховувала («Не враховувати»): не «лишилось», а довідка сірим. */
  ignored: AnalysisRow[];
}

/** Рядок-бонус: за прапорцем, а в старих задачах — за додатним мʼяким балом (лише бонус його має). */
export function isBonus(item: ConstraintAnalysisDto): boolean {
  if (typeof item.bonus === 'boolean') return item.bonus;
  const score = parseScore(item.score);
  return score !== null && score.soft > 0;
}

export function splitAnalysis(
  items: readonly ConstraintAnalysisDto[],
  ignored: ReadonlySet<keyof GenerationWeights> = new Set(),
): AnalysisSplit {
  const split: AnalysisSplit = { remaining: [], achieved: [], clean: [], outsideScope: 0, ignored: [] };
  for (const item of items) {
    const key = item.constraintId ?? item.constraint;
    if (constraintIgnored(item, ignored)) {
      if (item.matchCount > 0) split.ignored.push({ key, constraint: item.constraint, count: item.matchCount, hard: false });
      continue;
    }
    if (isBonus(item)) {
      if (item.matchCount > 0) split.achieved.push({ key, constraint: item.constraint, count: item.matchCount, hard: false });
      continue;
    }
    const hard = (parseScore(item.score)?.hard ?? 0) < 0;
    const inScope = Math.min(item.matchCount, numberOrNull(item.scopeMatchCount) ?? item.matchCount);
    split.outsideScope += item.matchCount - inScope;
    if (inScope > 0) split.remaining.push({ key, constraint: item.constraint, count: inScope, hard });
    else split.clean.push(item.constraint);
  }
  return split;
}

// ───────────────────────── Що змінилось і по групах (genfix B8) ─────────────────────────

const PAIR_FORMS_GEN = ['пари', 'пар', 'пар'] as const;
const PAIR_FORMS = ['пара', 'пари', 'пар'] as const;

/**
 * «Переставлено 34 з 53 пар, ще 5 — в іншій аудиторії, 44 отримали аудиторію.» — ті самі три види, що й у порівнянні
 * версій («Переміщено», «Інша аудиторія», «Аудиторію призначено»). null — сервер не порахував або бази не було.
 */
export function outcomeSentence(outcome: GenerationOutcomeDto | null | undefined): string | null {
  if (!outcome || outcome.total === 0) return null;
  const assigned = outcome.roomAssigned ?? 0;
  const rooms = [
    outcome.roomChanged > 0 ? `ще ${outcome.roomChanged} — в іншій аудиторії` : null,
    assigned > 0 ? `${outcome.roomChanged > 0 ? '' : 'ще '}${assigned} ${assigned % 10 === 1 && assigned % 100 !== 11 ? 'отримала' : 'отримали'} аудиторію, якої не було` : null,
  ].filter(Boolean);
  return `Переставлено ${outcome.moved} з ${outcome.total}\u00a0${plural(outcome.total, PAIR_FORMS_GEN)}${rooms.length > 0 ? `, ${rooms.join(', ')}` : ''}.`;
}

const NEW_PAIR_FORMS = ['нова пара', 'нові пари', 'нових пар'] as const;

/**
 * Чому в чернетці пар більше, ніж «з M»: решта не мала базового місця, яке можна порівняти, — закріплені чи поза
 * вибором (стоять, як у базовій) і нові з навантаження. «Ще 3 пари чернетки: 2 — закріплені чи поза вибором, 1 нова
 * пара — у базовій її не було.» null — нічого понад «з M» або стара задача.
 */
export function outcomeDraftSentence(outcome: GenerationOutcomeDto | null | undefined, hasBase = true): string | null {
  if (!outcome) return null;
  const kept = outcome.kept ?? 0;
  const added = outcome.added ?? 0;
  if (kept + added === 0) return null;
  const parts = [
    // без базової (fromScratch) групи поза вибором стоять, як в опублікованій, а нові пари — уся чернетка вибору
    kept > 0 ? `${formatCount(kept)} — ${hasBase ? 'закріплені чи поза вибором, стоять, як у базовій' : 'поза вибором, стоять, як в опублікованій'}` : null,
    added > 0 ? `${countLabel(added, NEW_PAIR_FORMS)} з навантаження${hasBase ? ` — у базовій ${added === 1 ? 'її' : 'їх'} не було` : ''}` : null,
  ].filter(Boolean);
  return `Ще ${countLabel(kept + added, PAIR_FORMS)} чернетки: ${parts.join('; ')}.`;
}

export type GroupColumnKey = 'latePairs' | 'windows' | 'brokenDays' | 'onePairDays';

export const GROUP_COLUMNS: ReadonlyArray<{ key: GroupColumnKey; label: string }> = [
  { key: 'latePairs', label: '4-та пара зміни' },
  { key: 'windows', label: 'Вікна' },
  { key: 'brokenDays', label: 'Рвані дні' },
  { key: 'onePairDays', label: 'Дні з однією парою' },
];

/** Яка вага керує колонкою «По групах» (як `METRIC_WEIGHT` для «Було / Стало»). */
const GROUP_COLUMN_WEIGHT: Record<GroupColumnKey, keyof GenerationWeights> = {
  latePairs: 'latePairs',
  windows: 'windows',
  brokenDays: 'brokenDays',
  onePairDays: 'studentOnePairDay',
};

export interface GroupComparisonRow {
  group: GroupRef;
  /** `ignored` — правило колонки задача не враховувала (вага 0): зміна не «краща» й не «гірша». */
  cells: Array<{ key: GroupColumnKey; before: number | null; after: number | null; ignored?: boolean }>;
  /** Скільки пар групи переставлено; null — невідомо. */
  moved: { moved: number; total: number } | null;
}

/**
 * Таблиця по групах області: показники до і після та скільки пар переставлено. Групи — з самої задачі
 * (`groups`), а для старих задач без списку — ті, що є в метриках результату.
 */
export function groupComparison(job: GenerationJobDto, base?: BaseVersionInfo | null): GroupComparisonRow[] {
  const after = job.metricsAfter?.perGroup ?? [];
  if (after.length === 0) return [];
  const beforeById = new Map((metricsBefore(job, base)?.perGroup ?? []).map((row) => [row.group.id, row]));
  const afterById = new Map(after.map((row) => [row.group.id, row]));
  const movedById = new Map((job.outcome?.perGroup ?? []).map((row) => [row.group.id, row]));
  const groups = job.groups && job.groups.length > 0 ? job.groups : after.map((row) => row.group);
  const ignored = ignoredWeights(job);
  return groups.map((group) => {
    const a = afterById.get(group.id);
    const b = beforeById.get(group.id);
    const moved = movedById.get(group.id);
    return {
      group,
      cells: GROUP_COLUMNS.map(({ key }) => ({
        key,
        before: b ? numberOrNull(b[key]) : null,
        after: a ? numberOrNull(a[key]) : null,
        ignored: ignored.has(GROUP_COLUMN_WEIGHT[key]),
      })),
      moved: moved ? { moved: moved.moved, total: moved.total } : null,
    };
  });
}

// ───────────────────────── Параметри задачі (genfix B8) ─────────────────────────

const GROUP_FORMS = ['група', 'групи', 'груп'] as const;
const SHOWN_CODES = 6;

/** Які групи генерувались: «Усі групи», «4 курс · 12 груп», «4КІ1, 4КІ2, 4КІ3». null — стара задача без області. */
export function jobScopeText(job: Pick<GenerationJobDto, 'scope' | 'groups'>): string | null {
  const scope = job.scope;
  if (!scope) return null;
  if (scope.groupIds.length === 0 && scope.courses.length === 0) return 'Усі групи';
  const groups = job.groups ?? [];
  const parts: string[] = [];
  if (scope.courses.length > 0) {
    const courses = [...scope.courses].sort((a, b) => a - b);
    parts.push(courses.length === 1 ? `${courses[0] ?? ''} курс` : `${courses.join(', ')} курси`);
  }
  if (scope.groupIds.length > 0) {
    const byId = new Map(groups.map((group) => [group.id, group.code]));
    const codes = scope.groupIds.map((id) => byId.get(id) ?? '—');
    const shown = codes.slice(0, SHOWN_CODES).join(', ');
    parts.push(codes.length > SHOWN_CODES ? `${shown} і ще ${codes.length - SHOWN_CODES}` : shown);
  }
  const text = parts.join(' і ');
  return scope.courses.length > 0 && groups.length > 0 ? `${text} · ${countLabel(groups.length, GROUP_FORMS)}` : text;
}

/**
 * Пріоритети задачі одним рядком для історії й панелі. Стара задача (`legacyWeights`) мала лише пʼять правил
 * першої версії генератора: показуємо їхні ваги, а не «типові» правила, яких тоді не було.
 */
export function jobPrioritiesText(job: GenerationJobDto, changed: ReadonlyArray<{ rule: { label: string }; text: string }>): string {
  const weights = job.weights;
  if (job.legacyWeights && weights) {
    return (
      `стара версія генератора, лише 5 правил: вікна ${weights.windows}, рвані дні ${weights.brokenDays}, ` +
      `пізні пари ${weights.latePairs}, побажання ${weights.preferences}, аудиторія ${weights.homeRoom}`
    );
  }
  return changed.length === 0 ? 'типові' : changed.map(({ rule, text }) => `${rule.label} — ${text.toLocaleLowerCase('uk')}`).join('; ');
}

/** Чи має задача власні параметри (новий сервер). Без них параметри не вигадуємо з поточної форми. */
export function jobHasParams(job: GenerationJobDto): boolean {
  return Boolean(job.scope && job.weights);
}

/** Форма з параметрів задачі: у лівій панелі, поки задача йде, і для «Взяти ці параметри». */
export function formFromJob(job: GenerationJobDto): GenerationFormState {
  const scope = job.scope;
  const mode: ScopeMode = scope && scope.groupIds.length > 0 ? 'groups' : scope && scope.courses.length > 0 ? 'courses' : 'all';
  return {
    scope: mode,
    courses: mode === 'courses' && scope ? [...scope.courses] : [],
    groupIds: mode === 'groups' && scope ? [...scope.groupIds] : [],
    baseVersionId: job.baseVersionId,
    // правила «Діє завжди» не вибирають: стара задача могла нести для них іншу вагу, у формі — типова
    weights: withFixedRules(normalizeWeights(job.weights) ?? { ...DEFAULT_WEIGHTS }),
  };
}

const STATUS_TITLE: Record<GenerationJobDto['status'], string> = {
  QUEUED: 'У черзі',
  RUNNING: 'Розвʼязується',
  SOLVED: 'Готово',
  FAILED: 'Не вдалося',
  CANCELLED: 'Скасовано',
};

/** Диспетчер зупинив задачу, і найкращий варіант на той момент став чернеткою (core: SOLVED + `STOPPED`). */
export function stoppedManually(job: Pick<GenerationJobDto, 'status' | 'stopReason'>): boolean {
  return job.status === 'SOLVED' && job.stopReason === 'STOPPED';
}

/**
 * Стан задачі словом; SOLVED з hard < 0 — «Готово з конфліктами» (genfix B6), а не зелене «Готово». Зупинена
 * вручну — «Зупинено» (чернетку збережено), а не «Готово», яке означає, що генерація дійшла до кінця сама.
 */
export function jobStatusTitle(job: GenerationJobDto): string {
  const conflicts = solvedWithConflicts(job);
  if (stoppedManually(job)) return conflicts ? 'Зупинено з конфліктами' : 'Зупинено';
  return conflicts ? 'Готово з конфліктами' : STATUS_TITLE[job.status];
}

/**
 * Один id сповіщень задачі: «запущено» → «зупиняємо» → «зупинено / завершено» замінюють одне одне,
 * а не складаються стосом над результатом.
 */
export function generationToastId(jobId: Uuid): string {
  return `generation-job-${jobId}`;
}

export interface CompletionNotice {
  level: 'success' | 'warning';
  title: string;
  description: string;
  /** `generationToastId` задачі: заміняє її «запущено» чи «зупиняємо». */
  id: string;
}

/**
 * Сповіщення про завершену задачу (SSE `generation.completed`). Готово без конфліктів — успіх; готово з
 * жорсткими конфліктами — попередження з їх кількістю, а не зелена галочка поруч із «Готово з конфліктами»
 * (genfix B6). Інші стани сповіщення не мають: скасування й помилку видно на панелі задачі.
 */
export function completionNotice(job: GenerationJobDto): CompletionNotice | null {
  if (job.status !== 'SOLVED') return null;
  const id = generationToastId(job.id);
  if (solvedWithConflicts(job)) {
    const hard = Math.abs(jobHardScore(job) ?? 0);
    return {
      id,
      level: 'warning',
      title: stoppedManually(job) ? 'Генерацію зупинено з конфліктами' : 'Генерацію завершено з конфліктами',
      description: `Чернетку збережено, але в ній ${countLabel(hard, ['жорсткий конфлікт', 'жорсткі конфлікти', 'жорстких конфліктів'])}: виправте їх перед публікацією.`,
    };
  }
  if (job.stopReason === 'STOPPED') {
    return {
      id,
      level: 'success',
      title: 'Генерацію зупинено',
      description: 'Найкращий варіант на момент зупинки збережено як нову чернетку — відкрийте й перегляньте її.',
    };
  }
  return {
    id,
    level: 'success',
    title: 'Генерацію завершено',
    description: 'Результат збережено як нову чернетку — відкрийте й перегляньте її.',
  };
}

/** Рівні поділки осі часу без повторів після округлення: 0, 5, 10, 15 с. */
export function timeTicks(end: number, target = 5): number[] {
  const safeEnd = Math.max(1, Math.ceil(end));
  const raw = safeEnd / target;
  const step = [1, 2, 5, 10, 15, 30, 60, 120, 300].find((candidate) => candidate >= raw) ?? Math.ceil(raw / 60) * 60;
  const ticks: number[] = [];
  for (let t = 0; t <= safeEnd; t += step) ticks.push(t);
  return ticks;
}

const BASELINE_FORMS = {
  hard: ['жорсткий конфлікт', 'жорсткі конфлікти', 'жорстких конфліктів'],
  solverHard: ['жорстке порушення', 'жорсткі порушення', 'жорстких порушень'],
} as const;

/**
 * Жорсткі порушення версії за правилами генератора: оцінка бази в найновішій задачі, що з неї стартувала
 * (`baseHardScore`). Версія до запуску сервером не оцінюється, тож інакше — null. Задача з вужчим охопленням
 * рахує лише свої групи: число тоді — нижня межа, але «порушень немає» за ним уже не скажемо.
 */
export function solverHardOfVersion(
  jobs: ReadonlyArray<Pick<GenerationJobDto, 'baseVersionId' | 'baseHardScore' | 'createdAt'>>,
  versionId: Uuid,
): number | null {
  const [latest] = jobs
    .filter((job) => job.baseVersionId === versionId && typeof job.baseHardScore === 'number')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return latest ? hardBefore(latest) : null;
}

/**
 * «Було» до запуску одним реченням: що генератор намагатиметься покращити. Нулі не називаємо;
 * плитки з числами не потрібні — після запуску з'явиться таблиця «Було і стало».
 *
 * `solverHard` — жорсткі порушення за правилами генератора (`solverHardOfVersion`): редактор не знає ліміту пар
 * у пʼятницю й вважає вікна груп мʼякими, тож «Конфліктів немає» при них було б неправдою.
 */
export function baselineSentence(version: TimetableVersionDto, solverHard: number | null = null): string {
  // одне число, що вирішує: конфлікти; вікна й рвані дні — у «Подробицях» редактора розкладу
  if (version.hardConflicts > 0) return `${countLabel(version.hardConflicts, BASELINE_FORMS.hard)}.`;
  if (solverHard !== null && solverHard > 0) {
    return `Редактор конфліктів не бачить, але за правилами генератора тут ${countLabel(solverHard, BASELINE_FORMS.solverHard)}.`;
  }
  const m = version.metrics;
  // «4-та пара зміни» — не вада (коледж вважає її звичайною), тож до «лишились вікна» не входить
  const soft = m ? m.teacherWindows + m.groupWindows + m.brokenDays : 0;
  // до першого запуску базу за правилами генератора ніхто не оцінював: «конфліктів немає» було б обіцянкою,
  // яку графік жорстких порушень одразу спростує (пʼятниця понад межу, вікна груп, підгрупи)
  if (solverHard === null) {
    const editor = soft > 0 ? 'Редактор конфліктів не бачить, лишились вікна чи рвані дні.' : 'Редактор конфліктів і вікон не бачить.';
    return `${editor} Ліміт пар у пʼятницю, вікна груп і підгрупи генератор перевірить під час запуску.`;
  }
  return soft > 0 ? 'Конфліктів немає, лишились вікна чи рвані дні.' : 'Конфліктів і вікон немає.';
}
