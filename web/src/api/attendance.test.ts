import { QueryClient } from '@tanstack/react-query';
import { HttpResponse, http } from 'msw';
import { beforeEach, describe, expect, it } from 'vitest';
import { freshOfflineDb } from '@/lib/offline/test-support';
import { loadSnapshot } from '@/lib/offline';
import { setMockStandTime } from '@/mocks/handlers/meta';
import { apiPath } from '@/mocks/kit';
import { server } from '@/mocks/server';
import { applyRollCallResults } from '@/components/attendance/useRollCall';
import { ApiError } from './errors';
import { qk } from './queryKeys';
import type { GradebookDto, GradebookEntryBatchResponse, GradebookEntryOp } from './types';
import {
  applyResultsToNow,
  attendanceKeys,
  canUseSnapshot,
  entryMarkCode,
  fetchJournalNow,
  type JournalNowView,
  nowSnapshotKey,
} from './attendance';

const OWNER = 'teacher-account';

beforeEach(() => {
  freshOfflineDb();
  setMockStandTime('2026-11-30T08:02:00Z');
});

describe('знімок пари (DEC-19)', () => {
  it('відповідь з парою зберігається на 24 год; без мережі сторінка отримує знімок', async () => {
    const fresh = await fetchJournalNow(OWNER, null);
    expect(fresh.source).toBe('network');
    const stored = await loadSnapshot<{ now: unknown }>(OWNER, nowSnapshotKey(null));
    expect(stored?.data.now).toEqual(fresh.now);

    server.use(http.get(apiPath('/me/journal/now'), () => HttpResponse.error()));
    const offline = await fetchJournalNow(OWNER, null);
    expect(offline).toMatchObject({ source: 'snapshot', receivedAt: fresh.receivedAt });
    expect(offline.now.pair?.students).toHaveLength(fresh.now.pair!.students.length);
  });

  it('знімок іншого облікового запису не віддається; без знімка помилка мережі лишається помилкою', async () => {
    await fetchJournalNow(OWNER, null);
    server.use(http.get(apiPath('/me/journal/now'), () => HttpResponse.error()));
    await expect(fetchJournalNow('someone-else', null)).rejects.toBeInstanceOf(ApiError);
  });

  it('4xx не підміняється знімком: чужа пара — 404, а не старий список', async () => {
    await fetchJournalNow(OWNER, null);
    server.use(http.get(apiPath('/me/journal/now'), () => HttpResponse.json({ status: 403, title: 'Forbidden' }, { status: 403 })));
    await expect(fetchJournalNow(OWNER, null)).rejects.toMatchObject({ status: 403 });
  });

  it('знімок береться лише після мережевої помилки, тайм-ауту чи 5xx', () => {
    expect(canUseSnapshot(new ApiError({ kind: 'network', status: 0 }))).toBe(true);
    expect(canUseSnapshot(new ApiError({ kind: 'http', status: 503 }))).toBe(true);
    expect(canUseSnapshot(new ApiError({ kind: 'http', status: 404 }))).toBe(false);
    expect(canUseSnapshot(new Error('інше'))).toBe(false);
  });
});

describe('відповідь пакета в кеші', () => {
  async function setup() {
    const view = await fetchJournalNow(OWNER, null);
    const student = view.now.pair!.students[0]!;
    const late = view.now.pair!.marks.find((mark) => mark.code === 'в')!;
    const op: GradebookEntryOp = { opId: 'op-1', columnId: student.columnId, studentId: student.student.id, baseVersion: null, markCode: 'в' };
    const entry = {
      id: 'entry-1',
      columnId: student.columnId,
      studentId: student.student.id,
      grade: null,
      markId: late.id,
      comment: null,
      labelId: null,
      overrideReason: null,
      version: 0,
      updatedAt: '2026-11-30T08:03:00Z',
      updatedBy: 'Кренцін М. Д.',
    };
    return { view, student, op, entry };
  }

  it('APPLIED ставить клітинку з кодом позначки і піднімає ревізію журналу', async () => {
    const { view, student, op, entry } = await setup();
    const revision = view.now.pair!.lessons[0]!.revision + 5;
    const response: GradebookEntryBatchResponse = { revision, results: [{ opId: 'op-1', status: 'APPLIED', entry }] };
    const next = applyResultsToNow(view, student.gradebookId, response, [op]);
    expect(next.now.pair!.students[0]!.entry).toEqual(entry);
    expect(entryMarkCode(next.now.pair!.students[0]!.entry, next.now.pair!.marks)).toBe('в');
    expect(next.now.pair!.lessons[0]!.revision).toBe(revision);
    expect(next.now.pair!.students[1]).toBe(view.now.pair!.students[1]);
  });

  it('CONFLICT показує те, що на сервері; REJECTED і чужий журнал нічого не міняють', async () => {
    const { view, student, op, entry } = await setup();
    const conflict = applyResultsToNow(
      view,
      student.gradebookId,
      { revision: 0, results: [{ opId: 'op-1', status: 'CONFLICT', current: entry }] } as unknown as GradebookEntryBatchResponse,
      [op],
    );
    expect(conflict.now.pair!.students[0]!.entry?.markId).toBe(entry.markId);
    const rejected = applyResultsToNow(
      view,
      student.gradebookId,
      { revision: 0, results: [{ opId: 'op-1', status: 'REJECTED', problem: { code: 'X', detail: 'Ні' } }] } as unknown as GradebookEntryBatchResponse,
      [op],
    );
    expect(rejected.now.pair!.students[0]!.entry).toBe(view.now.pair!.students[0]!.entry);
    const other = applyResultsToNow(view, 'other-gradebook', { revision: 99, results: [] }, []);
    expect(other).toBe(view);
  });

  it('applyRollCallResults оновлює пару, її знімок і журнал, якщо його вже відкривали', async () => {
    const { view, student, op, entry } = await setup();
    const queryClient = new QueryClient();
    queryClient.setQueryData<JournalNowView>(attendanceKeys.now(null), view);
    const gradebook = { id: student.gradebookId, revision: 1, entries: [], columns: [] } as unknown as GradebookDto;
    queryClient.setQueryData(qk.gradebook.detail(student.gradebookId), gradebook);
    const response = { revision: 50, results: [{ opId: 'op-1', status: 'APPLIED', entry }] } as unknown as GradebookEntryBatchResponse;

    applyRollCallResults(queryClient, OWNER, student.gradebookId, response, [op]);

    expect(queryClient.getQueryData<JournalNowView>(attendanceKeys.now(null))?.now.pair!.students[0]!.entry?.markId).toBe(entry.markId);
    expect(queryClient.getQueryData<GradebookDto>(qk.gradebook.detail(student.gradebookId))).not.toBe(gradebook);
    await expect
      .poll(async () => (await loadSnapshot<{ now: JournalNowView['now'] }>(OWNER, nowSnapshotKey(null)))?.data.now.pair?.students[0]?.entry?.markId)
      .toBe(entry.markId);
  });
});
