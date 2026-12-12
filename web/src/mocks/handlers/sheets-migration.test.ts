import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { ApiError } from '@/api/errors';
import type { SheetsApplyResultDto, SheetsImportDto, SheetsPreviewDto, SheetsUndoResultDto } from '@/api/sheets-migration';
import type { GradebookDto, GradebookEntryBatchResponse } from '@/api/types';
import { teacherNamed } from '../fixtures';
import { demoGradebookId, setMockGradebookViewer } from './gradebook';
import { setMockStandTime } from './meta';

async function failure(request: Promise<unknown>): Promise<ApiError> {
  try {
    await request;
  } catch (error) {
    if (error instanceof ApiError) return error;
    throw error;
  }
  throw new Error('The request should have failed');
}

const STP = () => demoGradebookId('СТП');
const KM = () => demoGradebookId('КМ');
const base = (id: string) => `/me/journal/gradebooks/${id}/migration`;
const xlsx = (name = 'journal.xlsx', body = 'PK synthetic') => new File([body], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });

function preview(id: string, file: File = xlsx(), sheet?: string): Promise<SheetsPreviewDto> {
  const form = new FormData();
  form.append('file', file, file.name);
  if (sheet) form.append('sheet', sheet);
  return api.upload<SheetsPreviewDto>(`${base(id)}/preview`, form);
}

const gradebook = (id: string) => api.get<GradebookDto>(`/me/journal/gradebooks/${id}`);

/**
 * jsdom replaces File and FormData with its own, and Node's fetch cannot serialise them (the body does not match
 * Content-Length): use the native ones, as roster-import.test.ts does.
 */
async function useNativeMultipart() {
  const nodeBuffer = 'node:buffer';
  const { File: NodeFile } = (await import(/* @vite-ignore */ nodeBuffer)) as { File: typeof File };
  const native = await new Request('http://localhost/', { method: 'POST', body: new URLSearchParams('a=1') }).formData();
  vi.stubGlobal('File', NodeFile);
  vi.stubGlobal('FormData', native.constructor);
}

beforeEach(async () => {
  await useNativeMultipart();
  setMockStandTime('2026-11-19T08:00:00Z');
  setMockGradebookViewer({ teacherId: teacherNamed('Кренцін').id, admin: false });
});

describe('sheets migration mock', () => {
  it('preview: every column status of the messy sheet, the students and a tinted preview', async () => {
    const result = await preview(STP());
    const statuses = result.columns.map((c) => c.status);
    expect(statuses).toEqual(expect.arrayContaining(['RULES', 'TIMETABLE', 'AI', 'UNRESOLVED', 'SKIPPED']));
    expect(result.columns[0]).toMatchObject({ letter: 'A', kind: 'NUMBER', status: 'SKIPPED' });
    // B holds the names, so the first dated column is C
    expect(result.columns[1]?.letter).toBe('C');
    expect(result.students.map((s) => s.match)).toEqual(expect.arrayContaining(['EXACT', 'NORMALISED', 'FUZZY', 'NONE']));
    expect(result.students.find((s) => s.match === 'FUZZY')?.needsConfirmation).toBe(true);
    expect(result.students.some((s) => s.mergedInto !== null)).toBe(true);
    expect(result.cells.some((c) => c.state === 'INVALID' && c.value === '5+')).toBe(true);
    expect(result.summary.writes).toBeGreaterThan(0);
    expect(result.summary.studentsToConfirm).toBe(1);
    expect(result.sheets).toEqual(['Журнал', 'Пропуски']);
    expect(result.gradebookRevision).toBe((await gradebook(STP())).revision);
  });

  it('dry run applies overrides and checks them', async () => {
    const first = await preview(STP());
    const unresolved = first.columns.find((c) => c.status === 'UNRESOLVED');
    const fuzzy = first.students.find((s) => s.match === 'FUZZY');
    const used = new Set(first.columns.map((c) => c.targetColumnId));
    const free = first.targets.find((t) => t.kind === 'LESSON' && t.writable && !used.has(t.id));
    expect(unresolved && fuzzy && free).toBeTruthy();
    const checked = await api.post<SheetsPreviewDto>(
      `${base(STP())}/apply`,
      {
        suggestionId: first.suggestionId,
        gradebookRevision: first.gradebookRevision,
        overrides: { columns: [{ index: unresolved?.index, targetColumnId: free?.id }], students: [{ row: fuzzy?.row, studentId: fuzzy?.studentId }] },
      },
      { query: { dryRun: true } },
    );
    expect(checked.columns.find((c) => c.index === unresolved?.index)).toMatchObject({ status: 'MANUAL', targetColumnId: free?.id });
    expect(checked.students.find((s) => s.row === fuzzy?.row)).toMatchObject({ match: 'MANUAL', needsConfirmation: false });
    expect(checked.summary.writes).toBeGreaterThan(first.summary.writes);

    // two sheet columns on one gradebook column
    const placed = first.columns.filter((c) => c.status === 'RULES');
    const twice = await failure(
      api.post(
        `${base(STP())}/apply`,
        { suggestionId: first.suggestionId, gradebookRevision: first.gradebookRevision, overrides: { columns: [{ index: placed[1]?.index, targetColumnId: placed[0]?.targetColumnId }], students: [] } },
        { query: { dryRun: true } },
      ),
    );
    expect(twice.code).toBe('SHEETS_OVERRIDE_INVALID');
    const stranger = await failure(
      api.post(
        `${base(STP())}/apply`,
        { suggestionId: first.suggestionId, gradebookRevision: first.gradebookRevision, overrides: { columns: [], students: [{ row: 4, studentId: '00000000-0000-4000-8000-000000000000' }] } },
        { query: { dryRun: true } },
      ),
    );
    expect(stranger.code).toBe('SHEETS_OVERRIDE_INVALID');
  });

  it('apply writes one IMPORT batch, lists the import and undo restores every cell', async () => {
    const before = await gradebook(STP());
    const plan = await preview(STP());
    const applied = await api.post<SheetsApplyResultDto>(`${base(STP())}/apply`, { suggestionId: plan.suggestionId, gradebookRevision: plan.gradebookRevision });
    expect(applied.rejected).toEqual([]);
    expect(applied.applied).toBe(plan.summary.writes);
    expect(applied.revision).toBeGreaterThan(before.revision);
    const after = await gradebook(STP());
    expect(after.entries.length).toBeGreaterThan(before.entries.length);

    const list = await api.get<SheetsImportDto[]>(`${base(STP())}/imports`);
    expect(list[0]).toMatchObject({ id: applied.importId, cells: applied.applied, undoable: true, undoneAt: null });

    // the preview is used up
    const again = await failure(api.post(`${base(STP())}/apply`, { suggestionId: plan.suggestionId, gradebookRevision: applied.revision }));
    expect(again.code).toBe('SHEETS_PREVIEW_EXPIRED');

    const undone = await api.post<SheetsUndoResultDto>(`${base(STP())}/imports/${applied.importId}/undo`, {});
    expect(undone.restored).toBe(applied.applied);
    const restored = await gradebook(STP());
    const values = (g: GradebookDto) => g.entries.filter((e) => e.grade !== null || e.markId !== null).map((e) => `${e.columnId}:${e.studentId}:${e.grade}:${e.markId}`).sort();
    expect(values(restored)).toEqual(values(before));

    const twice = await failure(api.post(`${base(STP())}/imports/${applied.importId}/undo`, {}));
    expect(twice.code).toBe('SHEETS_IMPORT_ALREADY_UNDONE');
    expect((await api.get<SheetsImportDto[]>(`${base(STP())}/imports`))[0]?.undoable).toBe(false);
  });

  it('undo after someone changed an imported cell is 409', async () => {
    const plan = await preview(STP());
    const applied = await api.post<SheetsApplyResultDto>(`${base(STP())}/apply`, { suggestionId: plan.suggestionId, gradebookRevision: plan.gradebookRevision });
    // a cell the import wrote: the first NEW cell of the plan
    const cell = plan.cells.find((c) => c.state === 'NEW');
    const columnId = plan.columns.find((c) => c.index === cell?.index)?.targetColumnId;
    const studentId = plan.students.find((s) => s.row === cell?.row)?.studentId;
    const current = await gradebook(STP());
    const touched = current.entries.find((e) => e.columnId === columnId && e.studentId === studentId);
    expect(touched).toBeTruthy();
    await api.post<GradebookEntryBatchResponse>(`/me/journal/gradebooks/${STP()}/entries/batch`, {
      atomic: true,
      source: 'GRID',
      ops: [{ opId: crypto.randomUUID(), columnId, studentId, baseVersion: touched?.version, markCode: touched?.markId ? null : 'н', grade: touched?.markId ? 3 : null }],
    });
    const conflict = await failure(api.post(`${base(STP())}/imports/${applied.importId}/undo`, {}));
    expect(conflict.status).toBe(409);
    expect(conflict.code).toBe('SHEETS_UNDO_CONFLICT');
  }, 15_000);

  it('a stale revision is 409 SHEETS_REVISION_CHANGED', async () => {
    const plan = await preview(STP());
    const stale = await failure(api.post(`${base(STP())}/apply`, { suggestionId: plan.suggestionId, gradebookRevision: plan.gradebookRevision - 1 }));
    expect(stale.status).toBe(409);
    expect(stale.code).toBe('SHEETS_REVISION_CHANGED');
  });

  it('file problems: ODS, empty, no layout', async () => {
    expect((await failure(preview(STP(), new File(['x'], 'journal.ods')))).code).toBe('SHEETS_FORMAT_UNSUPPORTED');
    expect((await failure(preview(STP(), xlsx('journal.xlsx', '')))).code).toBe('SHEETS_EMPTY');
    expect((await failure(preview(STP(), xlsx('layout-missing.xlsx')))).code).toBe('SHEETS_LAYOUT_NOT_FOUND');
    expect((await preview(STP(), xlsx(), 'Пропуски')).sheet).toBe('Пропуски');
  });

  it('a teacher who only views the gradebook gets 403 JOURNAL_NOT_OWNER', async () => {
    const km = await gradebook(KM());
    if (km.gradebook.role === 'OWNER' || km.gradebook.role === 'ADMIN') return;
    expect((await failure(preview(KM()))).code).toBe('JOURNAL_NOT_OWNER');
  });

  it('an ADMIN must give a reason', async () => {
    setMockGradebookViewer({ teacherId: null, admin: true });
    const plan = await preview(STP());
    const missing = await failure(api.post(`${base(STP())}/apply`, { suggestionId: plan.suggestionId, gradebookRevision: plan.gradebookRevision }));
    expect(missing.errors[0]?.field).toBe('reason');
    const applied = await api.post<SheetsApplyResultDto>(`${base(STP())}/apply`, { suggestionId: plan.suggestionId, gradebookRevision: plan.gradebookRevision, reason: 'Перенесення старого журналу' });
    expect(applied.applied).toBeGreaterThan(0);
  });
});
