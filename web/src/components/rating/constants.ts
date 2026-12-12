/**
 * Plain constants of the rating contract (core `rating`). They live apart from `api/rating.ts` so the mock API and
 * node tests use them without pulling the API client and sign-in.
 */

/** Bounds of a discipline coefficient: above 0, at most 10, three decimals (core `CoefficientChange`). */
export const COEFFICIENT_MIN = 0.001;
export const COEFFICIENT_MAX = 10;
export const COEFFICIENT_SCALE = 3;

/** 409 codes of a stale write. */
export const RATING_SCHEME_CHANGED = 'RATING_SCHEME_CHANGED';
export const RATING_COEFFICIENT_CHANGED = 'RATING_COEFFICIENT_CHANGED';

/** Field errors of an invalid formula come under this prefix (`scheme.academicMax`). */
export const SCHEME_FIELD_PREFIX = 'scheme.';
