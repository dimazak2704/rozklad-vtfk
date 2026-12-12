/**
 * Знімки пари для роботи без звʼязку (DEC-19): список студентів і клітинки поточної пари лежать на телефоні
 * викладача 24 години, щоб відмітку можна було відкрити й без мережі. Старіший знімок не показуємо й прибираємо.
 */
import { SNAPSHOT_TTL_MS } from './coalesce';
import { offlineDb } from './db';

interface StoredSnapshot<T> {
  key: string;
  owner: string;
  savedAt: number;
  data: T;
}

export interface Snapshot<T> {
  data: T;
  /** Коли збережено (справжній час браузера, мс). */
  savedAt: number;
}

export async function saveSnapshot<T>(owner: string, key: string, data: T, now: number = Date.now()): Promise<void> {
  const record: StoredSnapshot<T> = { key, owner, savedAt: now, data };
  await offlineDb().put('snapshots', record);
}

/** Свіжий знімок цього облікового запису або null (немає, чужий чи старший за 24 год — тоді його прибрано). */
export async function loadSnapshot<T>(owner: string, key: string, now: number = Date.now()): Promise<Snapshot<T> | null> {
  const record = await offlineDb().get<StoredSnapshot<T>>('snapshots', key);
  if (!record) return null;
  if (record.owner !== owner || now - record.savedAt > SNAPSHOT_TTL_MS || record.savedAt > now + SNAPSHOT_TTL_MS) {
    await offlineDb().delete('snapshots', key);
    return null;
  }
  return { data: record.data, savedAt: record.savedAt };
}

/** Прибирає застарілі й чужі знімки. Повертає, скільки прибрано. */
export async function purgeSnapshots(owner: string, now: number = Date.now()): Promise<number> {
  const all = await offlineDb().getAll<StoredSnapshot<unknown>>('snapshots');
  const stale = all.filter((record) => record.owner !== owner || now - record.savedAt > SNAPSHOT_TTL_MS);
  for (const record of stale) await offlineDb().delete('snapshots', record.key);
  return stale.length;
}
