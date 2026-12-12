import { describe, expect, it } from 'vitest';
import type { GradeScale, StudentFunding } from '@/api/types';
import type { LimitRounding, RatingConversion, RatingScheme } from '@/api/rating';
import localCases from './rating-cases.json';
import {
  compareUuid,
  places,
  rankCandidates,
  schemeProblems,
  scoreCandidate,
  toFivePoint,
  type OutcomeKind,
  type RatingCandidate,
} from './calculator';
import { cmp, toFixed } from './decimal';
import { DEFAULT_SCHEME, DEFAULT_CONVERSION } from './defaults';

interface CaseFile {
  defaultScheme: Record<string, unknown>;
  conversion: RatingConversion;
  cases: Array<{
    name: string;
    scheme?: Record<string, unknown>;
    students: Array<{
      id: string;
      funding: StudentFunding;
      extraPoints: string;
      outcomes: Array<{ discipline: string; coefficient: string; kind: OutcomeKind; grade?: number; scale?: GradeScale }>;
    }>;
    expected: {
      limits: { base: number; scholarship: number; special: number; tieAtScholarshipLine: boolean; tieAtSpecialLine: boolean };
      rows: Array<{
        id: string;
        average: string | null;
        academic: string;
        extraApplied: string;
        total: string;
        place: number | null;
        tied: boolean;
        allotment: string;
        exclusions: string[];
      }>;
    };
  }>;
  limits: Array<{ name: string; base: number; scholarshipPercent: string; specialPercent: string; rounding: LimitRounding; scholarship: number; special: number }>;
}

/**
 * The shared fixture `testdata/rating-cases.json` (lane 1-7a; core `RatingCalculatorTest` reads the same file) when it
 * is in the tree, otherwise the web copy next to this test (identical at the time of writing).
 */
const shared = Object.values(import.meta.glob<CaseFile>('../../../../testdata/rating-cases.json', { eager: true, import: 'default' }));
const CASES: CaseFile = shared[0] ?? (localCases as unknown as CaseFile);

function deepMerge(base: Record<string, unknown>, overrides: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!overrides) return base;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(overrides)) {
    const current = out[key];
    out[key] =
      value && typeof value === 'object' && !Array.isArray(value) && current && typeof current === 'object' && !Array.isArray(current)
        ? deepMerge(current as Record<string, unknown>, value as Record<string, unknown>)
        : value;
  }
  return out;
}

/** The fixture writes amounts as strings (BigDecimal); the DTO carries JSON numbers. */
function schemeOf(raw: Record<string, unknown>): RatingScheme {
  const scheme = raw as unknown as RatingScheme & Record<string, unknown>;
  const num = (value: unknown) => Number(value);
  return {
    ...scheme,
    academicMax: num(scheme.academicMax),
    extraCap: num(scheme.extraCap),
    totalCap: num(scheme.totalCap),
    limits: { ...scheme.limits, scholarshipPercent: num(scheme.limits.scholarshipPercent), specialPercent: num(scheme.limits.specialPercent) },
  };
}

function candidatesOf(students: CaseFile['cases'][number]['students']): RatingCandidate[] {
  return students.map((student) => ({
    studentId: student.id,
    funding: student.funding,
    extraPoints: student.extraPoints,
    outcomes: student.outcomes.map((o) => ({ disciplineId: o.discipline, coefficient: o.coefficient, kind: o.kind, grade: o.grade ?? null, scale: o.scale ?? null })),
  }));
}

describe('rankCandidates agrees with the shared rating cases', () => {
  it('reads the fixture', () => {
    expect(CASES.cases.length).toBeGreaterThan(5);
  });

  it.each(CASES.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const scheme = schemeOf(deepMerge(CASES.defaultScheme, c.scheme));
    const ranking = rankCandidates(scheme, CASES.conversion, candidatesOf(c.students));
    expect(ranking.limits).toEqual(c.expected.limits);
    expect(
      ranking.rows.map((row) => ({
        id: row.score.studentId,
        average: row.score.average ? toFixed(row.score.average, 2) : null,
        academic: toFixed(row.score.academic, 2),
        extraApplied: toFixed(row.score.extraApplied, 2),
        total: toFixed(row.score.total, 2),
        place: row.place,
        tied: row.tied,
        allotment: row.allotment,
        exclusions: row.score.exclusions,
      })),
    ).toEqual(c.expected.rows);
  });

  it.each(CASES.limits.map((l) => [l.name, l] as const))('places: %s', (_name, l) => {
    expect(places(l.base, l.scholarshipPercent, l.rounding)).toBe(l.scholarship);
    expect(places(l.base, l.specialPercent, l.rounding)).toBe(l.special);
  });

  it('the page defaults are the fixture defaults', () => {
    expect(DEFAULT_SCHEME).toEqual(schemeOf(CASES.defaultScheme));
    expect(DEFAULT_CONVERSION).toEqual(CASES.conversion);
  });
});

describe('schemeProblems (core RatingScheme.problems)', () => {
  const valid = DEFAULT_SCHEME;
  const fields = (scheme: RatingScheme) => schemeProblems(scheme).map((p) => p.field);

  it('accepts the defaults', () => {
    expect(schemeProblems(valid)).toEqual([]);
  });

  it('refuses an academic part below 90 % of the reachable total with the share', () => {
    const problems = schemeProblems({ ...valid, academicMax: 80, extraCap: 20, totalCap: 100 });
    expect(problems).toEqual([
      {
        field: 'academicMax',
        message: 'Успішність має становити щонайменше 90% рейтингового бала, а зараз — 80%. Збільште бал успішності або зменште додаткові бали.',
      },
    ]);
  });

  it('counts the share from the reachable total, not the cap', () => {
    // 90 + 5 = 95 < 100: 90 / 95 = 94,7 % — fine
    expect(schemeProblems({ ...valid, extraCap: 5 })).toEqual([]);
    expect(schemeProblems({ ...valid, academicMax: 80, extraCap: 15, totalCap: 95 })[0]?.message).toContain('84,2%');
  });

  it('refuses a cap below the academic part', () => {
    expect(fields({ ...valid, totalCap: 80 })).toEqual(['totalCap']);
  });

  it('refuses amounts out of range or with three decimals', () => {
    expect(fields({ ...valid, academicMax: 0 })).toEqual(['academicMax']);
    expect(fields({ ...valid, extraCap: -1 })).toEqual(['extraCap']);
    expect(fields({ ...valid, totalCap: 1000.5 })).toEqual(['totalCap']);
    expect(fields({ ...valid, academicMax: 90.123 })).toEqual(['academicMax']);
    expect(fields({ ...valid, extraCap: Number.NaN })).toEqual(['extraCap']);
    expect(fields({ ...valid, extraCap: 0 })).toEqual([]);
  });

  it('refuses a special limit above the scholarship limit only when it is inside', () => {
    const limits = { ...valid.limits, specialPercent: 50 };
    expect(fields({ ...valid, limits })).toEqual(['limits.specialPercent']);
    expect(fields({ ...valid, limits: { ...limits, specialInsideScholarship: false } })).toEqual([]);
    expect(fields({ ...valid, limits: { ...valid.limits, scholarshipPercent: 101 } })).toEqual(['limits.scholarshipPercent']);
  });

  it('refuses no funding, repeated rules and bad decimals', () => {
    expect(fields({ ...valid, admission: { ...valid.admission, fundings: [] } })).toEqual(['admission.fundings']);
    expect(fields({ ...valid, admission: { ...valid.admission, fundings: ['CONTRACT', 'CONTRACT'] } })).toEqual(['admission.fundings']);
    expect(fields({ ...valid, tieBreak: ['ACADEMIC', 'ACADEMIC'] })).toEqual(['tieBreak']);
    expect(fields({ ...valid, tieBreak: [] })).toEqual([]);
    expect(fields({ ...valid, decimals: 5 })).toEqual(['decimals']);
    expect(fields({ ...valid, decimals: 1.5 })).toEqual(['decimals']);
  });
});

describe('scoring edge cases', () => {
  const student = (outcomes: RatingCandidate['outcomes'], extraPoints: number | string = 0): RatingCandidate => ({
    studentId: '00000000-0000-4000-8000-000000000001',
    funding: 'REGIONAL_ORDER',
    outcomes,
    extraPoints,
  });

  it('keeps the vision example exact: 0,6 and 0,4 give 4,4 and 79,2', () => {
    const score = scoreCandidate(DEFAULT_SCHEME, DEFAULT_CONVERSION, student([
      { disciplineId: 'a', coefficient: '0.6', kind: 'GRADE', grade: 5, scale: 'FIVE' },
      { disciplineId: 'b', coefficient: '0.4', kind: 'GRADE', grade: 4, scale: 'FIVE' },
      { disciplineId: 'c', coefficient: '0.6', kind: 'GRADE', grade: 5, scale: 'FIVE' },
      { disciplineId: 'd', coefficient: '0.4', kind: 'GRADE', grade: 3, scale: 'FIVE' },
    ]));
    expect(toFixed(score.average!, 12)).toBe('4.400000000000');
    expect(toFixed(score.academic, 12)).toBe('79.200000000000');
  });

  it('refuses an invalid formula, a repeated discipline and negative extra points', () => {
    expect(() => scoreCandidate({ ...DEFAULT_SCHEME, academicMax: 10 }, DEFAULT_CONVERSION, student([]))).toThrow(RangeError);
    const twice = [
      { disciplineId: 'a', coefficient: 1, kind: 'GRADE' as const, grade: 5, scale: 'FIVE' as const },
      { disciplineId: 'a', coefficient: 1, kind: 'GRADE' as const, grade: 4, scale: 'FIVE' as const },
    ];
    expect(() => scoreCandidate(DEFAULT_SCHEME, DEFAULT_CONVERSION, student(twice))).toThrow(/двічі/);
    expect(() => scoreCandidate(DEFAULT_SCHEME, DEFAULT_CONVERSION, student([], -1))).toThrow(RangeError);
    expect(() => rankCandidates(DEFAULT_SCHEME, DEFAULT_CONVERSION, [student([]), student([])])).toThrow(/двічі/);
  });

  it('converts 12- and 100-point grades by the table and refuses grades outside the scale', () => {
    expect(toFivePoint(DEFAULT_CONVERSION, 'TWELVE', 9)).toBe(4);
    expect(toFivePoint(DEFAULT_CONVERSION, 'TWELVE', 10)).toBe(5);
    expect(toFivePoint(DEFAULT_CONVERSION, 'HUNDRED', 0)).toBe(2);
    expect(toFivePoint(DEFAULT_CONVERSION, 'HUNDRED', 60)).toBe(3);
    expect(toFivePoint(DEFAULT_CONVERSION, 'FIVE', 4)).toBe(4);
    expect(() => toFivePoint(DEFAULT_CONVERSION, 'FIVE', 6)).toThrow(RangeError);
    expect(() => toFivePoint(DEFAULT_CONVERSION, 'TWELVE', 0)).toThrow(RangeError);
  });

  it('raising a grade never lowers the score', () => {
    for (let low = 1; low <= 5; low += 1) {
      for (let high = low; high <= 5; high += 1) {
        const at = (grade: number) =>
          scoreCandidate(DEFAULT_SCHEME, DEFAULT_CONVERSION, student([
            { disciplineId: 'a', coefficient: '0.6', kind: 'GRADE', grade, scale: 'FIVE' },
            { disciplineId: 'b', coefficient: '0.4', kind: 'GRADE', grade: 4, scale: 'FIVE' },
          ])).total;
        expect(cmp(at(high), at(low))).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('orders ids like java.util.UUID (signed halves)', () => {
    expect(compareUuid('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000002')).toBe(-1);
    // 0x8… is negative as a signed long, so it sorts before 0x7…
    expect(compareUuid('80000000-0000-4000-8000-000000000000', '70000000-0000-4000-8000-000000000000')).toBe(-1);
    expect(compareUuid('00000000-0000-4000-8000-000000000001', '00000000-0000-4000-8000-000000000001')).toBe(0);
  });
});
