/**
 * Чиї офлайн-дані на пристрої (DEC-19). Черга й знімки належать одному обліковому запису: увійшов інший —
 * усе попереднє стирається; вийшли — стираються знімки з іменами студентів. Дії черги несуть лише id і коди
 * позначок, тож після завершення сесії (минув строк токена) вони чекають того самого викладача, а не губляться.
 * Явний вихід стирає все (`wipeOfflineData`).
 */
import { offlineDb } from './db';
import { notifyQueueChanged, withQueueLock } from './queue';

interface OwnerRecord {
  key: 'owner';
  owner: string;
}

/**
 * Привʼязує офлайн-дані до облікового запису. Якщо на пристрої лежать дані іншого — стирає їх.
 * Повертає true, якщо щось стерто.
 */
export function bindOfflineOwner(owner: string): Promise<boolean> {
  return withQueueLock(async () => {
    const db = offlineDb();
    const record = await db.get<OwnerRecord>('meta', 'owner');
    if (record?.owner === owner) return false;
    const wiped = record !== undefined;
    if (wiped) {
      await db.clear('ops');
      await db.clear('snapshots');
    }
    await db.put<OwnerRecord>('meta', { key: 'owner', owner });
    if (wiped) notifyQueueChanged();
    return wiped;
  });
}

/** Явний вихід: стерти чергу, знімки й власника. */
export function wipeOfflineData(): Promise<void> {
  return withQueueLock(async () => {
    const db = offlineDb();
    await db.clear('ops');
    await db.clear('snapshots');
    await db.clear('meta');
    notifyQueueChanged();
  });
}

/** Сесію завершено (вихід, відхилений токен): імена студентів з пристрою прибираємо, черга чекає. */
export async function wipeOfflineSnapshots(): Promise<void> {
  await offlineDb().clear('snapshots');
}

/** Те, що вміє `UserManager` з oidc-client-ts: подія «користувача забули». */
export interface SessionEvents {
  events: { addUserUnloaded: (callback: () => void) => () => void };
}

let watching: (() => void) | null = null;

/** Стежить за завершенням сесії один раз на вкладку (повторні виклики нічого не роблять). */
export function watchSessionEnd(manager: SessionEvents): void {
  if (watching) return;
  watching = manager.events.addUserUnloaded(() => {
    void wipeOfflineSnapshots().catch(() => undefined);
  });
}

/** Лише для тестів. */
export function stopWatchingSessionForTests(): void {
  watching?.();
  watching = null;
}
