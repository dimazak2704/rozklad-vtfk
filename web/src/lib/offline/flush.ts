/**
 * Надсилання черги відміток (PHASE-1-JOURNAL §7 «Offline queue»): пакети `atomic: false` по журналах, до 500 дій,
 * кожна з власним `opId`, тож повтор після загубленої відповіді дає DUPLICATE, а не другий запис в аудиті.
 * Одне надсилання за раз у вкладці й між вкладками (Web Locks); без звʼязку не надсилаємо зовсім.
 * Service Worker черги не бачить: токен входу лишається лише в сторінці (public-api-cache.ts).
 */
import { GRADEBOOK_BATCH_MAX_OPS } from '@/api/gradebook';
import { isApiError } from '@/api/errors';
import type {
  GradebookEntryBatchRequest,
  GradebookEntryBatchResponse,
  GradebookEntryDto,
  GradebookEntryOp,
  GradebookEntrySource,
  GradebookOpProblem,
  Uuid,
} from '@/api/types';
import { isDue, rejectAll, retryLater, settle, type Ctx, type QueuedOp } from './coalesce';
import { listOps, updateOps } from './queue';

const FLUSH_LOCK = 'rozklad-offline-flush';

export interface FlushDeps {
  owner: string;
  post: (gradebookId: Uuid, body: GradebookEntryBatchRequest) => Promise<GradebookEntryBatchResponse>;
  /** Код позначки клітинки за довідником викладача (null — без позначки). */
  markCodeOf: (entry: GradebookEntryDto | null) => string | null;
  /** Відповідь пакета прийшла: оновити кеш екрана й журналу. */
  onResults?: (gradebookId: Uuid, response: GradebookEntryBatchResponse, ops: readonly GradebookEntryOp[]) => void;
  isOnline?: () => boolean;
  /** Надіслати й ті дії, що ще чекають паузи після збою: звʼязок щойно повернувся або викладач натиснув «Надіслати». */
  force?: boolean;
  now?: () => number;
  newId?: () => Uuid;
  random?: () => number;
}

export interface FlushReport {
  /** Чому нічого не надсилали: без звʼязку, надсилає інша вкладка. */
  skipped?: 'offline' | 'busy';
  sent: number;
  applied: number;
  conflicts: number;
  rejected: number;
  /** Дій, що чекають повтору після збою. */
  failed: number;
}

const emptyReport = (skipped?: FlushReport['skipped']): FlushReport => ({ ...(skipped ? { skipped } : {}), sent: 0, applied: 0, conflicts: 0, rejected: 0, failed: 0 });

function sourceOf(op: QueuedOp): GradebookEntrySource {
  return op.offline || op.sent ? 'OFFLINE_SYNC' : 'PHONE';
}

function toEntryOp(op: QueuedOp): GradebookEntryOp {
  return { opId: op.opId, columnId: op.columnId, studentId: op.studentId, baseVersion: op.baseVersion, markCode: op.markCode };
}

/** Відповідь, після якої пакет варто повторити: сервер міг не отримати чи не обробити запит. */
function isTransient(error: unknown): boolean {
  if (!isApiError(error)) return true;
  if (error.kind !== 'http') return true;
  return error.status >= 500 || error.status === 401 || error.status === 408 || error.status === 429;
}

/** Чи міг сервер уже застосувати пакет, якщо відповіді немає: 401 і 429 означають, що запит не обробляли. */
function maybeApplied(error: unknown): boolean {
  return !(isApiError(error) && error.kind === 'http' && (error.status === 401 || error.status === 429));
}

function problemOf(error: unknown): GradebookOpProblem {
  if (isApiError(error)) return { code: error.code ?? `HTTP_${error.status}`, detail: error.message };
  return { code: 'UNKNOWN', detail: 'Сервер не прийняв відмітки.' };
}

interface Batch {
  gradebookId: Uuid;
  source: GradebookEntrySource;
  ops: QueuedOp[];
}

function batchesOf(ops: readonly QueuedOp[]): Batch[] {
  const groups = new Map<string, Batch>();
  for (const op of ops) {
    const source = sourceOf(op);
    const id = `${op.gradebookId}|${source}`;
    const group = groups.get(id) ?? { gradebookId: op.gradebookId, source, ops: [] };
    group.ops.push(op);
    groups.set(id, group);
  }
  const batches: Batch[] = [];
  for (const group of groups.values()) {
    for (let i = 0; i < group.ops.length; i += GRADEBOOK_BATCH_MAX_OPS) {
      batches.push({ ...group, ops: group.ops.slice(i, i + GRADEBOOK_BATCH_MAX_OPS) });
    }
  }
  return batches;
}

async function sendBatch(batch: Batch, deps: FlushDeps, ctx: () => Ctx, report: FlushReport): Promise<'ok' | 'stop'> {
  // перед запитом позначаємо дії надісланими (перечитавши їх): якщо вкладку закриють посеред запиту чи
  // відповідь загубиться, нове значення ляже в followUp, а не змінить opId, який сервер міг уже прийняти
  const sending: QueuedOp[] = [];
  const wasSent = new Map<string, boolean>();
  await updateOps(
    batch.ops.map((planned) => ({
      key: planned.key,
      update: (op) => {
        if (!op || op.opId !== planned.opId || op.state !== 'queued' || op.owner !== deps.owner) return undefined;
        const marked = { ...op, sent: true };
        wasSent.set(op.key, op.sent);
        sending.push(marked);
        return marked;
      },
    })),
  );
  if (sending.length === 0) return 'ok';
  const ops = sending.map(toEntryOp);
  const source: GradebookEntrySource = sending.some((op) => op.offline || op.attempts > 0) ? 'OFFLINE_SYNC' : batch.source;
  report.sent += ops.length;

  let response: GradebookEntryBatchResponse;
  try {
    response = await deps.post(batch.gradebookId, { atomic: false, source, ops });
  } catch (error) {
    const transient = isTransient(error);
    const applied = maybeApplied(error);
    const problem = transient ? null : problemOf(error);
    await updateOps(
      sending.map((sent) => ({
        key: sent.key,
        update: (op) => {
          if (!op || op.opId !== sent.opId) return undefined;
          if (problem) return rejectAll(op, problem, ctx());
          // 401 і 429: сервер запиту не обробляв, тож дія лишається такою «надісланою», як була до запиту
          return retryLater(applied ? op : { ...op, sent: wasSent.get(op.key) ?? false }, ctx(), applied, deps.random);
        },
      })),
    );
    if (problem) {
      report.rejected += sending.length;
      return 'ok';
    }
    report.failed += sending.length;
    return 'stop';
  }

  const results = new Map(response.results.map((result) => [result.opId, result]));
  await updateOps(
    sending.map((sent) => ({
      key: sent.key,
      update: (op) => {
        if (!op || op.opId !== sent.opId) return undefined;
        const result = results.get(sent.opId);
        // сервер не відповів про цю дію: як загублена відповідь — повторимо з тим самим opId
        if (!result) {
          report.failed += 1;
          return retryLater(op, ctx(), true, deps.random);
        }
        if (result.status === 'APPLIED' || result.status === 'DUPLICATE') report.applied += 1;
        else if (result.status === 'CONFLICT') report.conflicts += 1;
        else report.rejected += 1;
        return settle(op, result, ctx(), deps.markCodeOf).next;
      },
    })),
  );
  deps.onResults?.(batch.gradebookId, response, ops);
  return 'ok';
}

/** Скільки разів за прохід перечитуємо чергу: дія, що дочекалась відповіді, могла лишити нове значення. */
const MAX_ROUNDS = 5;

async function flushNow(deps: FlushDeps): Promise<FlushReport> {
  const now = deps.now ?? Date.now;
  const ctx = (): Ctx => ({ now: now(), newId: deps.newId ?? (() => crypto.randomUUID()) });
  const report = emptyReport();
  // кожна дія (opId) — щонайбільше раз за прохід: повтор після збою чекає паузи, а не крутиться тут
  const attempted = new Set<Uuid>();
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    const due = (await listOps(deps.owner)).filter(
      (op) => !attempted.has(op.opId) && (deps.force ? op.state === 'queued' : isDue(op, now())),
    );
    if (due.length === 0) break;
    for (const op of due) attempted.add(op.opId);
    for (const batch of batchesOf(due)) {
      if (!(deps.isOnline?.() ?? true)) {
        report.skipped = 'offline';
        return report;
      }
      if ((await sendBatch(batch, deps, ctx, report)) === 'stop') return report;
    }
  }
  return report;
}

let running: Promise<FlushReport> | null = null;
/** Запит на ще один прохід, поки триває поточний (з найновішими залежностями: `force` не губиться). */
let again: FlushDeps | null = null;

/**
 * Надсилає все, що чекає. Поки триває попереднє надсилання, новий виклик не починає другого: дочекається
 * його й пройде чергу ще раз (дотики під час запиту не чекатимуть наступного такту).
 */
export function flushQueue(deps: FlushDeps): Promise<FlushReport> {
  if (!(deps.isOnline?.() ?? true)) return Promise.resolve(emptyReport('offline'));
  if (running) {
    again = again ? { ...deps, force: Boolean(deps.force || again.force) } : deps;
    return running;
  }
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  const once = (current: FlushDeps): Promise<FlushReport> =>
    locks
      ? locks.request(FLUSH_LOCK, { ifAvailable: true }, (lock) => (lock ? flushNow(current) : emptyReport('busy')))
      : flushNow(current);
  running = (async () => {
    try {
      let report = await once(deps);
      while (again) {
        const current: FlushDeps = again;
        again = null;
        if (!(current.isOnline?.() ?? true)) break;
        const next = await once(current);
        report = {
          ...next,
          sent: report.sent + next.sent,
          applied: report.applied + next.applied,
          conflicts: report.conflicts + next.conflicts,
          rejected: report.rejected + next.rejected,
          failed: next.failed,
        };
      }
      return report;
    } finally {
      running = null;
      again = null;
    }
  })();
  return running;
}

/** Чи триває надсилання в цій вкладці. */
export function isFlushing(): boolean {
  return running !== null;
}
