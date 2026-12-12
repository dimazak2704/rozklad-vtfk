/**
 * Moving an old Google Sheets journal into a gradebook (A-01, ROADMAP 3-5a backend, 3-5b wizard). Core reads the
 * workbook, finds the student column and the lesson dates, places every sheet column on a gradebook column (rules,
 * then the timetable, then AI with masked headers only) and matches the rows to the roster. The wizard shows that
 * plan, lets the teacher re-target columns and confirm students, re-checks it without writing (`dryRun`) and then
 * applies it as one IMPORT batch that can be undone as one operation.
 *
 * Contract (lane 3-5a, `SheetMigrationController`), all under `/api/me/journal/gradebooks/{id}/migration`:
 * - `POST /preview` multipart `file` (≤ 20 MB, xlsx/xls/csv), optional `sheet` → {@link SheetsPreviewDto};
 * - `POST /apply?dryRun=true` {@link SheetsApplyRequest} → a recomputed {@link SheetsPreviewDto}, nothing written;
 * - `POST /apply` → {@link SheetsApplyResultDto};
 * - `GET /imports` → {@link SheetsImportDto}[] (latest 20, newest first);
 * - `POST /imports/{importId}/undo` `{reason?}` → {@link SheetsUndoResultDto}.
 * Problems: 413 `SHEETS_FILE_TOO_LARGE`; 422 `SHEETS_FORMAT_UNSUPPORTED`, `SHEETS_FILE_UNREADABLE`, `SHEETS_EMPTY`,
 * `SHEETS_LAYOUT_NOT_FOUND`, `SHEETS_OVERRIDE_INVALID`, `SHEETS_NOTHING_TO_APPLY`; 404 `SHEETS_PREVIEW_EXPIRED`,
 * `SHEETS_IMPORT_NOT_FOUND`; 409 `SHEETS_REVISION_CHANGED`, `SHEETS_IMPORT_ALREADY_UNDONE`, `SHEETS_UNDO_CONFLICT`;
 * 403 `JOURNAL_NOT_OWNER`; 400 with `errors[0].field = "reason"` when an ADMIN sends no reason.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AiMode } from './assist';
import { api } from './client';
import { qk } from './queryKeys';
import type { IsoDate, IsoInstant, Nullable, Uuid } from './types';

// ───────────────────────── Types ─────────────────────────

/** What the header of a sheet column says. */
export type SheetsColumnKind = 'LESSON' | 'CONTROL_PERIOD' | 'MODULE' | 'LAB' | 'SEMESTER' | 'EXAM' | 'AVERAGE' | 'NUMBER' | 'UNKNOWN';

/**
 * How a sheet column got its place: RULES (the same day, or an own column by number), TIMETABLE (the nearest free
 * lesson, `note` explains the shift), AI, UNRESOLVED (needs the teacher), SKIPPED (semester mark, average, row
 * number, КП, empty), MANUAL (after an override).
 */
export type SheetsColumnStatus = 'RULES' | 'TIMETABLE' | 'AI' | 'UNRESOLVED' | 'SKIPPED' | 'MANUAL';

export interface SheetsColumnDto {
  /** 0-based sheet column. */
  index: number;
  /** «A», «AB». */
  letter: string;
  header: string;
  kind: SheetsColumnKind;
  status: SheetsColumnStatus;
  /** Gradebook column it goes to; for a SKIPPED control period the suggested КП column. */
  targetColumnId: Nullable<Uuid>;
  /** Date written in the header (with the semester's year). */
  sheetDate: Nullable<IsoDate>;
  /** Date and pair of the lesson it goes to. */
  date: Nullable<IsoDate>;
  pair: Nullable<number>;
  /** 0..1; below {@link SURE_CONFIDENCE} the wizard asks the teacher to check. */
  confidence: number;
  /** Ukrainian explanation from the server. */
  note: Nullable<string>;
  /** Filled student cells. */
  filled: number;
  /** Cells that would be written. */
  writes: number;
}

/** EXACT and NORMALISED apply by default; FUZZY needs a confirmation (an override); NONE has only candidates. */
export type SheetsStudentMatch = 'EXACT' | 'NORMALISED' | 'FUZZY' | 'NONE' | 'MANUAL' | 'SKIPPED';

export interface SheetsStudentRowDto {
  /** 1-based sheet row. */
  row: number;
  /** The name as written in the sheet. */
  name: string;
  match: SheetsStudentMatch;
  /** Student the row goes to; for FUZZY only a suggestion until confirmed. */
  studentId: Nullable<Uuid>;
  /** Likely students, best first. */
  candidates: Uuid[];
  similarity: number;
  /** Earlier row of the same student: this row's values fill that row's gaps. */
  mergedInto: Nullable<number>;
  needsConfirmation: boolean;
}

/** A gradebook column a sheet column may go to; `kind` is the journal's column kind. */
export interface SheetsTargetDto {
  id: Uuid;
  kind: string;
  /** 0 — the whole group. */
  subgroup: number;
  date: Nullable<IsoDate>;
  pair: Nullable<number>;
  lessonKind: Nullable<string>;
  title: Nullable<string>;
  /** False for hidden or orphaned columns. */
  writable: boolean;
}

export interface SheetsRosterStudentDto {
  id: Uuid;
  name: string;
}

/** NEW, OVERWRITE (only with `overwrite`), SAME, KEPT (the journal already has another value), INVALID, SKIPPED. */
export type SheetsCellState = 'NEW' | 'OVERWRITE' | 'SAME' | 'KEPT' | 'INVALID' | 'SKIPPED';

export interface SheetsCellDto {
  row: number;
  index: number;
  value: string;
  state: SheetsCellState;
}

export interface SheetsSummaryDto {
  writes: number;
  grades: number;
  marks: number;
  overwrites: number;
  /** Reason → count: INVALID, UNCHANGED, KEPT_EXISTING, NOT_MEMBER, OTHER_SUBGROUP, NOT_STARTED, DUPLICATE_CONFLICT. */
  skipped: Record<string, number>;
  columnsPlaced: number;
  columnsUnresolved: number;
  studentsMatched: number;
  studentsToConfirm: number;
  studentsUnmatched: number;
}

export interface SheetsAiDto {
  mode: AiMode;
  /** Unresolved columns sent (headers and statistics only). */
  asked: number;
  placed: number;
  failureCode: Nullable<string>;
  failureMessage: Nullable<string>;
  /** The model's own Ukrainian notes, shown as they are. */
  warnings: string[];
}

export interface SheetsPreviewDto {
  /** The kept preview (30 minutes after the last use); the apply sends it back. */
  suggestionId: Uuid;
  gradebookRevision: number;
  fileName: string;
  sheet: string;
  /** Every visible sheet; re-upload with `sheet` to read another. */
  sheets: string[];
  headerRow: number;
  columns: SheetsColumnDto[];
  students: SheetsStudentRowDto[];
  targets: SheetsTargetDto[];
  roster: SheetsRosterStudentDto[];
  cells: SheetsCellDto[];
  summary: SheetsSummaryDto;
  ai: SheetsAiDto;
  warnings: string[];
}

/** `targetColumnId: null` leaves the column out. */
export interface SheetsColumnOverride {
  index: number;
  targetColumnId: Nullable<Uuid>;
}

/** `studentId: null` leaves the row out; the FUZZY suggestion's id confirms it. */
export interface SheetsStudentOverride {
  row: number;
  studentId: Nullable<Uuid>;
}

export interface SheetsOverrides {
  columns: SheetsColumnOverride[];
  students: SheetsStudentOverride[];
}

export interface SheetsApplyRequest {
  suggestionId: Uuid;
  gradebookRevision: number;
  overrides?: SheetsOverrides;
  /** Replace cells that already hold another value (default: keep them). */
  overwrite?: boolean;
  /** Required for ADMIN (audited). */
  reason?: Nullable<string>;
}

export interface SheetsRejectedDto {
  code: string;
  detail: string;
  count: number;
}

export interface SheetsApplyResultDto {
  importId: Uuid;
  revision: number;
  applied: number;
  rejected: SheetsRejectedDto[];
  summary: SheetsSummaryDto;
}

export interface SheetsUndoResultDto {
  importId: Uuid;
  revision: number;
  restored: number;
}

export interface SheetsImportDto {
  id: Uuid;
  appliedAt: IsoInstant;
  actor: string;
  cells: number;
  undoneAt: Nullable<IsoInstant>;
  /** The caller may undo it now. */
  undoable: boolean;
}

// ───────────────────────── Keys and limits ─────────────────────────

export const sheetsMigrationKeys = {
  all: ['sheets-migration'] as const,
  imports: (gradebookId: Uuid) => ['sheets-migration', 'imports', gradebookId] as const,
};

/** The column placement the server is sure about (3-5a research: wrong placements happen only below it). */
export const SURE_CONFIDENCE = 0.8;
/** As the core reader (`SheetsWorkbookReader.MAX_BYTES`). */
export const SHEETS_FILE_MAX_BYTES = 20 * 1024 * 1024;
export const SHEETS_EXTENSIONS = ['xlsx', 'xls', 'csv'] as const;
export const SHEETS_ACCEPT =
  '.xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv';

/** Problem codes after which the preview must be made again from the same file. */
export const SHEETS_STALE_CODES: ReadonlySet<string> = new Set(['SHEETS_REVISION_CHANGED', 'SHEETS_PREVIEW_EXPIRED']);

/** Why a file will not do, before sending it; `null`: it will. */
export function sheetsFileProblem(file: Pick<File, 'name' | 'size'>): string | null {
  const ext = file.name.includes('.') ? (file.name.split('.').pop() ?? '').toLowerCase() : '';
  if (ext === 'ods') return 'Файли ODS не читаються. Збережіть таблицю як .xlsx («Файл → Завантажити → Microsoft Excel») і додайте знову.';
  if (!(SHEETS_EXTENSIONS as readonly string[]).includes(ext)) return `«${file.name}» — не таблиця. Підходять файли .xlsx, .xls або .csv.`;
  if (file.size === 0) return `Файл «${file.name}» порожній.`;
  if (file.size > SHEETS_FILE_MAX_BYTES) return `Файл «${file.name}» більший за 20 МБ. Залиште в ньому лише аркуш журналу.`;
  return null;
}

// ───────────────────────── Requests ─────────────────────────

const base = (gradebookId: Uuid) => `/me/journal/gradebooks/${gradebookId}/migration`;

export interface SheetsPreviewInput {
  file: File;
  sheet?: Nullable<string>;
}

export function sheetsPreviewForm({ file, sheet }: SheetsPreviewInput): FormData {
  const form = new FormData();
  form.append('file', file, file.name);
  if (sheet) form.append('sheet', sheet);
  return form;
}

/** Read the workbook and plan the migration (nothing written). */
export function useSheetsPreview(gradebookId: Uuid) {
  return useMutation({
    mutationFn: (input: SheetsPreviewInput) => api.upload<SheetsPreviewDto>(`${base(gradebookId)}/preview`, sheetsPreviewForm(input)),
  });
}

/** Re-check the plan with the teacher's changes; nothing is written. */
export function useSheetsCheck(gradebookId: Uuid) {
  return useMutation({
    mutationFn: (body: SheetsApplyRequest) => api.post<SheetsPreviewDto>(`${base(gradebookId)}/apply`, body, { query: { dryRun: true } }),
  });
}

function invalidateAfterWrite(client: ReturnType<typeof useQueryClient>, gradebookId: Uuid) {
  void client.invalidateQueries({ queryKey: sheetsMigrationKeys.imports(gradebookId) });
  void client.invalidateQueries({ queryKey: qk.gradebook.detail(gradebookId) });
  // every history query of this gradebook, whatever its filters
  void client.invalidateQueries({ queryKey: qk.gradebook.history(gradebookId).slice(0, 3) });
}

/** Write the plan as one IMPORT batch. */
export function useSheetsApply(gradebookId: Uuid) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: SheetsApplyRequest) => api.post<SheetsApplyResultDto>(`${base(gradebookId)}/apply`, body),
    onSuccess: () => invalidateAfterWrite(client, gradebookId),
  });
}

/** Imports of the gradebook, newest first. */
export function useSheetsImports(gradebookId: Uuid | null | undefined) {
  return useQuery({
    queryKey: sheetsMigrationKeys.imports(gradebookId ?? ''),
    queryFn: ({ signal }) => api.get<SheetsImportDto[]>(`${base(gradebookId ?? '')}/imports`, undefined, { signal }),
    enabled: !!gradebookId,
  });
}

/** Undo a whole import (409 when one of its cells changed since). */
export function useSheetsUndo(gradebookId: Uuid) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ importId, reason }: { importId: Uuid; reason?: Nullable<string> }) =>
      api.post<SheetsUndoResultDto>(`${base(gradebookId)}/imports/${importId}/undo`, reason ? { reason } : {}),
    onSettled: () => invalidateAfterWrite(client, gradebookId),
  });
}
