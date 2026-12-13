/**
 * Чиста логіка сторінки «Google Classroom» (I-01): речення-підсумок, стани класу словами, шаблон назви з живим прикладом і
 * хід «Створити відсутні» рядок за рядком. Без React, щоб перевіряти юніт-тестами.
 */
import type { ClassroomCourseState, ClassroomCreateResultDto, ClassroomCuratorState, ClassroomProvider, ClassroomRowDto } from '@/api/classroom';
import { CLASSROOM_GRANT_REQUIRED, CLASSROOM_RATE_LIMITED, CLASSROOM_UNAVAILABLE } from '@/api/classroom-codes';
import { errorMessage, isApiError } from '@/api/errors';
import type { Uuid } from '@/api/types';
import type { StatusKind } from '@/components/ui';
import { todayInKyiv } from '@/lib/date';
import { plural } from '@/lib/labels';

// ───────────────────────── Стан класу ─────────────────────────

export const COURSE_STATE_LABEL: Readonly<Record<ClassroomCourseState, string>> = {
  ACTIVE: 'Активний',
  PROVISIONED: 'Чекає прийняття',
  ARCHIVED: 'В архіві',
  DECLINED: 'Відхилений',
  SUSPENDED: 'Призупинений',
  UNKNOWN: 'Стан невідомий',
};

/** Пояснення стану в підказці: що робити далі. */
export const COURSE_STATE_HINT: Readonly<Record<ClassroomCourseState, string>> = {
  ACTIVE: 'Студенти можуть приєднатися за кодом.',
  PROVISIONED: 'Клас створено, але викладач ще не прийняв його в Google Classroom. Відкрийте клас і натисніть «Прийняти».',
  ARCHIVED: 'Клас переміщено в архів у Google Classroom. Приєднатися за кодом не можна.',
  DECLINED: 'Викладач відхилив клас у Google Classroom.',
  SUSPENDED: 'Google призупинив клас. Зверніться до адміністратора Google Workspace коледжу.',
  UNKNOWN: 'Google повідомив стан, якого система ще не знає.',
};

export const COURSE_STATE_KIND: Readonly<Record<ClassroomCourseState, StatusKind>> = {
  ACTIVE: 'done',
  PROVISIONED: 'pending',
  ARCHIVED: 'draft',
  DECLINED: 'rejected',
  SUSPENDED: 'failed',
  UNKNOWN: 'draft',
};

export const NO_CLASS_LABEL = 'Класу ще немає';

/** Що сталося з куратором; `null` — нема що казати (вимкнено чи куратор сам власник). */
export function curatorLine(state: ClassroomCuratorState | null): string | null {
  switch (state) {
    case 'ADDED':
      return 'Куратора додано співвикладачем.';
    case 'INVITED':
      return 'Куратор отримав запрошення співвикладача.';
    case 'FAILED':
      return 'Куратора не вдалося додати співвикладачем.';
    case 'SKIPPED':
    case null:
      return null;
  }
}

export const PROVIDER_LABEL: Readonly<Record<ClassroomProvider, string>> = {
  FAKE: 'Демо-Classroom',
  DOMAIN: 'Google Workspace коледжу',
  TEACHER: 'Власний доступ викладача',
};

export const PROVIDER_HINT: Readonly<Record<ClassroomProvider, string>> = {
  FAKE: 'Класи справжнього Google не створюються: коди-зразки для перевірки.',
  DOMAIN: 'Сервісний акаунт коледжу створює класи від імені викладача й додає куратора співвикладачем.',
  TEACHER: 'Викладач підключає Google Classroom у профілі; куратор отримує запрошення.',
};

/** Позначка демо-режиму над таблицею. */
export const DEMO_NOTE = 'Демо-Classroom: класи справжнього Google не створюються, коди — зразки.';

// ───────────────────────── Підсумок ─────────────────────────

const GRADEBOOK_GEN = ['журналу', 'журналів', 'журналів'] as const;
const CLASS_ACC = ['клас', 'класи', 'класів'] as const;

/** Одне речення над таблицею: скільки журналів уже мають клас. */
export function summarySentence(rows: readonly ClassroomRowDto[]): string {
  const total = rows.length;
  const linked = rows.filter((row) => row.link !== null).length;
  if (total === 0) return 'Журналів у цьому семестрі немає.';
  if (linked === 0) return total === 1 ? 'Журнал ще не має класу.' : 'Жоден журнал ще не має класу.';
  if (linked === total) return total === 1 ? 'Журнал має клас.' : 'Усі журнали мають класи.';
  return `Класи є в ${linked} з ${total}\u00a0${plural(total, GRADEBOOK_GEN)}.`;
}

/** Журнали, для яких я можу створити клас і його ще немає. */
export function missingRows(rows: readonly ClassroomRowDto[]): ClassroomRowDto[] {
  return rows.filter((row) => row.canManage && row.link === null);
}

/** «Створити 3 класи» — підпис головної кнопки шторки. */
export function createLabel(count: number): string {
  return count === 1 ? 'Створити клас' : `Створити ${count}\u00a0${plural(count, CLASS_ACC)}`;
}

/**
 * Викладач класу одним рядком: власник привʼязаного класу. Рядок без класу показує «—»: ядро не читає власників
 * непривʼязаних журналів (зайвий запит заради однієї колонки).
 */
export function teachersLine(row: Pick<ClassroomRowDto, 'link'>): string {
  return row.link?.teacher?.shortName ?? '—';
}

// ───────────────────────── Шаблон назви ─────────────────────────

export const TEMPLATE_PLACEHOLDERS = ['discipline', 'group', 'years'] as const;
export type TemplatePlaceholder = (typeof TEMPLATE_PLACEHOLDERS)[number];
export type TemplateValues = Readonly<Record<TemplatePlaceholder, string>>;

export const PLACEHOLDER_LABEL: Readonly<Record<TemplatePlaceholder, string>> = {
  discipline: 'дисципліна',
  group: 'група',
  years: 'навчальний рік',
};

export const DEFAULT_NAME_TEMPLATE = '{discipline} · {group} · {years}';
export const DEFAULT_SECTION_TEMPLATE = '{group}';
/** Межа поля шаблону (`ClassroomSetting.TEMPLATE_MAX`). */
export const TEMPLATE_MAX = 300;
/** Межа назви класу в Google (`ClassroomLink.NAME_MAX`). */
export const COURSE_NAME_MAX = 750;

/** Навчальний рік «2026/27» за сьогоднішньою датою: з вересня — новий рік. */
export function currentYears(today: string = todayInKyiv()): string {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const start = month >= 9 ? year : year - 1;
  return `${start}/${String((start + 1) % 100).padStart(2, '0')}`;
}

/** `2026/2027` → `2026/27`; інший формат лишається як є. */
export function yearsLabel(academicYear: string): string {
  const match = /^(\d{4})\s*[/–-]\s*(\d{2})(\d{2})$/.exec(academicYear.trim());
  return match ? `${match[1]}/${match[3]}` : academicYear.trim();
}

/** Підставляє значення в шаблон; невідомі заготовки лишаються як написано (їх ловить `templateProblem`). */
export function renderTemplate(template: string, values: TemplateValues): string {
  return template
    .replace(/\{(\w+)\}/g, (whole, name: string) => ((TEMPLATE_PLACEHOLDERS as readonly string[]).includes(name) ? values[name as TemplatePlaceholder] : whole))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Помилка шаблону українською або `null`. */
export function templateProblem(template: string, { required = true }: { required?: boolean } = {}): string | null {
  const text = template.trim();
  if (text === '') return required ? 'Вкажіть шаблон.' : null;
  if (text.length > TEMPLATE_MAX) return `Не довше ${TEMPLATE_MAX} символів.`;
  let depth = 0;
  for (const char of text) {
    if (char === '{') depth += 1;
    if (char === '}') depth -= 1;
    if (depth < 0 || depth > 1) return 'Фігурні дужки мають іти парами: {group}.';
  }
  if (depth !== 0) return 'Фігурні дужки мають іти парами: {group}.';
  for (const match of text.matchAll(/\{([^}]*)\}/g)) {
    const name = match[1] ?? '';
    if (!(TEMPLATE_PLACEHOLDERS as readonly string[]).includes(name)) {
      return `Невідома заготовка {${name}}. Можна: ${TEMPLATE_PLACEHOLDERS.map((p) => `{${p}}`).join(', ')}.`;
    }
  }
  return null;
}

// ───────────────────────── Хід створення ─────────────────────────

export type RunStatus = 'waiting' | 'working' | 'created' | 'existing' | 'failed' | 'stopped';

export interface RunRow {
  gradebookId: Uuid;
  name: string;
  status: RunStatus;
  /** Код класу, коли він є. */
  code: string | null;
  /** Пояснення помилки чи зупинки. */
  message: string | null;
}

export function startRun(rows: readonly ClassroomRowDto[]): RunRow[] {
  return rows.map((row) => ({
    gradebookId: row.gradebookId,
    name: row.plannedName,
    status: 'waiting',
    code: null,
    message: null,
  }));
}

export function patchRun(run: readonly RunRow[], gradebookId: Uuid, patch: Partial<RunRow>): RunRow[] {
  return run.map((row) => (row.gradebookId === gradebookId ? { ...row, ...patch } : row));
}

/** Рядок після відповіді сервера на нього. */
export function fromResult(row: RunRow, result: ClassroomCreateResultDto | undefined): RunRow {
  if (!result)
    return {
      ...row,
      status: 'failed',
      message: 'Сервер не повернув результату для цього журналу.',
    };
  switch (result.status) {
    case 'CREATED':
      return {
        ...row,
        status: 'created',
        code: result.link?.enrollmentCode ?? null,
        name: result.link?.name ?? row.name,
        message: null,
      };
    case 'LINKED_EXISTING':
    case 'ALREADY_LINKED':
      return {
        ...row,
        status: 'existing',
        code: result.link?.enrollmentCode ?? null,
        name: result.link?.name ?? row.name,
        message: null,
      };
    case 'FAILED':
      return {
        ...row,
        status: 'failed',
        message: result.message ?? 'Google не створив клас.',
      };
  }
}

/**
 * Помилка запиту одного рядка. Квота Google, недоступність і відсутній доступ стосуються всіх наступних рядків:
 * тоді `stopAll` — далі не йдемо, решта стає «не створено».
 */
export function fromError(error: unknown): {
  message: string;
  stopAll: boolean;
} {
  const message = errorMessage(error);
  if (!isApiError(error)) return { message, stopAll: true };
  if (error.code === CLASSROOM_RATE_LIMITED || error.status === 429) {
    return {
      message: 'Google тимчасово обмежив кількість запитів. Спробуйте за хвилину: створені класи збережено.',
      stopAll: true,
    };
  }
  if (error.code === CLASSROOM_UNAVAILABLE || error.status === 503 || error.status === 502) return { message, stopAll: true };
  if (error.code === CLASSROOM_GRANT_REQUIRED) return { message, stopAll: true };
  if (error.kind === 'network' || error.kind === 'timeout') return { message, stopAll: true };
  return { message, stopAll: false };
}

/** Решта рядків після зупинки. */
export function stopRemaining(run: readonly RunRow[], message: string): RunRow[] {
  return run.map((row) => (row.status === 'waiting' || row.status === 'working' ? { ...row, status: 'stopped', message } : row));
}

export interface RunSummary {
  done: number;
  total: number;
  created: number;
  existing: number;
  failed: number;
  /** Not tried: stopped by the teacher or after Google refused the rest. */
  stopped: number;
  finished: boolean;
}

export function runSummary(run: readonly RunRow[]): RunSummary {
  const count = (...statuses: RunStatus[]) => run.filter((row) => statuses.includes(row.status)).length;
  const done = count('created', 'existing', 'failed', 'stopped');
  return {
    done,
    total: run.length,
    created: count('created'),
    existing: count('existing'),
    failed: count('failed'),
    stopped: count('stopped'),
    finished: done === run.length,
  };
}

/** Речення-підсумок у шторці: під час роботи — хід, після — результат. */
export function runSentence(run: readonly RunRow[]): string {
  const s = runSummary(run);
  if (!s.finished) return `Створюємо ${Math.min(s.done + 1, s.total)} з ${s.total}…`;
  const parts: string[] = [];
  if (s.created > 0) parts.push(s.created === 1 ? 'Створено 1 клас' : `Створено ${s.created}\u00a0${plural(s.created, CLASS_ACC)}`);
  if (s.existing > 0) parts.push(s.existing === 1 ? '1 клас уже був' : `${s.existing}\u00a0${plural(s.existing, CLASS_ACC)} уже були`);
  if (s.failed > 0) parts.push(s.failed === 1 ? '1 не вдалося' : `${s.failed} не вдалося`);
  // зупинені не пробували створювати: це не помилка, їх можна створити пізніше
  if (s.stopped > 0) parts.push(`${s.stopped} не створено`);
  if (parts.length === 0) return 'Нічого не створено.';
  const sentence = parts.join(', ');
  return `${sentence.charAt(0).toUpperCase()}${sentence.slice(1)}.`;
}
