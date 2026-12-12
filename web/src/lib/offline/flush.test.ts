import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/errors';
import type { RollCallChange } from './coalesce';
import { setOfflineDbForTests } from './db';
import { flushQueue, type FlushDeps } from './flush';
import { enqueue, listOps, updateOp } from './queue';
import { fakeJournalServer, freshOfflineDb, markCodeOf, type FakeJournalServer } from './test-support';

const OWNER = 'teacher-a';

const change = (studentId: string, markCode: string | null, extra: Partial<RollCallChange> = {}): RollCallChange => ({
  owner: OWNER,
  gradebookId: 'gb-1',
  columnId: 'col-1',
  studentId,
  base: { version: null, markCode: null },
  markCode,
  offline: false,
  ...extra,
});

let server: FakeJournalServer;
let online: boolean;
let clock: number;

/** Дотик у годиннику тесту (а не справжньому): інакше дія могла б бути «з майбутнього» й не надсилатися. */
const add = (c: RollCallChange) => enqueue(c, { now: clock, newId: () => crypto.randomUUID() });

function deps(extra: Partial<FlushDeps> = {}): FlushDeps {
  return { owner: OWNER, post: server.post, markCodeOf, isOnline: () => online, now: () => clock, random: () => 0.5, ...extra };
}

const http = (status: number, code?: string) => new ApiError({ status, kind: 'http', code, detail: `HTTP ${status}` });

beforeEach(() => {
  freshOfflineDb();
  server = fakeJournalServer();
  online = true;
  clock = Date.now();
});
afterEach(() => setOfflineDbForTests(null));

describe('flushQueue: офлайн → онлайн', () => {
  it('без звʼязку нічого не надсилає; звʼязок повернувся — один пакет atomic=false OFFLINE_SYNC, аудит без повторів', async () => {
    online = false;
    for (const id of ['st-1', 'st-2', 'st-3']) await add(change(id, 'н', { offline: true }));
    expect(await flushQueue(deps())).toMatchObject({ skipped: 'offline', sent: 0 });
    expect(server.requests).toHaveLength(0);

    online = true;
    const onResults = vi.fn();
    const report = await flushQueue(deps({ onResults }));
    expect(report).toMatchObject({ sent: 3, applied: 3, conflicts: 0, rejected: 0, failed: 0 });
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]).toMatchObject({ atomic: false, source: 'OFFLINE_SYNC' });
    expect(server.audit.map((row) => row.studentId)).toEqual(['st-1', 'st-2', 'st-3']);
    expect(await listOps(OWNER)).toEqual([]);
    expect(onResults).toHaveBeenCalledWith('gb-1', expect.objectContaining({ results: expect.any(Array) }), expect.any(Array));

    // ще один прохід нічого не надсилає
    await flushQueue(deps());
    expect(server.requests).toHaveLength(1);
  });

  it('звичайний дотик зі звʼязком іде як PHONE', async () => {
    await add(change('st-1', 'н'));
    await flushQueue(deps());
    expect(server.requests[0]?.source).toBe('PHONE');
  });

  it('загублена відповідь: повтор з тим самим opId дає DUPLICATE, а не другий рядок аудиту', async () => {
    await add(change('st-1', 'н'));
    server.failNext('lose-response');
    expect(await flushQueue(deps())).toMatchObject({ failed: 1, applied: 0 });
    const [waiting] = await listOps(OWNER);
    expect(waiting).toMatchObject({ sent: true, attempts: 1, state: 'queued' });
    expect(waiting!.nextAttemptAt).toBeGreaterThan(clock);

    // пауза ще не минула — нічого; минула — той самий opId
    await flushQueue(deps());
    expect(server.requests).toHaveLength(1);
    clock = waiting!.nextAttemptAt;
    expect(await flushQueue(deps())).toMatchObject({ applied: 1 });
    expect(server.requests.map((r) => r.ops[0]?.opId)).toEqual([waiting!.opId, waiting!.opId]);
    expect(server.requests[1]?.source).toBe('OFFLINE_SYNC');
    expect(server.audit).toHaveLength(1);
    expect(await listOps(OWNER)).toEqual([]);
  });

  it('force надсилає й ті дії, що чекають паузи (звʼязок повернувся)', async () => {
    await add(change('st-1', 'н'));
    server.failNext(http(503));
    await flushQueue(deps());
    expect(await flushQueue(deps({ force: true }))).toMatchObject({ applied: 1 });
    expect(server.audit).toHaveLength(1);
  });

  it('дотик, поки пакет у дорозі: нове значення йде окремою дією з версією з відповіді', async () => {
    await add(change('st-1', 'н'));
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const post: FlushDeps['post'] = async (id, body) => {
      await gate;
      return server.post(id, body);
    };
    const first = flushQueue(deps({ post }));
    await vi.waitFor(async () => expect((await listOps(OWNER))[0]?.sent).toBe(true));
    await add(change('st-1', 'в'));
    expect((await listOps(OWNER))[0]).toMatchObject({ markCode: 'н', followUp: { markCode: 'в' } });

    release();
    await first;
    // другий прохід уже з новою дією від версії 0
    await vi.waitFor(() => expect(server.audit.map((row) => row.markCode)).toEqual(['н', 'в']));
    expect(server.requests[1]?.ops[0]).toMatchObject({ baseVersion: 0, markCode: 'в' });
    expect(await listOps(OWNER)).toEqual([]);
    expect(markCodeOf(server.entries.get('col-1:st-1') ?? null)).toBe('в');
  });

  it('CONFLICT: клітинку змінив інший — дія чекає рішення з обома значеннями; те саме значення — знімається', async () => {
    server.setEntry('col-1', 'st-1', 'в');
    server.setEntry('col-1', 'st-2', 'н');
    await add(change('st-1', 'н'));
    await add(change('st-2', 'н'));
    expect(await flushQueue(deps())).toMatchObject({ conflicts: 2 });
    const ops = await listOps(OWNER);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ studentId: 'st-1', state: 'conflict', markCode: 'н', current: expect.objectContaining({ markId: 'mark-v' }) });
    // у конфлікті дія сама більше не надсилається
    await flushQueue(deps({ force: true }));
    expect(server.requests).toHaveLength(1);
  });

  it('REJECTED однієї дії не зупиняє решту', async () => {
    await add(change('st-1', 'зн'));
    await add(change('st-2', 'н'));
    expect(await flushQueue(deps())).toMatchObject({ applied: 1, rejected: 1 });
    expect(await listOps(OWNER)).toEqual([expect.objectContaining({ studentId: 'st-1', state: 'rejected', problem: expect.objectContaining({ code: 'MARK_UNKNOWN' }) })]);
  });

  it('пакет відхилено цілком (403): кожна дія відхилена з причиною сервера', async () => {
    await add(change('st-1', 'н'));
    await add(change('st-2', 'н'));
    server.failNext(http(403, 'JOURNAL_NOT_OWNER'));
    expect(await flushQueue(deps())).toMatchObject({ rejected: 2 });
    const ops = await listOps(OWNER);
    expect(ops.every((op) => op.state === 'rejected' && op.problem?.code === 'JOURNAL_NOT_OWNER')).toBe(true);
  });

  it('401 і 429: сервер запиту не обробляв — дія не вважається надісланою (opId ще можна міняти)', async () => {
    await add(change('st-1', 'н'));
    server.failNext(http(401));
    expect(await flushQueue(deps())).toMatchObject({ failed: 1 });
    expect((await listOps(OWNER))[0]).toMatchObject({ sent: false, attempts: 1 });
    await add(change('st-1', 'в'));
    expect((await listOps(OWNER))[0]).toMatchObject({ markCode: 'в', followUp: null });
  });

  it('5xx зупиняє прохід: наступні пакети не надсилаються, поки сервер лежить', async () => {
    await add(change('st-1', 'н'));
    await add(change('st-2', 'н', { gradebookId: 'gb-2', columnId: 'col-2' }));
    server.failNext(http(502));
    expect(await flushQueue(deps())).toMatchObject({ failed: 1, sent: 1 });
    expect(server.requests).toHaveLength(1);
  });

  it('дія без результату у відповіді чекає повтору з тим самим opId', async () => {
    await add(change('st-1', 'н'));
    const post: FlushDeps['post'] = async (id, body) => ({ ...(await server.post(id, body)), results: [] });
    expect(await flushQueue(deps({ post }))).toMatchObject({ failed: 1 });
    expect((await listOps(OWNER))[0]).toMatchObject({ sent: true, attempts: 1 });
  });

  it('понад 500 дій одного журналу — кілька пакетів', async () => {
    for (let i = 0; i < 501; i += 1) await updateOp(`col-1:s${i}`, () => ({
      key: `col-1:s${i}`, owner: OWNER, gradebookId: 'gb-1', columnId: 'col-1', studentId: `s${i}`, opId: `op-${i}`,
      baseVersion: null, baseMarkCode: null, markCode: 'н', sent: false, attempts: 0, nextAttemptAt: clock, createdAt: clock,
      updatedAt: clock, offline: false, state: 'queued', followUp: null,
    }));
    expect(await flushQueue(deps())).toMatchObject({ applied: 501 });
    expect(server.requests.map((r) => r.ops.length)).toEqual([500, 1]);
  });

  it('чужі дії ніколи не надсилаються', async () => {
    await add(change('st-1', 'н', { owner: 'teacher-b' }));
    await flushQueue(deps());
    expect(server.requests).toHaveLength(0);
  });
});
