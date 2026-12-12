/**
 * The college defaults of the rating (core `RatingScheme.DEFAULT`, `RatingConversion.DEFAULT`): 90 + 10 = 100,
 * «на» = 0, «зар» left out, 40 % with 10 % inside, FLOOR, counted from every regional-order student (DEC-13). The
 * page offers «Повернути типові» from here; `calculator.test.ts` checks them against the shared fixture.
 */
import type { RatingConversion, RatingScheme } from '@/api/rating';

export const DEFAULT_SCHEME: RatingScheme = {
  academicMax: 90,
  extraCap: 10,
  totalCap: 100,
  notCertified: 'ZERO',
  credit: 'EXCLUDE',
  admission: { fundings: ['REGIONAL_ORDER'], excludeNotCertified: true, excludeUnsatisfactory: true, excludeMissing: true },
  limits: { scholarshipPercent: 40, specialPercent: 10, specialInsideScholarship: true, rounding: 'FLOOR', base: 'ELIGIBLE' },
  tieBreak: ['ACADEMIC', 'EXTRA_RAW'],
  decimals: 2,
};

export const DEFAULT_CONVERSION: RatingConversion = {
  twelve: [
    { from: 1, to: 3, value: 2 },
    { from: 4, to: 6, value: 3 },
    { from: 7, to: 9, value: 4 },
    { from: 10, to: 12, value: 5 },
  ],
  hundred: [
    { from: 0, to: 59, value: 2 },
    { from: 60, to: 74, value: 3 },
    { from: 75, to: 89, value: 4 },
    { from: 90, to: 100, value: 5 },
  ],
};
