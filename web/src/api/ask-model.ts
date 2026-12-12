/**
 * Типи, межі, підписи й чисті функції питань і чернеток (core `AskDtos`, lane 3-7a) без залежностей від
 * API-клієнта: їх імпортують і `api/ask.ts`, і мок-API (тести в середовищі node не тягнуть авторизацію).
 */
import type { IsoDate, Nullable, Uuid } from './types';
import type { AiMode } from './assist';

// ───────────────────────── Типи (core `AskDtos`, `QueryDsl`) ─────────────────────────

export type QueryMetric = 'ABSENCE_HOURS' | 'UNEXCUSED_HOURS' | 'AVERAGE_GRADE' | 'UNSATISFACTORY_COUNT' | 'NOT_CERTIFIED_COUNT';
export type QueryComparator = 'GT' | 'GTE' | 'LT' | 'LTE' | 'EQ';
export type QueryGroupBy = 'STUDENT' | 'DISCIPLINE' | 'STUDENT_DISCIPLINE' | 'GROUP';
export type QueryOrder = 'DESC' | 'ASC';
/** Шкала середнього балу (`journal.GradeScale`). */
export type AskGradeScale = 'FIVE' | 'TWELVE' | 'HUNDRED';

/** Хто прочитав питання: правила самі чи правила разом із ШІ (справжнім або демо). */
export type AskSource = 'RULES' | 'LIVE' | 'DEMO';

export interface QueryScope {
  groupId: Nullable<Uuid>;
  /** `null` — усі дисципліни групи, які людина бачить. */
  disciplineId: Nullable<Uuid>;
  /** `null` — усі студенти групи. */
  studentId: Nullable<Uuid>;
}

export interface QueryPeriod {
  from: Nullable<IsoDate>;
  to: Nullable<IsoDate>;
}

/**
 * Питання як запит із білого списку. З `GET /query` будь-яка частина може бути `null`, поки питання неповне;
 * `POST /query/run` приймає лише повний запит (`isCompleteDsl`). `comparator` і `threshold` — разом або жодного.
 */
export interface QueryDsl {
  metric: Nullable<QueryMetric>;
  scope: Nullable<QueryScope>;
  period: Nullable<QueryPeriod>;
  comparator: Nullable<QueryComparator>;
  /** 0..10 000, до двох знаків після коми. */
  threshold: Nullable<number>;
  groupBy: Nullable<QueryGroupBy>;
  order: Nullable<QueryOrder>;
  /** 1..100 рядків. */
  limit: Nullable<number>;
}

/** Повний запит, який можна рахувати. */
export interface CompleteQueryDsl extends QueryDsl {
  metric: QueryMetric;
  scope: QueryScope & { groupId: Uuid };
  period: { from: IsoDate; to: IsoDate };
  groupBy: QueryGroupBy;
  order: QueryOrder;
  limit: number;
}

/** Частина запиту, яку редагує фішка. */
export type ChipField = 'metric' | 'group' | 'discipline' | 'student' | 'period' | 'threshold' | 'groupBy' | 'order' | 'limit';

export interface AskChip {
  field: ChipField;
  label: string;
}

export interface AskInterpretation {
  /** Один рядок українською, фішки через « · ». */
  text: string;
  chips: AskChip[];
}

/** Те, що варто знати, але що не зупинило відповідь (ШІ вимкнено, період обрізано до семестру…). */
export interface AskNotice {
  code: string;
  message: string;
}

export interface AskGroupOption {
  id: Uuid;
  code: string;
}

export interface AskDisciplineOption {
  id: Uuid;
  shortName: string;
  name: string;
}

/** Що можна обрати у фішках: групи, які людина бачить, і дисципліни обраної групи. */
export interface AskOptions {
  groups: AskGroupOption[];
  disciplines: AskDisciplineOption[];
}

/** `GET /api/assist/query?q=`. */
export interface InterpretDto {
  dsl: QueryDsl;
  interpretation: AskInterpretation;
  source: AskSource;
  /** Запит можна рахувати як є. */
  complete: boolean;
  /** Що додати чи чому так не можна (одне речення), коли `complete = false`. */
  clarification: Nullable<string>;
  notices: AskNotice[];
  options: Nullable<AskOptions>;
}

/** Стовпець результату: `student`, `discipline`, `group`, `value` або `secondary`. */
export type AskColumnKey = 'student' | 'discipline' | 'group' | 'value' | 'secondary';

export interface AskColumn {
  key: AskColumnKey;
  label: string;
}

export interface AskResultRow {
  /** «Прізвище Імʼя»: людина бачить групу, тож імена показуємо. */
  student: Nullable<{ id: Uuid; name: string }>;
  discipline: Nullable<{ id: Uuid; shortName: string; name: string }>;
  group: Nullable<{ id: Uuid; code: string }>;
  /** Години, середній бал (два знаки) чи кількість. */
  value: number;
  secondary: Nullable<number>;
  scale: Nullable<AskGradeScale>;
}

/** `POST /api/assist/query/run`. */
export interface AskResultDto {
  /** Запит, як його порахували (період обрізано до семестру). */
  dsl: CompleteQueryDsl;
  interpretation: AskInterpretation;
  columns: AskColumn[];
  rows: AskResultRow[];
  /** Рядків після порогу, до `limit`. */
  total: number;
  truncated: boolean;
  notices: AskNotice[];
}

export type DraftKind = 'GRADE_COMMENT' | 'PARENT_MESSAGE' | 'GROUP_ANNOUNCEMENT' | 'STUDENT_MESSAGE';
export type DraftTone = 'NEUTRAL' | 'FRIENDLY' | 'FORMAL' | 'STRICT';

/** `POST /api/assist/draft`. Адміністратор без `studentId` має вказати `groupId`. */
export interface DraftRequest {
  kind: DraftKind;
  tone?: Nullable<DraftTone>;
  /** Факти своїми словами, до 2000 символів після обрізання. Імена core маскує ще до ШІ. */
  context: string;
  groupId?: Nullable<Uuid>;
  studentId?: Nullable<Uuid>;
  /** Назва дисципліни, коли вона важлива (до 200 символів). */
  discipline?: Nullable<string>;
}

/** Чернетка з повернутими іменами; автор править її перед відправленням. */
export interface DraftDto {
  draft: string;
  /** До двох інших варіантів. */
  alternatives: string[];
  source: Exclude<AiMode, 'OFF'>;
}

// ───────────────────────── Межі й коди (core `AskProperties`, `AskProblems`) ─────────────────────────

export const ASK_QUESTION_MAX = 500;
export const ASK_LIMIT_MAX = 100;
export const ASK_THRESHOLD_MAX = 10_000;
export const DRAFT_CONTEXT_MAX = 2000;
export const DRAFT_DISCIPLINE_MAX = 200;

export const ASSIST_SCOPE_FORBIDDEN = 'ASSIST_SCOPE_FORBIDDEN';
export const ASSIST_STUDENT_NOT_FOUND = 'ASSIST_STUDENT_NOT_FOUND';
export const ASSIST_NO_SEMESTER = 'ASSIST_NO_SEMESTER';
export const ASSIST_RATE_LIMITED = 'ASSIST_RATE_LIMITED';

// ───────────────────────── Підписи (як `label()` енумів core) ─────────────────────────

export const METRIC_LABEL: Record<QueryMetric, string> = {
  ABSENCE_HOURS: 'Пропуски, год',
  UNEXCUSED_HOURS: 'Пропуски без поважної причини, год',
  AVERAGE_GRADE: 'Середній бал',
  UNSATISFACTORY_COUNT: 'Незадовільні оцінки',
  NOT_CERTIFIED_COUNT: 'Неатестації («на»)',
};

export const COMPARATOR_LABEL: Record<QueryComparator, string> = {
  GT: 'більше',
  GTE: 'не менше',
  LT: 'менше',
  LTE: 'не більше',
  EQ: 'рівно',
};

export const GROUP_BY_LABEL: Record<QueryGroupBy, string> = {
  STUDENT: 'по студентах',
  DISCIPLINE: 'по дисциплінах',
  STUDENT_DISCIPLINE: 'по студентах і дисциплінах',
  GROUP: 'по групі загалом',
};

export const ORDER_LABEL: Record<QueryOrder, string> = {
  DESC: 'спочатку найбільші',
  ASC: 'спочатку найменші',
};

export const DRAFT_KIND_LABEL: Record<DraftKind, string> = {
  GRADE_COMMENT: 'Коментар до оцінки',
  PARENT_MESSAGE: 'Повідомлення батькам',
  GROUP_ANNOUNCEMENT: 'Оголошення групі',
  STUDENT_MESSAGE: 'Повідомлення студентові',
};

export const DRAFT_TONE_LABEL: Record<DraftTone, string> = {
  NEUTRAL: 'Нейтрально',
  FRIENDLY: 'Тепло',
  FORMAL: 'Офіційно',
  STRICT: 'Суворо',
};

// ───────────────────────── Чисті функції ─────────────────────────

/** Те саме, що `QueryDsl.complete()` у core: усі обовʼязкові частини на місці. */
export function isCompleteDsl(dsl: QueryDsl | null | undefined): dsl is CompleteQueryDsl {
  return Boolean(
    dsl &&
      dsl.metric &&
      dsl.scope?.groupId &&
      dsl.period?.from &&
      dsl.period.to &&
      dsl.groupBy &&
      dsl.order &&
      dsl.limit !== null &&
      dsl.limit !== undefined,
  );
}

/** Поріг по-українськи: «2,5», «20». */
export function formatAskNumber(value: number): string {
  return new Intl.NumberFormat('uk-UA', { maximumFractionDigits: 2, useGrouping: false }).format(value);
}

/** «01.10.2026–31.10.2026» або один день; як `QueryLabels.period` у core. */
export function formatAskPeriod(from: IsoDate, to: IsoDate): string {
  const day = (iso: IsoDate) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}`;
  return from === to ? day(from) : `${day(from)}–${day(to)}`;
}
