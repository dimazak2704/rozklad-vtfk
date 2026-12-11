import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OP_TTL_MS, SNAPSHOT_TTL_MS, type RollCallChange } from './coalesce';
import { createIndexedDb, setOfflineDbForTests } from './db';
import { dropOp, enqueue, listOps, purgeExpired, subscribeQueue } from './queue';
import { bindOfflineOwner, stopWatchingSessionForTests, watchSessionEnd, wipeOfflineData } from './session';
import { loadSnapshot, purgeSnapshots, saveSnapshot } from './snapshot';
import { freshOfflineDb } from './test-support';

const change = (studentId: string, markCode: string | null, extra: Partial<RollCallChange> = {}): RollCallChange => ({
  owner: 'teacher-a',
  gradebookId: 'gb-1',
  columnId: 'col-1',
  studentId,
  base: { version: null, markCode: null },
  markCode,
  offline: true,
  ...extra,
});

let ids = 0;
const ctx = (now: number) => ({ now, newId: () => `op-${(ids += 1)}` });

beforeEach(() => {
  freshOfflineDb();
});
afterEach(() => {
  setOfflineDbForTests(null);
  stopWatchingSessionForTests();
});

describe('черга в IndexedDB', () => {
  it('дотик без звʼязку переживає перезавантаження сторінки (нове зʼєднання до тієї самої бази)', async () => {
    const { factory } = freshOfflineDb();
    await enqueue(change('st-1', 'н'));
    await enqueue(change('st-2', 'в'));

    setOfflineDbForTests(createIndexedDb(factory));
    const ops = await listOps('teacher-a');
    expect(ops.map((op) => [op.studentId, op.markCode, op.state, op.offline])).toEqual([
      ['st-1', 'н', 'queued', true],
      ['st-2', 'в', 'queued', true],
    ]);
  });

  it('кілька дотиків поспіль по тій самій клітинці — одна дія з останнім значенням', async () => {
    await Promise.all([enqueue(change('st-1', 'н')), enqueue(change('st-1', 'в')), enqueue(change('st-1', 'н'))]);
    const ops = await listOps('teacher-a');
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ markCode: 'н', baseVersion: null });
  });

  it('повернення до значення сервера прибирає дію з бази', async () => {
    await enqueue(change('st-1', 'н'));
    await enqueue(change('st-1', null));
    expect(await listOps('teacher-a')).toEqual([]);
  });

  it('чужі й застарілі (понад 7 днів) дії не показуються; purgeExpired їх прибирає', async () => {
    await enqueue(change('st-1', 'н'), ctx(0));
    await enqueue(change('st-2', 'н'), ctx(Date.now()));
    await enqueue(change('st-3', 'н', { owner: 'teacher-b' }), ctx(Date.now()));
    expect((await listOps('teacher-a')).map((op) => op.studentId)).toEqual(['st-2']);
    expect(await purgeExpired(OP_TTL_MS + 1)).toBe(1);
    expect((await listOps('teacher-b')).map((op) => op.studentId)).toEqual(['st-3']);
  });

  it('підписники дізнаються про кожну зміну, dropOp прибирає дію', async () => {
    const listener = vi.fn();
    const stop = subscribeQueue(listener);
    await enqueue(change('st-1', 'н'));
    await dropOp('col-1:st-1');
    stop();
    await enqueue(change('st-2', 'н'));
    expect(listener).toHaveBeenCalledTimes(2);
    expect((await listOps('teacher-a')).map((op) => op.studentId)).toEqual(['st-2']);
  });
});

describe('знімок пари (DEC-19: 24 години)', () => {
  it('свіжий знімок свого облікового запису читається', async () => {
    await saveSnapshot('teacher-a', 'now:current', { students: ['Бондаренко А. О.'] }, 1_000);
    expect(await loadSnapshot('teacher-a', 'now:current', 1_000 + SNAPSHOT_TTL_MS)).toEqual({ data: { students: ['Бондаренко А. О.'] }, savedAt: 1_000 });
  });

  it('старший за 24 години або чужий знімок не показується і стирається', async () => {
    await saveSnapshot('teacher-a', 'now:current', { n: 1 }, 1_000);
    expect(await loadSnapshot('teacher-a', 'now:current', 1_001 + SNAPSHOT_TTL_MS)).toBeNull();
    await saveSnapshot('teacher-a', 'now:current', { n: 2 }, 1_000);
    expect(await loadSnapshot('teacher-b', 'now:current', 1_000)).toBeNull();
    // чужий знімок прибрано, тож і власник його вже не побачить
    expect(await loadSnapshot('teacher-a', 'now:current', 1_000)).toBeNull();
  });

  it('знімок «з майбутнього» (годинник телефона переводили) не довіряємо', async () => {
    await saveSnapshot('teacher-a', 'now:current', { n: 1 }, 10 * SNAPSHOT_TTL_MS);
    expect(await loadSnapshot('teacher-a', 'now:current', 1_000)).toBeNull();
  });

  it('purgeSnapshots прибирає застарілі й чужі', async () => {
    await saveSnapshot('teacher-a', 'a', 1, 0);
    await saveSnapshot('teacher-a', 'b', 2, SNAPSHOT_TTL_MS);
    await saveSnapshot('teacher-b', 'c', 3, SNAPSHOT_TTL_MS);
    expect(await purgeSnapshots('teacher-a', SNAPSHOT_TTL_MS + 1)).toBe(2);
    expect(await loadSnapshot('teacher-a', 'b', SNAPSHOT_TTL_MS + 1)).not.toBeNull();
  });
});

describe('чиї дані на пристрої', () => {
  it('той самий викладач — нічого не стирається', async () => {
    expect(await bindOfflineOwner('teacher-a')).toBe(false);
    await enqueue(change('st-1', 'н'));
    expect(await bindOfflineOwner('teacher-a')).toBe(false);
    expect(await listOps('teacher-a')).toHaveLength(1);
  });

  it('увійшов інший обліковий запис — черга й знімки попереднього стерті', async () => {
    await bindOfflineOwner('teacher-a');
    await enqueue(change('st-1', 'н'));
    await saveSnapshot('teacher-a', 'now:current', { n: 1 });
    expect(await bindOfflineOwner('teacher-b')).toBe(true);
    expect(await listOps('teacher-a')).toEqual([]);
    expect(await bindOfflineOwner('teacher-a')).toBe(true);
    expect(await loadSnapshot('teacher-a', 'now:current')).toBeNull();
  });

  it('вихід (сесію забуто) стирає імена студентів, а черга з id чекає того самого викладача', async () => {
    let unloaded: (() => void) | null = null;
    watchSessionEnd({ events: { addUserUnloaded: (callback) => ((unloaded = callback), () => (unloaded = null)) } });
    await bindOfflineOwner('teacher-a');
    await enqueue(change('st-1', 'н'));
    await saveSnapshot('teacher-a', 'now:current', { n: 1 });

    (unloaded as (() => void) | null)?.();
    await vi.waitFor(async () => expect(await loadSnapshot('teacher-a', 'now:current')).toBeNull());
    expect(await listOps('teacher-a')).toHaveLength(1);
  });

  it('wipeOfflineData стирає все', async () => {
    await bindOfflineOwner('teacher-a');
    await enqueue(change('st-1', 'н'));
    await saveSnapshot('teacher-a', 'now:current', { n: 1 });
    await wipeOfflineData();
    expect(await listOps('teacher-a')).toEqual([]);
    expect(await loadSnapshot('teacher-a', 'now:current')).toBeNull();
    // власника теж немає: наступний вхід нічого не стирає
    expect(await bindOfflineOwner('teacher-b')).toBe(false);
  });
});
