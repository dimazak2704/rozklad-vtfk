/**
 * Rating configuration (diploma R-01, lanes 1-7a backend and 1-7b web): the college's rating formula as a
 * versioned record (`GET/PUT /api/admin/rating/scheme`) and the discipline coefficients of one semester, specialty
 * and course (`GET/PUT /api/admin/rating/coefficients?semesterId&specialtyId&course`, a version per row). Both are
 * ADMIN only.
 *
 * Mirrors core `rating/internal/RatingDtos` and `rating/RatingScheme`. Errors: a formula that breaks an invariant
 * is 400 with field errors under `scheme.` (`scheme.academicMax`, `scheme.limits.specialPercent`, …); a stale
 * write is 409 `stale-data` with code `RATING_SCHEME_CHANGED` or `RATING_COEFFICIENT_CHANGED`.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { DisciplineRef, GroupRef, IsoInstant, Nullable, StudentFunding, Uuid } from './types';

// ───────────────────────── Types ─────────────────────────

/** How a discipline with «на» counts: as 0 with its coefficient (college practice) or left out. */
export type NotCertifiedPolicy = 'ZERO' | 'EXCLUDE';
/** How a credit counts: «зар»/«нз» left out (DEC-13) or «зар» as 5 and «нз» as 0. */
export type CreditPolicy = 'EXCLUDE' | 'AS_MAX';
/** What the limits are counted from: every eligible-funding student (44 → 17 and 4) or the admitted ones. */
export type LimitBase = 'ELIGIBLE' | 'ADMITTED';
/** How a share becomes a whole number of places: 40 % of 44 = 17,6 places. */
export type LimitRounding = 'FLOOR' | 'HALF_UP' | 'CEIL';
/** What orders equal totals after the total: the academic part, then extra points counting those above the cap. */
export type TieBreak = 'ACADEMIC' | 'EXTRA_RAW';

export interface RatingAdmission {
  /** Fundings that take part (regional order by default). */
  fundings: StudentFunding[];
  excludeNotCertified: boolean;
  /** A five-point grade of 2 or less, or «нз», keeps the student out. */
  excludeUnsatisfactory: boolean;
  /** A discipline without a result keeps the student out. */
  excludeMissing: boolean;
}

export interface RatingLimits {
  scholarshipPercent: number;
  specialPercent: number;
  /** The special places are part of the scholarship places (4 of 17). */
  specialInsideScholarship: boolean;
  rounding: LimitRounding;
  base: LimitBase;
}

/** The formula (core `RatingScheme`). Amounts are BigDecimals on the server, JSON numbers here. */
export interface RatingScheme {
  academicMax: number;
  extraCap: number;
  totalCap: number;
  notCertified: NotCertifiedPolicy;
  credit: CreditPolicy;
  admission: RatingAdmission;
  limits: RatingLimits;
  tieBreak: TieBreak[];
  /** Decimals shown in lists and documents (0–4); scores are compared unrounded. */
  decimals: number;
}

/** Grades `from..to` (inclusive) count as `value` of five. */
export interface ConversionBand {
  from: number;
  to: number;
  value: number;
}

/** The journal's 12/100 → 5 table (core `journal.RatingConversion`); edited in the journal settings, read only here. */
export interface RatingConversion {
  twelve: ConversionBand[];
  hundred: ConversionBand[];
}

/** GET/PUT /api/admin/rating/scheme. */
export interface RatingSchemeDto {
  scheme: RatingScheme;
  conversion: RatingConversion;
  /** The scale every grade is on when it enters the formula (5). */
  fivePointMax: number;
  version: number;
  updatedAt: Nullable<IsoInstant>;
  updatedBy: Nullable<string>;
}

/** PUT /api/admin/rating/scheme: the whole formula with the version it was read at. */
export interface RatingSchemeUpdate {
  scheme: RatingScheme;
  version: number;
}

export interface SemesterView {
  id: Uuid;
  name: string;
}

export interface SpecialtyView {
  id: Uuid;
  code: string;
  letters: string;
  name: string;
}

/** One discipline of a cohort. */
export interface RatingCoefficientRow {
  discipline: DisciplineRef;
  /** The stored coefficient, otherwise the default. */
  coefficient: number;
  stored: boolean;
  /** Row version; `null` when not stored (send it back as is). */
  version: Nullable<number>;
  /** The coefficient in `previous`; `null` when it had none. */
  previousCoefficient: Nullable<number>;
  /** The cohort has a gradebook of it this semester. */
  inGradebooks: boolean;
  updatedAt: Nullable<IsoInstant>;
  updatedBy: Nullable<string>;
}

/** GET/PUT /api/admin/rating/coefficients: every discipline of the cohort's gradebooks plus every stored one, by name. */
export interface RatingCoefficientsDto {
  semester: SemesterView;
  specialty: SpecialtyView;
  course: number;
  /** The specialty's groups of that course. */
  groups: GroupRef[];
  /** The latest earlier semester with coefficients for this specialty and course; `null` without one. */
  previous: Nullable<SemesterView>;
  /** What a discipline without a row weighs (1). */
  defaultCoefficient: number;
  rows: RatingCoefficientRow[];
}

/** One change: `coefficient: null` removes the row, so the discipline weighs the default again. */
export interface RatingCoefficientChange {
  disciplineId: Uuid;
  coefficient: Nullable<number>;
  version: Nullable<number>;
}

/** PUT /api/admin/rating/coefficients: only the listed disciplines change, all or none. */
export interface RatingCoefficientsUpdate {
  rows: RatingCoefficientChange[];
}

export interface CoefficientsFilter {
  semesterId: Uuid;
  specialtyId: Uuid;
  course: number;
}

export {
  COEFFICIENT_MAX,
  COEFFICIENT_MIN,
  COEFFICIENT_SCALE,
  RATING_COEFFICIENT_CHANGED,
  RATING_SCHEME_CHANGED,
} from '@/components/rating/constants';

// ───────────────────────── Keys ─────────────────────────

export const ratingKeys = {
  all: ['rating'] as const,
  scheme: () => ['rating', 'scheme'] as const,
  coefficients: (filter: CoefficientsFilter) => ['rating', 'coefficients', filter.semesterId, filter.specialtyId, filter.course] as const,
};

// ───────────────────────── Hooks ─────────────────────────

export function useRatingScheme() {
  return useQuery({
    queryKey: ratingKeys.scheme(),
    queryFn: ({ signal }) => api.get<RatingSchemeDto>('/admin/rating/scheme', undefined, { signal }),
  });
}

/** Saves the whole formula. Errors stay with the caller (field errors and the 409 sentence on the form). */
export function useSaveRatingScheme() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: RatingSchemeUpdate) => api.put<RatingSchemeDto>('/admin/rating/scheme', body),
    onSuccess: (saved) => queryClient.setQueryData(ratingKeys.scheme(), saved),
  });
}

export function useRatingCoefficients(filter: CoefficientsFilter | null) {
  return useQuery({
    queryKey: filter ? ratingKeys.coefficients(filter) : ['rating', 'coefficients', 'none'],
    queryFn: ({ signal }) => {
      if (!filter) throw new Error('Оберіть семестр, спеціальність і курс.');
      return api.get<RatingCoefficientsDto>(
        '/admin/rating/coefficients',
        { semesterId: filter.semesterId, specialtyId: filter.specialtyId, course: filter.course },
        { signal },
      );
    },
    enabled: filter !== null,
  });
}

export function useSaveRatingCoefficients() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ filter, body }: { filter: CoefficientsFilter; body: RatingCoefficientsUpdate }) =>
      api.put<RatingCoefficientsDto>('/admin/rating/coefficients', body, {
        query: { semesterId: filter.semesterId, specialtyId: filter.specialtyId, course: filter.course },
      }),
    onSuccess: (saved, { filter }) => queryClient.setQueryData(ratingKeys.coefficients(filter), saved),
  });
}
