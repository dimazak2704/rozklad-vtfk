/**
 * The draft of the achievement catalogue on the admin «Рейтинг → Додаткові бали» tab: rows in their order, the
 * client checks that mirror core `ExtraTypeService` (names unique among active ones, points 0,01..100 with two
 * decimals, the window 0..180 days), the PUT body and the server's `types[i].field` errors mapped back to rows.
 */
import { isApiError } from '@/api/errors';
import { EXTRA_TYPES_LIMITS, type ExtraTypesDto, type ExtraTypesUpdate } from '@/api/rating';
import type { Uuid } from '@/api/types';

export interface ExtraTypeRow {
  /** Stable React key: the stored id, or a local one for a new row. */
  key: string;
  id: Uuid | null;
  name: string;
  description: string;
  points: number | null;
  evidenceRequired: boolean;
  active: boolean;
}

export interface ExtraTypesDraft {
  claimWindowDays: number | null;
  rows: ExtraTypeRow[];
}

export type RowField = 'name' | 'points' | 'description';
export interface DraftErrors {
  window?: string;
  /** By row key. */
  rows: Record<string, Partial<Record<RowField, string>>>;
}

let localKey = 0;
export const newRow = (): ExtraTypeRow => ({
  key: `new-${++localKey}`,
  id: null,
  name: '',
  description: '',
  points: 1,
  evidenceRequired: true,
  active: true,
});

export function toDraft(dto: ExtraTypesDto): ExtraTypesDraft {
  const rows = [...dto.types]
    .sort((a, b) => Number(b.active) - Number(a.active) || a.position - b.position)
    .map((type) => ({
      key: type.id,
      id: type.id,
      name: type.name,
      description: type.description ?? '',
      points: type.points,
      evidenceRequired: type.evidenceRequired,
      active: type.active,
    }));
  return { claimWindowDays: dto.claimWindowDays, rows };
}

const twoDecimals = (value: number) => Math.abs(Math.round(value * 100) - value * 100) < 1e-9;

export function draftErrors(draft: ExtraTypesDraft): DraftErrors {
  const errors: DraftErrors = { rows: {} };
  const window = draft.claimWindowDays;
  if (window === null || !Number.isInteger(window) || window < EXTRA_TYPES_LIMITS.windowMin || window > EXTRA_TYPES_LIMITS.windowMax) {
    errors.window = `Від ${EXTRA_TYPES_LIMITS.windowMin} до ${EXTRA_TYPES_LIMITS.windowMax} днів.`;
  }
  const seen = new Map<string, string>();
  for (const row of draft.rows) {
    const rowErrors: Partial<Record<RowField, string>> = {};
    const name = row.name.trim();
    if (!name) rowErrors.name = 'Вкажіть назву.';
    else if (name.length > EXTRA_TYPES_LIMITS.name) rowErrors.name = `Не більше ${EXTRA_TYPES_LIMITS.name} символів.`;
    else if (row.active) {
      const key = name.toLocaleLowerCase('uk');
      if (seen.has(key)) rowErrors.name = 'Така назва вже є в переліку.';
      seen.set(key, row.key);
    }
    if (row.description.length > EXTRA_TYPES_LIMITS.description) rowErrors.description = `Не більше ${EXTRA_TYPES_LIMITS.description} символів.`;
    const points = row.points;
    if (points === null || points < EXTRA_TYPES_LIMITS.pointsMin || points > EXTRA_TYPES_LIMITS.pointsMax || !twoDecimals(points)) {
      rowErrors.points = 'Від 0,01 до 100 балів.';
    }
    if (Object.keys(rowErrors).length > 0) errors.rows[row.key] = rowErrors;
  }
  return errors;
}

export const hasErrors = (errors: DraftErrors) => Boolean(errors.window) || Object.keys(errors.rows).length > 0;

/** Rows that go to the server: every stored row (inactive ones keep their edits) and new active rows. */
function sentRows(draft: ExtraTypesDraft): ExtraTypeRow[] {
  return draft.rows.filter((row) => row.id !== null || row.active);
}

export function toUpdate(draft: ExtraTypesDraft, version: number): ExtraTypesUpdate {
  const rows = sentRows(draft);
  const ordered = [...rows.filter((r) => r.active), ...rows.filter((r) => !r.active)];
  return {
    version,
    claimWindowDays: draft.claimWindowDays ?? 0,
    types: ordered.map((row) => ({
      ...(row.id ? { id: row.id } : {}),
      name: row.name.trim(),
      description: row.description.trim() ? row.description.trim() : null,
      points: row.points ?? 0,
      evidenceRequired: row.evidenceRequired,
      active: row.active,
    })),
  };
}

/** The same draft as the saved one (order, values, window)? */
export function sameDraft(a: ExtraTypesDraft, b: ExtraTypesDraft): boolean {
  return JSON.stringify(toUpdate(a, 0)) === JSON.stringify(toUpdate(b, 0));
}

/** `types[3].name` of a 400 → the row it was sent for; `claimWindowDays` → the window. `null`: not field errors. */
export function serverErrors(error: unknown, draft: ExtraTypesDraft): DraftErrors | null {
  if (!isApiError(error) || error.status !== 400 || error.errors.length === 0) return null;
  const rows = sentRows(draft);
  const ordered = [...rows.filter((r) => r.active), ...rows.filter((r) => !r.active)];
  const out: DraftErrors = { rows: {} };
  for (const { field, message } of error.errors) {
    if (field === 'claimWindowDays') {
      out.window = message;
      continue;
    }
    const match = /^types\[(\d+)]\.(\w+)$/.exec(field);
    const row = match ? ordered[Number(match[1])] : undefined;
    if (!row || !match) continue;
    const key = match[2] === 'points' || match[2] === 'description' ? match[2] : 'name';
    out.rows[row.key] = { ...out.rows[row.key], [key]: message };
  }
  return hasErrors(out) ? out : { rows: {}, window: error.message };
}

export function move(rows: readonly ExtraTypeRow[], key: string, direction: -1 | 1): ExtraTypeRow[] {
  const active = rows.filter((r) => r.active);
  const index = active.findIndex((r) => r.key === key);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= active.length) return [...rows];
  const next = [...active];
  [next[index], next[target]] = [next[target]!, next[index]!];
  return [...next, ...rows.filter((r) => !r.active)];
}
