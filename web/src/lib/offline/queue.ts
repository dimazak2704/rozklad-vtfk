/**
 * Черга відміток присутності в IndexedDB (DEC-19): дотик стає дією одразу, навіть без звʼязку, і переживає
 * перезавантаження сторінки. Зміни йдуть по одній (замок), щоб дотик під час надсилання не загубив
 * значення; інші вкладки дізнаються про зміни через BroadcastChannel.
 */
import { coalesce, isExpired, opKey, type Ctx, type QueuedOp, type RollCallChange } from './coalesce';
import { offlineDb, type OfflineDb } from './db';

const CHANNEL = 'rozklad-offline';
const QUEUE_LOCK = 'rozklad-offline-queue';

type Listener = () => void;

const listeners = new Set<Listener>();
let channel: BroadcastChannel | null | undefined;

function broadcastChannel(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  channel?.addEventListener('message', () => notifyLocal());
  return channel;
}

function notifyLocal(): void {
  for (const listener of [...listeners]) listener();
}

/** Сповістити цю вкладку й інші, що черга змінилась. */
export function notifyQueueChanged(): void {
  notifyLocal();
  try {
    broadcastChannel()?.postMessage('queue');
  } catch {
    // вкладка закривається: інші вкладки й так перечитають чергу при наступній події
  }
}

/** Підписка на зміни черги (у цій вкладці й в інших). */
export function subscribeQueue(listener: Listener): () => void {
  broadcastChannel();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

let tail: Promise<unknown> = Promise.resolve();

/**
 * Одна зміна черги за раз: у вкладці — ланцюжок обіцянок, між вкладками — Web Locks, де вони є. Помилка однієї
 * зміни не зупиняє наступні.
 */
export function withQueueLock<T>(action: () => Promise<T>): Promise<T> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  const run = locks ? () => locks.request(QUEUE_LOCK, action) : action;
  const result = tail.then(run, run);
  tail = result.catch(() => undefined);
  return result;
}

function db(): OfflineDb {
  return offlineDb();
}

function realCtx(): Ctx {
  return { now: Date.now(), newId: () => crypto.randomUUID() };
}

/** Усі дії цього облікового запису (без застарілих). */
export async function listOps(owner: string): Promise<QueuedOp[]> {
  const now = Date.now();
  const all = await db().getAll<QueuedOp>('ops');
  return all.filter((op) => op.owner === owner && !isExpired(op, now)).sort((a, b) => a.createdAt - b.createdAt || a.key.localeCompare(b.key));
}

/** Дотик: кладе зміну на дію клітинки (або прибирає дію, якщо значення повернули до серверного). */
export function enqueue(change: RollCallChange, ctx: Ctx = realCtx()): Promise<QueuedOp | null> {
  return withQueueLock(async () => {
    const key = opKey(change.columnId, change.studentId);
    const existing = await db().get<QueuedOp>('ops', key);
    const next = coalesce(existing, change, ctx);
    if (next) await db().put('ops', next);
    else if (existing) await db().delete('ops', key);
    notifyQueueChanged();
    return next;
  });
}

/**
 * Змінює дію під замком, перечитавши її: між надсиланням і відповіддю викладач міг тапнути ще раз. `update`
 * отримує свіжу дію (або undefined) і повертає нову; null — прибрати.
 */
export function updateOp(key: string, update: (op: QueuedOp | undefined) => QueuedOp | null | undefined): Promise<void> {
  return withQueueLock(async () => {
    const existing = await db().get<QueuedOp>('ops', key);
    const next = update(existing);
    if (next === undefined) return;
    if (next === null) {
      if (existing) await db().delete('ops', key);
    } else {
      await db().put('ops', next);
    }
    notifyQueueChanged();
  });
}

/** Кілька змін однією чергою (результати пакета): кожна — як `updateOp`, сповіщення одне. */
export function updateOps(updates: ReadonlyArray<{ key: string; update: (op: QueuedOp | undefined) => QueuedOp | null | undefined }>): Promise<void> {
  if (updates.length === 0) return Promise.resolve();
  return withQueueLock(async () => {
    for (const { key, update } of updates) {
      const existing = await db().get<QueuedOp>('ops', key);
      const next = update(existing);
      if (next === undefined) continue;
      if (next === null) {
        if (existing) await db().delete('ops', key);
      } else {
        await db().put('ops', next);
      }
    }
    notifyQueueChanged();
  });
}

/** Прибрати дію (викладач прийняв значення з журналу чи прибрав відхилену). */
export function dropOp(key: string): Promise<void> {
  return updateOp(key, () => null);
}

/** Прибирає застарілі дії (понад 7 днів). Повертає, скільки прибрано. */
export function purgeExpired(now: number = Date.now()): Promise<number> {
  return withQueueLock(async () => {
    const all = await db().getAll<QueuedOp>('ops');
    const expired = all.filter((op) => isExpired(op, now));
    for (const op of expired) await db().delete('ops', op.key);
    if (expired.length > 0) notifyQueueChanged();
    return expired.length;
  });
}

