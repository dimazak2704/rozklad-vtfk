import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { demoGradebookId } from '@/mocks/handlers/gradebook';
import { setMockStandTime } from '@/mocks/handlers/meta';
import { ApiError } from './errors';
import { applyBatchResults, downloadGradebookCsv, entryKey, unresolvedResults, useGradebook, useGradebookBatch } from './gradebook';
import { qk } from './queryKeys';
import type { GradebookDto, GradebookEntryDto, GradebookEntryOp } from './types';

const entry = (columnId: string, studentId: string, grade: number, version = 0): GradebookEntryDto => ({
  id: `e-${columnId}-${studentId}`,
  columnId,
  studentId,
  grade,
  markId: null,
  comment: null,
  labelId: null,
  overrideReason: null,
  version,
  updatedAt: '2026-11-10T10:00:00Z',
  updatedBy: null,
});

describe('applyBatchResults', () => {
  const base = { entries: [entry('c1', 's1', 5), entry('c1', 's2', 7)], revision: 4 } as GradebookDto;
  const ops: GradebookEntryOp[] = [
    { opId: 'a', columnId: 'c1', studentId: 's1', grade: 8 },
    { opId: 'b', columnId: 'c1', studentId: 's2', clear: true },
    { opId: 'c', columnId: 'c2', studentId: 's1', grade: 3 },
    { opId: 'd', columnId: 'c2', studentId: 's2', grade: 99 },
  ];

  it('ставить застосовані, прибирає видалені, не чіпає конфлікти й відмови', () => {
    const next = applyBatchResults(
      base,
      {
        revision: 5,
        results: [
          { opId: 'a', status: 'APPLIED', entry: entry('c1', 's1', 8, 1) },
          { opId: 'b', status: 'APPLIED', entry: null },
          { opId: 'c', status: 'CONFLICT', current: entry('c2', 's1', 4) },
          { opId: 'd', status: 'REJECTED', problem: { code: 'GRADE_OUT_OF_SCALE', detail: '…' } },
        ],
      },
      ops,
    );
    expect(next.revision).toBe(5);
    expect(next.entries.map((e) => [entryKey(e.columnId, e.studentId), e.grade, e.version])).toEqual([['c1:s1', 8, 1]]);
    expect(base.entries).toHaveLength(2); // вхід не змінено
  });

  it('unresolvedResults — лише конфлікти й відмови', () => {
    const results = [
      { opId: 'a', status: 'APPLIED' as const },
      { opId: 'b', status: 'DUPLICATE' as const },
      { opId: 'c', status: 'CONFLICT' as const },
      { opId: 'd', status: 'REJECTED' as const },
    ];
    expect(unresolvedResults(results).map((r) => r.opId)).toEqual(['c', 'd']);
  });
});

describe('useGradebookBatch (з мок-API)', () => {
  beforeEach(() => setMockStandTime('2026-11-19T08:00:00Z'));

  function setup() {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    return { client, wrapper };
  }

  it('застосований запис одразу видно в кеші журналу; атомарна відмова — ApiError з результатами, кеш без змін', async () => {
    const id = demoGradebookId('СТП');
    const { client, wrapper } = setup();
    const { result } = renderHook(() => ({ query: useGradebook(id), batch: useGradebookBatch(id) }), { wrapper });
    await waitFor(() => expect(result.current.query.data).toBeDefined());
    const gradebook = result.current.query.data as GradebookDto;
    const column = gradebook.columns.find((c) => c.kind === 'LESSON' && c.date === '2026-11-10') as GradebookDto['columns'][number];
    const studentId = gradebook.students.find((s) => s.memberTo === null && !gradebook.entries.some((e) => e.columnId === column.id && e.studentId === s.student.id))
      ?.student.id as string;

    await act(() => result.current.batch.mutateAsync({ atomic: false, source: 'GRID', ops: [{ opId: 'hook-1', columnId: column.id, studentId, grade: 12 }] }));
    const cached = client.getQueryData<GradebookDto>(qk.gradebook.detail(id));
    expect(cached?.entries.find((e) => e.columnId === column.id && e.studentId === studentId)?.grade).toBe(12);
    expect(cached?.revision).toBe(gradebook.revision + 1);

    const before = client.getQueryData<GradebookDto>(qk.gradebook.detail(id));
    let error: unknown;
    await act(async () => {
      try {
        await result.current.batch.mutateAsync({ atomic: true, source: 'PASTE', ops: [{ opId: 'hook-2', columnId: column.id, studentId, grade: 40 }] });
      } catch (caught) {
        error = caught;
      }
    });
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).batchResults).toEqual([
      { opId: 'hook-2', status: 'REJECTED', problem: { code: 'GRADE_OUT_OF_SCALE', detail: 'Оцінка в цьому журналі — ціле число від 1 до 12.' } },
    ]);
    expect((error as ApiError).message).toBe('Нічого не збережено: частину клітинок записати не можна. Вони позначені в журналі.');
    expect(client.getQueryData<GradebookDto>(qk.gradebook.detail(id))?.entries).toEqual(before?.entries);
  });
});

describe('downloadGradebookCsv', () => {
  it('CSV з сервера зберігається файлом під назвою від сервера', async () => {
    const original = { create: URL.createObjectURL, revoke: URL.revokeObjectURL };
    const saved: Blob[] = [];
    URL.createObjectURL = (blob: Blob) => {
      saved.push(blob);
      return 'blob:csv';
    };
    URL.revokeObjectURL = () => undefined;
    const names: string[] = [];
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      names.push(this.download);
    });
    try {
      await downloadGradebookCsv(demoGradebookId('СТП'), 'запасна.csv');
      expect(names).toEqual(['4КІ1 СТП.csv']);
      expect(saved[0]?.type).toContain('text/csv');
    } finally {
      URL.createObjectURL = original.create;
      URL.revokeObjectURL = original.revoke;
      click.mockRestore();
    }
  });
});
