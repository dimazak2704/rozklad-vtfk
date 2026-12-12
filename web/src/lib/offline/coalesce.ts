/**
 * Правила черги відміток без IndexedDB і мережі (чисті функції): як дотик лягає на вже чергову дію, що робити з
 * результатом пакета, коли повторювати і коли дія застаріла (PHASE-1-JOURNAL §11.8, DEC-19).
 *
 * Одна дія на клітинку (стовпець × студент): перший `baseVersion` (що бачив викладач до першої зміни) і останнє
 * значення. Якщо дію вже надсилали, а відповідь загубилась, сервер міг її застосувати: тоді `opId` не міняємо
 * (повтор дасть DUPLICATE), а нове значення чекає в `followUp` і піде окремою дією з версією з відповіді.
 */
import type { GradebookEntryDto, GradebookEntryOpResult, GradebookOpProblem, Uuid } from '@/api/types';
import { backoffDelay } from '@/api/sse';

/** Відмітки старші за 7 днів не надсилаємо (DEC-19). */
export const OP_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Знімок пари (імена студентів) живе на телефоні 24 години (DEC-19). */
export const SNAPSHOT_TTL_MS = 24 * 60 * 60 * 1000;
/** Повтор після збою: від 2 с, експонентою до 5 хв, з «тремтінням». */
export const RETRY_BASE_MS = 2_000;
export const RETRY_MAX_MS = 5 * 60_000;

export type QueuedOpState = 'queued' | 'conflict' | 'rejected';

/** Одна дія черги (запис IndexedDB). Час — справжній час браузера (мс), не годинник стенда. */
export interface QueuedOp {
  /** `${columnId}:${studentId}` — одна дія на клітинку. */
  key: string;
  /** Обліковий запис, чия це черга: чужу ніколи не надсилаємо й не показуємо. */
  owner: string;
  gradebookId: Uuid;
  columnId: Uuid;
  studentId: Uuid;
  opId: Uuid;
  /** Версія клітинки до першої зміни; null — клітинки ще не було. */
  baseVersion: number | null;
  /** Позначка на сервері до першої зміни (щоб повернення до неї прибрало дію зовсім). */
  baseMarkCode: string | null;
  /** Що записати: код позначки або null — «присутній» (позначку прибрати). */
  markCode: string | null;
  /** Дію вже надсилали без певної відповіді: сервер міг її застосувати. */
  sent: boolean;
  /** Скільки спроб закінчились збоєм поспіль (для паузи між повторами). */
  attempts: number;
  nextAttemptAt: number;
  createdAt: number;
  updatedAt: number;
  /** Створено чи чекало без звʼязку: такий пакет іде з `source: OFFLINE_SYNC`. */
  offline: boolean;
  state: QueuedOpState;
  /** Нове значення, поки надіслана дія ще без відповіді. */
  followUp: { markCode: string | null } | null;
  /** CONFLICT: що зараз на сервері (null — клітинки немає). */
  current?: GradebookEntryDto | null;
  /** REJECTED: чому сервер не прийняв. */
  problem?: GradebookOpProblem | null;
}

/** Дотик на телефоні: яка клітинка, що на сервері зараз (як бачить викладач) і що поставити. */
export interface RollCallChange {
  owner: string;
  gradebookId: Uuid;
  columnId: Uuid;
  studentId: Uuid;
  base: { version: number | null; markCode: string | null };
  markCode: string | null;
  /** Чи немає зараз звʼязку. */
  offline: boolean;
}

export interface Ctx {
  now: number;
  newId: () => Uuid;
}

export const opKey = (columnId: Uuid, studentId: Uuid): string => `${columnId}:${studentId}`;

/** Значення, яке викладач бачить на екрані для цієї дії (останнє, що він обрав). */
export function intendedMarkCode(op: QueuedOp): string | null {
  return op.followUp ? op.followUp.markCode : op.markCode;
}

function fresh(change: RollCallChange, ctx: Ctx): QueuedOp | null {
  if (change.markCode === change.base.markCode) return null;
  return {
    key: opKey(change.columnId, change.studentId),
    owner: change.owner,
    gradebookId: change.gradebookId,
    columnId: change.columnId,
    studentId: change.studentId,
    opId: ctx.newId(),
    baseVersion: change.base.version,
    baseMarkCode: change.base.markCode,
    markCode: change.markCode,
    sent: false,
    attempts: 0,
    nextAttemptAt: ctx.now,
    createdAt: ctx.now,
    updatedAt: ctx.now,
    offline: change.offline,
    state: 'queued',
    followUp: null,
  };
}

/**
 * Кладе дотик на наявну дію клітинки. Повертає нову дію або null, якщо надсилати нічого не треба (викладач
 * повернув те, що вже на сервері).
 * - дії немає, або вона в конфлікті чи відхилена — нова дія від того, що зараз бачить викладач;
 * - дія ще не надсилалась — те саме `opId` і перший `baseVersion`, нове значення;
 * - дію надіслано без відповіді — `opId` той самий, нове значення в `followUp`.
 */
export function coalesce(existing: QueuedOp | undefined, change: RollCallChange, ctx: Ctx): QueuedOp | null {
  if (!existing || existing.state !== 'queued' || existing.owner !== change.owner) return fresh(change, ctx);
  if (existing.sent) {
    const followUp = change.markCode === existing.markCode ? null : { markCode: change.markCode };
    return { ...existing, followUp, updatedAt: ctx.now, offline: existing.offline || change.offline };
  }
  if (change.markCode === existing.baseMarkCode) return null;
  return { ...existing, markCode: change.markCode, updatedAt: ctx.now, offline: existing.offline || change.offline };
}

/** Що стало з дією після результату пакета. `entry` — клітинка на сервері, щоб оновити екран і кеш. */
export interface Settled {
  next: QueuedOp | null;
  /** Відома клітинка після дії: undefined — не змінилась, null — її немає. */
  entry?: GradebookEntryDto | null;
}

/**
 * Застосовує результат однієї дії. `markCodeOf` перекладає `markId` клітинки в код (за довідником викладача).
 * - APPLIED / DUPLICATE: дію знято; якщо чекало нове значення — воно стає новою дією від версії з відповіді;
 * - CONFLICT: якщо на сервері вже те саме, що хотів викладач, — знято, інакше чекає рішення з обома значеннями;
 * - REJECTED: чекає, поки викладач прибере її (з причиною від сервера).
 */
export function settle(op: QueuedOp, result: GradebookEntryOpResult, ctx: Ctx, markCodeOf: (entry: GradebookEntryDto | null) => string | null): Settled {
  switch (result.status) {
    case 'APPLIED':
    case 'DUPLICATE': {
      const entry = result.entry ?? null;
      if (!op.followUp || op.followUp.markCode === op.markCode) return { next: null, entry };
      const next: QueuedOp = {
        ...op,
        opId: ctx.newId(),
        baseVersion: entry?.version ?? null,
        baseMarkCode: op.markCode,
        markCode: op.followUp.markCode,
        followUp: null,
        sent: false,
        attempts: 0,
        nextAttemptAt: ctx.now,
        updatedAt: ctx.now,
      };
      return { next, entry };
    }
    case 'CONFLICT': {
      const current = result.current ?? null;
      const wanted = intendedMarkCode(op);
      if (markCodeOf(current) === wanted) return { next: null, entry: current };
      return {
        next: { ...op, state: 'conflict', current, markCode: wanted, followUp: null, sent: false, problem: null, updatedAt: ctx.now },
        entry: current,
      };
    }
    case 'REJECTED':
      return {
        next: {
          ...op,
          state: 'rejected',
          markCode: intendedMarkCode(op),
          followUp: null,
          sent: false,
          problem: result.problem ?? { code: 'REJECTED', detail: 'Сервер не прийняв відмітку.' },
          updatedAt: ctx.now,
        },
      };
  }
}

/**
 * Пакет не дійшов або відповідь загубилась (мережа, тайм-аут, 5xx): дія чекає повтору з паузою. `maybeApplied`
 * — сервер міг уже застосувати дію (запит пішов), тож її `opId` тепер не можна міняти.
 */
export function retryLater(op: QueuedOp, ctx: Ctx, maybeApplied: boolean, random: () => number = Math.random): QueuedOp {
  const attempts = op.attempts + 1;
  return {
    ...op,
    sent: op.sent || maybeApplied,
    attempts,
    nextAttemptAt: ctx.now + backoffDelay(attempts - 1, RETRY_BASE_MS, RETRY_MAX_MS, random),
    offline: true,
    updatedAt: ctx.now,
  };
}

/** Увесь пакет відхилено (немає доступу до журналу, журналу немає, погані дані): кожна дія — з цією причиною. */
export function rejectAll(op: QueuedOp, problem: GradebookOpProblem, ctx: Ctx): QueuedOp {
  return { ...op, state: 'rejected', markCode: intendedMarkCode(op), followUp: null, sent: false, problem, updatedAt: ctx.now };
}

/** Дія застаріла: створена понад 7 днів тому (DEC-19). */
export function isExpired(op: QueuedOp, now: number): boolean {
  return now - op.createdAt > OP_TTL_MS;
}

/** Чи пора надсилати дію: чекає в черзі й пауза після збою минула. */
export function isDue(op: QueuedOp, now: number): boolean {
  return op.state === 'queued' && op.nextAttemptAt <= now;
}
