import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { computeLimits, computeRating, schemeProblems, type RatingFormula, type RatingGrade, type RatingStudentInput } from './calculator';
import { cmp, toFixed } from './decimal';

interface RatingCase {
  id: string;
  scheme?: Partial<RatingFormula>;
  disciplines: Array<{ coefficient: string; grade: RatingGrade }>;
  extra: string;
  expect: { admitted: boolean; reasons: string[]; academic: string; extraApplied: string; extraOverflow: string; total: string };
}

interface RatingCases {
  scheme: RatingFormula;
  cases: RatingCase[];
  limits: Array<{ budgetStudents: number; expect: { special: number; scholarship: number } }>;
}

/**
 * The shared fixture `testdata/rating-cases.json` (lane 1-7a, the server checks the same file) once it is merged;
 * until then the web copy next to this test.
 */
function loadCases(): RatingCases {
  const here = dirname(fileURLToPath(import.meta.url));
  const shared = resolve(here, '../../../../testdata/rating-cases.json');
  const file = existsSync(shared) ? shared : resolve(here, 'rating-cases.json');
  return JSON.parse(readFileSync(file, 'utf8')) as RatingCases;
}

const CASES = loadCases();
const scale = (expected: string) => (expected.includes('.') ? expected.split('.')[1]!.length : 0);
const same = (actual: Parameters<typeof toFixed>[0], expected: string) => toFixed(actual, scale(expected));

describe('computeRating agrees with the shared rating cases', () => {
  it.each(CASES.cases.map((c) => [c.id, c] as const))('%s', (_id, c) => {
    const formula: RatingFormula = { ...CASES.scheme, ...c.scheme };
    const result = computeRating(formula, { disciplines: c.disciplines, extra: c.extra });
    expect(result.admitted).toBe(c.expect.admitted);
    expect(result.reasons).toEqual(c.expect.reasons);
    expect(same(result.academic, c.expect.academic)).toBe(c.expect.academic);
    expect(same(result.extraApplied, c.expect.extraApplied)).toBe(c.expect.extraApplied);
    expect(same(result.extraOverflow, c.expect.extraOverflow)).toBe(c.expect.extraOverflow);
    expect(same(result.total, c.expect.total)).toBe(c.expect.total);
  });

  it.each(CASES.limits.map((l) => [l.budgetStudents, l.expect] as const))('limits for %i budget students', (students, expected) => {
    expect(computeLimits(CASES.scheme.limits, students)).toEqual(expected);
  });
});

describe('computeRating', () => {
  const base = CASES.scheme;

  it('keeps the coefficient of «на» out of the denominator when the scheme says so', () => {
    const student: RatingStudentInput = {
      disciplines: [
        { coefficient: 1, grade: 5 },
        { coefficient: 1, grade: 'NA' },
      ],
      extra: 0,
    };
    expect(toFixed(computeRating(base, student).academic, 2)).toBe('45.00');
    expect(toFixed(computeRating({ ...base, notAttestedAsZero: false }, student).academic, 2)).toBe('90.00');
  });

  it('admits a student with «на» or 2 when the admission rules are off', () => {
    const formula = { ...base, admission: { excludeNotAttested: false, excludeFailing: false } };
    const result = computeRating(formula, {
      disciplines: [
        { coefficient: '0,5', grade: 2 },
        { coefficient: '0,5', grade: 'NA' },
      ],
      extra: '1,5',
    });
    expect(result.admitted).toBe(true);
    expect(result.lowGrades).toBe(2);
    expect(toFixed(result.total, 1)).toBe('19.5');
  });

  it('treats negative extra points as none', () => {
    const result = computeRating(base, { disciplines: [{ coefficient: 1, grade: 4 }], extra: -3 });
    expect(toFixed(result.extraApplied, 0)).toBe('0');
    expect(toFixed(result.total, 0)).toBe('72');
  });

  it('rejects a coefficient that is not a number', () => {
    expect(() => computeRating(base, { disciplines: [{ coefficient: 'abc', grade: 4 }], extra: 0 })).toThrow(RangeError);
  });

  it('never lowers the score when a grade goes up (property)', () => {
    // deterministic pseudo-random walk: the same students on every run
    let seed = 20261120;
    const next = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    const coefficients = ['0.4', '0.6', '1', '0.5', '1.2'];
    for (let run = 0; run < 300; run += 1) {
      const disciplines = Array.from({ length: 1 + Math.floor(next() * 7) }, () => ({
        coefficient: coefficients[Math.floor(next() * coefficients.length)]!,
        grade: (2 + Math.floor(next() * 4)) as RatingGrade,
      }));
      const extra = Math.floor(next() * 14);
      const index = Math.floor(next() * disciplines.length);
      const before = computeRating(base, { disciplines, extra });
      const target = disciplines[index]!;
      if (typeof target.grade !== 'number' || target.grade >= 5) continue;
      const raised = disciplines.map((d, i) => (i === index ? { ...d, grade: (target.grade as number) + 1 } : d));
      const after = computeRating(base, { disciplines: raised, extra });
      expect(cmp(after.total, before.total)).toBeGreaterThanOrEqual(0);
      expect(cmp(after.academic, before.academic)).toBe(1);
    }
  });
});

describe('computeLimits', () => {
  it('rounds by the scheme and keeps special places inside the scholarship ones', () => {
    expect(computeLimits({ scholarshipPercent: 40, specialPercent: 10, rounding: 'HALF_UP' }, 44)).toEqual({ special: 4, scholarship: 18 });
    expect(computeLimits({ scholarshipPercent: 40, specialPercent: 10, rounding: 'CEILING' }, 41)).toEqual({ special: 5, scholarship: 17 });
    expect(computeLimits({ scholarshipPercent: 5, specialPercent: 5, rounding: 'CEILING' }, 3)).toEqual({ special: 1, scholarship: 1 });
  });
});

describe('schemeProblems', () => {
  const valid = CASES.scheme;
  const fields = (formula: Omit<RatingFormula, 'scaleMax'>) => schemeProblems(formula).map((p) => p.field);

  it('accepts the college defaults', () => {
    expect(schemeProblems(valid)).toEqual([]);
  });

  it('requires the academic part to be at least 90 % of the score', () => {
    const problems = schemeProblems({ ...valid, academicMax: 80, extraCap: 20 });
    expect(problems).toEqual([
      { field: 'academicMax', message: 'Успішність має давати щонайменше 90 % рейтингового бала: при максимумі 100 це не менше 90.' },
    ]);
    expect(fields({ ...valid, academicMax: 90, totalCap: 101 })).toEqual(['academicMax']);
    expect(fields({ ...valid, academicMax: 120 })).toEqual(['academicMax']);
  });

  it('checks caps, limits and the tie-break', () => {
    expect(fields({ ...valid, totalCap: 0, academicMax: 0, extraCap: -1 })).toEqual(['totalCap', 'academicMax', 'extraCap']);
    expect(fields({ ...valid, limits: { ...valid.limits, specialPercent: 45 } })).toEqual(['limits.specialPercent']);
    expect(fields({ ...valid, limits: { ...valid.limits, scholarshipPercent: 0, specialPercent: 0 } })).toEqual(['limits.scholarshipPercent']);
    expect(fields({ ...valid, limits: { ...valid.limits, specialPercent: Number.NaN } })).toEqual(['limits.specialPercent']);
    expect(fields({ ...valid, tieBreak: [] })).toEqual(['tieBreak']);
    expect(fields({ ...valid, tieBreak: ['ACADEMIC', 'ACADEMIC'] })).toEqual(['tieBreak']);
  });
});
