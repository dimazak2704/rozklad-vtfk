/**
 * Rating configuration (diploma R-01, lanes 1-7a backend and 1-7b web): the college's rating formula as a
 * versioned record (`GET/PUT /api/admin/rating/scheme`) and the discipline coefficients of one semester,
 * specialty and course (`GET/PUT /api/admin/rating/coefficients?semesterId&specialtyId&course`, a version per row).
 * Both are ADMIN only. Stale writes are 409 `stale-data`; a formula that breaks an invariant (academic part below
 * 90 % of the total, the special-success limit above the scholarship limit, …) is 400 `RATING_SCHEME_INVALID`
 * with field errors.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from './client';
import type { IsoInstant, Nullable, Uuid } from './types';

// ───────────────────────── Types ─────────────────────────

/** How «зар» (credit without a grade) counts: left out of the average (DEC-13 default) or as the top grade. */
export type CreditPolicy = 'EXCLUDE' | 'AS_MAX';

/** Rounding of the scholarship limits: «40 % of 44» is 17,6 places. The college rounds down (DEC-13). */
export type LimitRounding = 'FLOOR' | 'HALF_UP' | 'CEILING';

/** Order on equal rating scores, first key first. */
export type TieBreakKey = 'ACADEMIC' | 'EXTRA_OVERFLOW' | 'FEWER_LOW_GRADES';

export interface RatingAdmissionDto {
  /** A student with «на» in any discipline is not admitted to the rating. */
  excludeNotAttested: boolean;
  /** A student with a final grade of 2 is not admitted. */
  excludeFailing: boolean;
}

export interface RatingLimitsDto {
  /** Share of budget (regional order) students who get the scholarship, %. */
  scholarshipPercent: number;
  /** Share for special success, % — inside the scholarship share. */
  specialPercent: number;
  rounding: LimitRounding;
}

/** GET /api/admin/rating/scheme. */
export interface RatingSchemeDto {
  /** Version of the whole record (409 when stale). */
  version: number;
  /** Top grade of the scale the average is taken in (5; other scales convert by the journal's table). Read-only. */
  scaleMax: number;
  /** Points for the academic part (the average scaled to it): 90. */
  academicMax: number;
  /** Cap of extra points: 10. */
  extraCap: number;
  /** Cap of the rating score: 100. */
  totalCap: number;
  /** «на» counts as 0 and its coefficient stays in the denominator. */
  notAttestedAsZero: boolean;
  creditPolicy: CreditPolicy;
  admission: RatingAdmissionDto;
  limits: RatingLimitsDto;
  tieBreak: TieBreakKey[];
  updatedAt: Nullable<IsoInstant>;
  updatedBy: Nullable<string>;
}

/** PUT /api/admin/rating/scheme: the whole record with the version it was read at. */
export type RatingSchemeUpdate = Omit<RatingSchemeDto, 'scaleMax' | 'updatedAt' | 'updatedBy'>;

/** Where a row's coefficient comes from: set for this semester, carried over from the previous one, or 1,0. */
export type CoefficientSource = 'SET' | 'PREVIOUS' | 'DEFAULT';

export interface RatingCoefficientRowDto {
  disciplineId: Uuid;
  disciplineName: string;
  /** Decimal, two digits at most (BigDecimal on the server). */
  coefficient: number;
  /** Row version; `null` — no row stored yet (the default or the previous semester's value is shown). */
  version: Nullable<number>;
  source: CoefficientSource;
}

/** GET /api/admin/rating/coefficients?semesterId&specialtyId&course: the disciplines of that load, by name. */
export interface RatingCoefficientsDto {
  semesterId: Uuid;
  specialtyId: Uuid;
  course: number;
  rows: RatingCoefficientRowDto[];
}

/**
 * PUT /api/admin/rating/coefficients?semesterId&specialtyId&course: only the changed rows, each with the version
 * it was read at (`null` for a row not stored yet). All rows are written or none.
 */
export interface RatingCoefficientsUpdate {
  rows: Array<{ disciplineId: Uuid; coefficient: number; version: Nullable<number> }>;
}

export interface CoefficientsFilter {
  semesterId: Uuid;
  specialtyId: Uuid;
  course: number;
}

/** Bounds of a coefficient (validated on both sides). */
export const COEFFICIENT_MIN = 0.01;
export const COEFFICIENT_MAX = 10;

/** Problem code of a formula that breaks an invariant (400). */
export const RATING_SCHEME_INVALID = 'RATING_SCHEME_INVALID';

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

/** Saves the whole formula. Errors stay with the caller (the form shows field errors and the 409 sentence). */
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
    onSuccess: (saved) => queryClient.setQueryData(ratingKeys.coefficients(saved), saved),
  });
}
