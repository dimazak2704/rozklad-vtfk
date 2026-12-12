/**
 * The formula draft of the page: what the admin is typing, its problems and what differs from the saved record.
 * An emptied number field is `NaN` in the draft, so `schemeProblems` reports it with the server's own sentence.
 */
import type { RatingScheme, TieBreak } from '@/api/rating';
import type { StudentFunding } from '@/api/types';
import { isApiError } from '@/api/errors';
import { schemeProblems } from './calculator';
import { SCHEME_FIELD_PREFIX } from './constants';
import { ALL_TIE_BREAKS } from './labels';

export type SchemeErrors = Partial<Record<string, string>>;

/** `{ field: message }` of the draft's problems (the first message per field). */
export function draftErrors(draft: RatingScheme): SchemeErrors {
  const out: SchemeErrors = {};
  for (const problem of schemeProblems(draft)) out[problem.field] ??= problem.message;
  return out;
}

/** Field errors of a 400 answer, without the `scheme.` prefix; `null` when the error is something else. */
export function serverSchemeErrors(error: unknown): SchemeErrors | null {
  if (!isApiError(error) || !error.isValidation) return null;
  const out: SchemeErrors = {};
  for (const item of error.errors) {
    const field = item.field.startsWith(SCHEME_FIELD_PREFIX) ? item.field.slice(SCHEME_FIELD_PREFIX.length) : item.field;
    out[field] ??= item.message;
  }
  return out;
}

/** The same formula: amounts compared as numbers, lists in order (fundings as a set). */
export function sameScheme(a: RatingScheme, b: RatingScheme): boolean {
  const num = (x: number, y: number) => x === y || (Number.isNaN(x) && Number.isNaN(y));
  const fundings = (list: readonly StudentFunding[]) => [...list].sort().join();
  return (
    num(a.academicMax, b.academicMax) &&
    num(a.extraCap, b.extraCap) &&
    num(a.totalCap, b.totalCap) &&
    a.notCertified === b.notCertified &&
    a.credit === b.credit &&
    fundings(a.admission.fundings) === fundings(b.admission.fundings) &&
    a.admission.excludeNotCertified === b.admission.excludeNotCertified &&
    a.admission.excludeUnsatisfactory === b.admission.excludeUnsatisfactory &&
    a.admission.excludeMissing === b.admission.excludeMissing &&
    num(a.limits.scholarshipPercent, b.limits.scholarshipPercent) &&
    num(a.limits.specialPercent, b.limits.specialPercent) &&
    a.limits.specialInsideScholarship === b.limits.specialInsideScholarship &&
    a.limits.rounding === b.limits.rounding &&
    a.limits.base === b.limits.base &&
    a.tieBreak.join() === b.tieBreak.join() &&
    num(a.decimals, b.decimals)
  );
}

/** A number field's value for the draft: an empty field is `NaN`. */
export const numberOrNaN = (value: number | null) => (value === null ? Number.NaN : value);
/** The draft's value for a number field: `NaN` shows as empty. */
export const fieldNumber = (value: number) => (Number.isNaN(value) ? null : value);

/** The tie-break rules as rows: the active ones in their order, then the rest. */
export function tieBreakRows(active: readonly TieBreak[]): Array<{ rule: TieBreak; active: boolean }> {
  return [...active.map((rule) => ({ rule, active: true })), ...ALL_TIE_BREAKS.filter((rule) => !active.includes(rule)).map((rule) => ({ rule, active: false }))];
}

export function toggleTieBreak(active: readonly TieBreak[], rule: TieBreak, on: boolean): TieBreak[] {
  return on ? (active.includes(rule) ? [...active] : [...active, rule]) : active.filter((r) => r !== rule);
}

/** Moves an active rule one step earlier. */
export function raiseTieBreak(active: readonly TieBreak[], rule: TieBreak): TieBreak[] {
  const index = active.indexOf(rule);
  if (index <= 0) return [...active];
  const next = [...active];
  [next[index - 1], next[index]] = [next[index]!, next[index - 1]!];
  return next;
}

/** A JSON copy of the draft with `NaN` amounts kept as `null` (the server then names the empty field). */
export function toWire(draft: RatingScheme): RatingScheme {
  return JSON.parse(JSON.stringify(draft)) as RatingScheme;
}
