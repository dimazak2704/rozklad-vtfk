import { describe, expect, it } from 'vitest';
import { entryKey } from '@/api/gradebook';
import type { ControlPeriodRounding, ControlPeriodSourceKind, ControlPeriodSourceMode, GradebookColumnDto, GradebookEntryDto, GradebookMarkDto, Uuid } from '@/api/types';
// the table as text through Vite (src has no node types; this suite needs jsdom for the api module)
import fixtureText from '../../../../testdata/control-periods.json?raw';
import { computeControlPeriod, sourceColumns, type ControlPeriodRules } from './control-period';

/*
 * The shared table of КП rules (testdata/control-periods.json, written by lane 1-1a for core
 * ControlPeriodCalculatorTest): the live preview of the КП dialog must give the very value the server will store.
 */


interface FixtureCell {
  grade?: number;
  mark?: string;
  comment?: boolean;
}

interface FixtureCase {
  name: string;
  settings?: Partial<{
    mode: ControlPeriodSourceMode;
    includeKinds: ControlPeriodSourceKind[];
    rounding: ControlPeriodRounding;
    decimals: number;
    minGrades: number;
    marked: Record<string, boolean>;
  }>;
  cells: Record<string, FixtureCell>;
  override?: { grade: number; reason: string };
  expected: {
    status: string;
    value: string | null;
    computed: string | null;
    average: string | null;
    used: string[];
    skipped: Record<string, string>;
  };
}

interface Fixture {
  period: { startsOn: string; endsOn: string };
  defaults: Omit<ControlPeriodRules, 'marked'>;
  marks: Record<string, { code: string; averageMode: GradebookMarkDto['averageMode']; numericValue: string | null }>;
  columns: Array<Pick<GradebookColumnDto, 'id' | 'kind' | 'state' | 'date' | 'countsInAverage'>>;
  cases: FixtureCase[];
}

const fixture = JSON.parse(fixtureText) as Fixture;
const STUDENT = 'student';

const marks = new Map<Uuid, Pick<GradebookMarkDto, 'averageMode' | 'numericValue'>>(
  Object.entries(fixture.marks).map(([id, mark]) => [id, { averageMode: mark.averageMode, numericValue: mark.numericValue === null ? null : Number(mark.numericValue) }]),
);

/** «4», «4.3», «4.00»: a number as the fixture writes it (core BigDecimal). */
const asText = (value: number | null, decimals: number): string | null => (value === null ? null : value.toFixed(decimals));

describe('computeControlPeriod against testdata/control-periods.json', () => {
  it('has the table of 1-1a', () => {
    expect(fixture.cases.length).toBeGreaterThanOrEqual(20);
  });

  it.each(fixture.cases.map((c) => [c.name, c] as const))('%s', (_name, testCase) => {
    const settings = testCase.settings ?? {};
    const rules: ControlPeriodRules = {
      ...fixture.defaults,
      ...settings,
      includeKinds: [...(settings.includeKinds ?? fixture.defaults.includeKinds)],
      marked: Object.entries(settings.marked ?? {}).map(([columnId, included]) => ({ columnId, included })),
    };
    const entries = new Map<string, Pick<GradebookEntryDto, 'grade' | 'markId' | 'overrideReason'>>(
      Object.entries(testCase.cells).map(([columnId, cell]) => [entryKey(columnId, STUDENT), { grade: cell.grade ?? null, markId: cell.mark ?? null, overrideReason: null }]),
    );
    const sources = sourceColumns(rules, fixture.period, fixture.columns);
    const result = computeControlPeriod({ rules, sources, studentId: STUDENT, entries, marks, override: testCase.override ?? null });
    expect({
      status: result.status,
      value: asText(result.value, rules.decimals),
      computed: asText(result.computed, rules.decimals),
      average: asText(result.average, 2),
      used: result.used.map((part) => part.columnId),
      skipped: Object.fromEntries(result.skipped.map((part) => [part.columnId, part.reason])),
    }).toEqual(testCase.expected);
  });
});
