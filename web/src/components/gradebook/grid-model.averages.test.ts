// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { GradebookColumnDto, GradebookMarkDto, Uuid } from '@/api/types';
import { NOT_CERTIFIED_MARK_ID, rowSummary, type SummaryCell } from './grid-model';

/*
 * The shared fixture of row summaries (testdata/journal-averages.json): core `GradeAverages` runs the same cases,
 * so the web grid and the server can never disagree about a student's average (ROADMAP 1-1b).
 */

// the fixture is read as text: src has no node types, so fs is imported dynamically (as in robots.test.ts)
const fsModule = 'node:fs';
const { readFileSync } = (await import(/* @vite-ignore */ fsModule)) as {
  readFileSync: (path: URL, encoding: 'utf8') => string;
};

interface FixtureMark {
  id: Uuid;
  code: string;
  averageMode: GradebookMarkDto['averageMode'];
  numericValue: string | null;
}

interface FixtureCell {
  grade?: number;
  mark?: string;
  comment?: string;
  countsInAverage?: boolean;
  kind?: GradebookColumnDto['kind'];
  state?: GradebookColumnDto['state'];
  date?: string;
  position?: number;
}

interface FixtureCase {
  name: string;
  cells: FixtureCell[];
  expected: { average: string | null; gradedCount: number; lastControlPeriod: string | null; twos: number; notCertified: number };
}

interface Fixture {
  notCertifiedMarkId: Uuid;
  unsatisfactoryMax: number;
  marks: Record<string, FixtureMark>;
  cases: FixtureCase[];
}

const fixture = JSON.parse(readFileSync(new URL('../../../../testdata/journal-averages.json', import.meta.url), 'utf8')) as Fixture;

const marks = new Map<Uuid, Pick<GradebookMarkDto, 'averageMode' | 'numericValue'>>(
  Object.values(fixture.marks).map((mark) => [mark.id, { averageMode: mark.averageMode, numericValue: mark.numericValue === null ? null : Number(mark.numericValue) }]),
);

function cellOf(cell: FixtureCell, index: number): SummaryCell {
  const markId = cell.mark ? fixture.marks[cell.mark]?.id : undefined;
  if (cell.mark && !markId) throw new Error(`unknown mark ${cell.mark} in the fixture`);
  const empty = cell.grade === undefined && !markId;
  return {
    column: {
      kind: cell.kind ?? 'LESSON',
      state: cell.state ?? 'ACTIVE',
      countsInAverage: cell.countsInAverage ?? true,
      date: cell.date ?? `2026-09-${String(index + 1).padStart(2, '0')}`,
      position: cell.position ?? 1,
    },
    // a comment or a label alone is an entry without a grade and a mark
    entry: empty && cell.comment === undefined ? undefined : { grade: cell.grade ?? null, markId: markId ?? null },
  };
}

describe('rowSummary against testdata/journal-averages.json', () => {
  it('uses the same builtin «на» mark as the fixture', () => {
    expect(NOT_CERTIFIED_MARK_ID).toBe(fixture.notCertifiedMarkId);
  });

  it('has cases to check', () => {
    expect(fixture.cases.length).toBeGreaterThan(10);
  });

  it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, testCase) => {
    const summary = rowSummary(testCase.cells.map(cellOf), marks, fixture.unsatisfactoryMax);
    expect({
      average: summary.average === null ? null : summary.average.toFixed(2),
      gradedCount: summary.gradedCount,
      // the fixture writes numbers as decimal strings, as core serialises BigDecimal
      lastControlPeriod: summary.lastControlPeriod === null ? null : String(summary.lastControlPeriod),
      twos: summary.twos,
      notCertified: summary.notCertified,
    }).toEqual(testCase.expected);
  });
});
