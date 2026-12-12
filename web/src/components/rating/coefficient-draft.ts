/**
 * Unsaved coefficient edits of one cohort. Each edit remembers the row version it was made on, so a refetch after
 * someone else's save drops exactly the rows that changed under it (and keeps the rest of the admin's work).
 */
import type { RatingCoefficientChange, RatingCoefficientRow, RatingCoefficientsDto } from '@/api/rating';
import type { Uuid } from '@/api/types';
import { COEFFICIENT_MAX, COEFFICIENT_SCALE } from './constants';

export interface CoefficientDraft {
  /** The new coefficient; `null` — back to the default (the stored row is removed); `NaN` — the field is empty. */
  value: number | null;
  /** The row version the edit was made on (`null` for a row not stored). */
  baseVersion: number | null;
}

export type CoefficientDrafts = ReadonlyMap<Uuid, CoefficientDraft>;

/** What the field shows for a row. */
export function shownValue(row: RatingCoefficientRow, draft: CoefficientDraft | undefined, defaultCoefficient: number): number {
  if (!draft) return row.coefficient;
  return draft.value === null ? defaultCoefficient : draft.value;
}

/** The coefficient's problem in Ukrainian, or `null` (core `RatingCoefficientService`: above 0, at most 10, three decimals). */
export function coefficientError(value: number): string | null {
  if (Number.isNaN(value)) return 'Вкажіть коефіцієнт.';
  if (!Number.isFinite(value) || value <= 0 || value > COEFFICIENT_MAX) return 'Коефіцієнт — більше 0 і не більше 10.';
  if (Math.abs(value * 10 ** COEFFICIENT_SCALE - Math.round(value * 10 ** COEFFICIENT_SCALE)) > 1e-9) return 'Не більше трьох знаків після коми.';
  return null;
}

/** A draft that changes nothing is not a change: same value as stored, or the default for a row not stored. */
function changeOf(row: RatingCoefficientRow, draft: CoefficientDraft, defaultCoefficient: number): RatingCoefficientChange | null {
  if (draft.value === null) {
    return row.stored ? { disciplineId: row.discipline.id, coefficient: null, version: row.version } : null;
  }
  if (row.stored ? draft.value === row.coefficient : draft.value === defaultCoefficient) return null;
  return { disciplineId: row.discipline.id, coefficient: draft.value, version: row.version };
}

/** The PUT body rows, in the list's order. */
export function pendingChanges(dto: RatingCoefficientsDto, drafts: CoefficientDrafts): RatingCoefficientChange[] {
  return dto.rows.flatMap((row) => {
    const draft = drafts.get(row.discipline.id);
    const change = draft ? changeOf(row, draft, dto.defaultCoefficient) : null;
    return change ? [change] : [];
  });
}

/** Errors of the drafted values by discipline id. */
export function draftErrors(drafts: CoefficientDrafts): Map<Uuid, string> {
  const out = new Map<Uuid, string>();
  for (const [id, draft] of drafts) {
    const error = draft.value === null ? null : coefficientError(draft.value);
    if (error) out.set(id, error);
  }
  return out;
}

/** Sets one row's draft (the version it was made on comes from the row). */
export function withDraft(drafts: CoefficientDrafts, row: RatingCoefficientRow, value: number | null): Map<Uuid, CoefficientDraft> {
  const next = new Map(drafts);
  next.set(row.discipline.id, { value, baseVersion: row.version });
  return next;
}

/** Applies many values at once (paste, «як у минулому семестрі»). */
export function withValues(drafts: CoefficientDrafts, rows: readonly RatingCoefficientRow[], values: ReadonlyMap<Uuid, number>): Map<Uuid, CoefficientDraft> {
  const next = new Map(drafts);
  for (const row of rows) {
    const value = values.get(row.discipline.id);
    if (value !== undefined) next.set(row.discipline.id, { value, baseVersion: row.version });
  }
  return next;
}

/** The previous semester's values of the rows that had one. */
export function previousValues(rows: readonly RatingCoefficientRow[]): Map<Uuid, number> {
  return new Map(rows.flatMap((row) => (row.previousCoefficient === null ? [] : [[row.discipline.id, row.previousCoefficient] as const])));
}

/**
 * Keeps the drafts still made on the current versions. Returns the names of the dropped rows (someone else saved
 * them, or they are gone), so the page can say whose values were replaced.
 */
export function reconcile(dto: RatingCoefficientsDto, drafts: CoefficientDrafts): { drafts: Map<Uuid, CoefficientDraft>; dropped: string[] } {
  const rows = new Map(dto.rows.map((row) => [row.discipline.id, row]));
  const kept = new Map<Uuid, CoefficientDraft>();
  const dropped: string[] = [];
  for (const [id, draft] of drafts) {
    const row = rows.get(id);
    if (row && row.version === draft.baseVersion) kept.set(id, draft);
    else dropped.push(row?.discipline.name ?? 'дисципліна, якої вже немає');
  }
  return { drafts: kept, dropped };
}

/** Maps `rows[i].coefficient` errors of a 400 back to discipline ids (by the order of the body that was sent). */
export function serverRowErrors(fields: Readonly<Record<string, string>>, sent: readonly RatingCoefficientChange[]): Map<Uuid, string> {
  const out = new Map<Uuid, string>();
  for (const [field, message] of Object.entries(fields)) {
    const match = /^rows\[(\d+)]\./.exec(field);
    const change = match ? sent[Number(match[1])] : undefined;
    if (change && !out.has(change.disciplineId)) out.set(change.disciplineId, message);
  }
  return out;
}
