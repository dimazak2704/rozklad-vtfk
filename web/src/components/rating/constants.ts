/**
 * Plain constants of the rating contract. They live apart from `api/rating.ts` so the mock API and node tests
 * use them without pulling the API client and sign-in.
 */

/** Bounds of a discipline coefficient (validated on both sides). */
export const COEFFICIENT_MIN = 0.01;
export const COEFFICIENT_MAX = 10;

/** Problem code of a formula that breaks an invariant (400 with field errors). */
export const RATING_SCHEME_INVALID = 'RATING_SCHEME_INVALID';
