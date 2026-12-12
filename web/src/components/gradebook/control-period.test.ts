import { describe, expect, it } from 'vitest';
import { entryKey } from '@/api/gradebook';
import type { GradebookColumnDto, GradebookControlPeriodRef, GradebookEntryDto, GradebookMarkDto, Uuid } from '@/api/types';
import {
  breakdownText,
  byRosterOrder,
  computeControlPeriod,
  controlCell,
  controlCellText,
  controlPeriodSpans,
  defaultRules,
  exclusionOf,
  formatAverage,
  formatControlValue,
  overrideText,
  parseRange,
  periodText,
  rulesProblem,
  rangeColumns,
  rulesOf,
  sameRules,
  sourceColumns,
  sourceLabel,
  switchMode,
  toggleSource,
  type ControlPeriodRules,
  type PeriodBounds,
} from './control-period';

const STUDENT = 'student-1';
const ABSENT = 'mark-absent';
const NOT_CERTIFIED = 'mark-na';
const HALF = 'mark-half';
const marks = new Map<Uuid, Pick<GradebookMarkDto, 'averageMode' | 'numericValue'>>([
  [ABSENT, { averageMode: 'IGNORE', numericValue: null }],
  [NOT_CERTIFIED, { averageMode: 'ZERO', numericValue: null }],
  [HALF, { averageMode: 'VALUE', numericValue: 3.5 }],
]);

type Column = Pick<GradebookColumnDto, 'id' | 'kind' | 'state' | 'date' | 'countsInAverage' | 'pair' | 'title' | 'shortTitle' | 'position'>;

function column(id: string, date: string, patch: Partial<Column> = {}): Column {
  return { id, kind: 'LESSON', state: 'ACTIVE', date, countsInAverage: true, pair: 2, title: null, shortTitle: null, position: 2, ...patch };
}

type Entry = Pick<GradebookEntryDto, 'grade' | 'markId' | 'overrideReason'>;
const entry = (grade: number | null, markId: Uuid | null = null, overrideReason: string | null = null): Entry => ({ grade, markId, overrideReason });

function entriesOf(cells: Record<string, Entry>): Map<string, Entry> {
  return new Map(Object.entries(cells).map(([columnId, value]) => [entryKey(columnId, STUDENT), value]));
}

const period: PeriodBounds = { startsOn: '2026-09-01', endsOn: '2026-10-31' };
const rules = (patch: Partial<ControlPeriodRules> = {}): ControlPeriodRules => ({ ...defaultRules(), ...patch });

describe('computeControlPeriod (ControlPeriodCalculator in core)', () => {
  const sources = [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }];

  it('averages the grades and rounds half up: «4 = (5+4+3+4)/4 = 4,0 → 4»', () => {
    const result = computeControlPeriod({ rules: rules(), sources, studentId: STUDENT, entries: entriesOf({ a: entry(5), b: entry(4), c: entry(3), d: entry(4) }), marks });
    expect(result).toMatchObject({ status: 'COMPUTED', value: 4, computed: 4, average: 4 });
    expect(breakdownText(result, rules())).toBe('4 = (5+4+3+4)/4 = 4,0 → 4');
  });

  it('rounds 4,5 half up to 5, floor to 4, ceil of 4,25 to 5', () => {
    const half = entriesOf({ a: entry(5), b: entry(4) });
    expect(computeControlPeriod({ rules: rules(), sources, studentId: STUDENT, entries: half, marks }).value).toBe(5);
    expect(computeControlPeriod({ rules: rules({ rounding: 'FLOOR' }), sources, studentId: STUDENT, entries: half, marks }).value).toBe(4);
    const quarter = entriesOf({ a: entry(5), b: entry(4), c: entry(4), d: entry(4) });
    expect(computeControlPeriod({ rules: rules({ rounding: 'CEIL' }), sources, studentId: STUDENT, entries: quarter, marks }).value).toBe(5);
  });

  it('keeps one decimal when asked', () => {
    const result = computeControlPeriod({ rules: rules({ decimals: 1 }), sources, studentId: STUDENT, entries: entriesOf({ a: entry(5), b: entry(4), c: entry(4) }), marks });
    expect(result.value).toBe(4.3);
    expect(breakdownText(result, rules({ decimals: 1 }))).toBe('4,3 = (5+4+4)/3 = 4,33 → 4,3');
  });

  it('counts marks by their mode and names what it skipped', () => {
    const result = computeControlPeriod({
      rules: rules(),
      sources,
      studentId: STUDENT,
      entries: entriesOf({ a: entry(null, ABSENT), b: entry(null, NOT_CERTIFIED), c: entry(null, HALF), d: entry(null) }),
      marks,
    });
    expect(result.used).toEqual([
      { columnId: 'b', value: 0 },
      { columnId: 'c', value: 3.5 },
    ]);
    expect(result.skipped).toEqual([
      { columnId: 'a', reason: 'MARK_IGNORED' },
      { columnId: 'd', reason: 'NO_VALUE' },
    ]);
    expect(breakdownText(result, rules())).toBe('2 = (0+3,5)/2 = 1,75 → 2');
  });

  it('gives «н/а» below the minimum and nothing without grades', () => {
    const few = computeControlPeriod({ rules: rules({ minGrades: 2 }), sources, studentId: STUDENT, entries: entriesOf({ a: entry(5) }), marks });
    expect(few).toMatchObject({ status: 'TOO_FEW_GRADES', value: null, computed: null, average: 5 });
    expect(breakdownText(few, rules({ minGrades: 2 }))).toBe('н/а — замало оцінок: 1 з 2');
    const none = computeControlPeriod({ rules: rules(), sources, studentId: STUDENT, entries: entriesOf({ a: entry(null, ABSENT) }), marks });
    expect(none).toMatchObject({ status: 'NO_GRADES', value: null, average: null });
    expect(breakdownText(none, rules())).toBe('оцінок у періоді немає');
  });

  it('lets an override win and keeps the computed value under it', () => {
    const result = computeControlPeriod({
      rules: rules(),
      sources,
      studentId: STUDENT,
      entries: entriesOf({ a: entry(3), b: entry(4) }),
      marks,
      override: { grade: 5, reason: 'Перездав модуль' },
    });
    expect(result).toMatchObject({ status: 'OVERRIDDEN', value: 5, computed: 4 });
    expect(overrideText(result)).toBe('Своє значення 5 замість 4: Перездав модуль');
  });

  it('reads a single grade as «5 = 5 → 5»', () => {
    const result = computeControlPeriod({ rules: rules(), sources, studentId: STUDENT, entries: entriesOf({ a: entry(5) }), marks });
    expect(breakdownText(result, rules())).toBe('5 = 5 → 5');
  });
});

describe('sources of a control period', () => {
  const lesson = column('lesson', '2026-10-01');
  const early = column('early', '2026-08-20');
  const late = column('late', '2026-11-05');
  const module = column('module', '2026-10-20', { kind: 'MODULE' });
  const silent = column('silent', '2026-10-02', { countsInAverage: false });
  const hidden = column('hidden', '2026-10-03', { state: 'HIDDEN' });
  const kp = column('kp', '2026-10-31', { kind: 'CONTROL_PERIOD' });
  const all = [lesson, early, late, module, silent, hidden, kp];

  it('explains every excluded column in the order core checks', () => {
    const r = rules({ includeKinds: ['LESSON'] });
    expect(exclusionOf(r, period, lesson)).toBeNull();
    expect(exclusionOf(r, period, early)).toBe('OUTSIDE_PERIOD');
    expect(exclusionOf(r, period, late)).toBe('OUTSIDE_PERIOD');
    expect(exclusionOf(r, period, module)).toBe('KIND_EXCLUDED');
    expect(exclusionOf(r, period, silent)).toBe('NOT_COUNTED');
    expect(exclusionOf(r, period, hidden)).toBe('HIDDEN');
    expect(exclusionOf(r, period, kp)).toBe('CONTROL_PERIOD');
  });

  it('keeps a manual correction only while it changes something', () => {
    const off = toggleSource(rules(), period, lesson, false);
    expect(off.marked).toEqual([{ columnId: 'lesson', included: false }]);
    expect(exclusionOf(off, period, lesson)).toBe('UNTICKED');
    expect(toggleSource(off, period, lesson, true).marked).toEqual([]);
    const outside = toggleSource(rules(), period, late, true);
    expect(outside.marked).toEqual([{ columnId: 'late', included: true }]);
    expect(sourceColumns(outside, period, all).map((c) => c.id)).toEqual(['lesson', 'late', 'module']);
  });

  it('switches to an explicit list that starts with what was counted, and back without corrections', () => {
    const explicit = switchMode(rules(), period, all, 'EXPLICIT');
    expect(explicit.marked.map((m) => m.columnId)).toEqual(['lesson', 'module']);
    expect(exclusionOf(explicit, period, late)).toBe('NOT_TICKED');
    const fewer = toggleSource(explicit, period, module, false);
    expect(sourceColumns(fewer, period, all).map((c) => c.id)).toEqual(['lesson']);
    expect(switchMode(fewer, period, all, 'PERIOD_AUTO')).toMatchObject({ mode: 'PERIOD_AUTO', marked: [] });
  });

  it('refuses rules that would count nothing, as core does with 400', () => {
    expect(rulesProblem(rules())).toBeNull();
    expect(rulesProblem(rules({ includeKinds: [] }))).toMatch(/хоча б один вид/);
    expect(rulesProblem(rules({ mode: 'EXPLICIT', marked: [{ columnId: 'a', included: false }] }))).toMatch(/хоча б один стовпець/);
    expect(rulesProblem(rules({ mode: 'EXPLICIT', marked: [{ columnId: 'a', included: true }] }))).toBeNull();
  });

  it('reads the rules of a computation and compares them regardless of order', () => {
    const fromServer = rulesOf({
      mode: 'PERIOD_AUTO',
      includeKinds: ['MODULE', 'LESSON'],
      rounding: 'FLOOR',
      decimals: 0,
      minGrades: 2,
      columns: [
        { id: 'a', ticked: true },
        { id: 'b', ticked: null },
        { id: 'c', ticked: false },
      ] as never,
    });
    expect(fromServer.marked).toEqual([
      { columnId: 'a', included: true },
      { columnId: 'c', included: false },
    ]);
    expect(sameRules(fromServer, { ...fromServer, includeKinds: ['LESSON', 'MODULE'], marked: [...fromServer.marked].reverse() })).toBe(true);
    expect(sameRules(fromServer, { ...fromServer, minGrades: 3 })).toBe(false);
  });
});

describe('periods and the range filter', () => {
  const kp1 = { ...column('kp1', '2026-10-31', { kind: 'CONTROL_PERIOD', shortTitle: 'КП1', position: 200 }) } as GradebookColumnDto;
  const kp2 = { ...column('kp2', '2026-12-20', { kind: 'CONTROL_PERIOD', shortTitle: 'КП2', position: 200 }) } as GradebookColumnDto;
  const sept = column('sept', '2026-09-10') as GradebookColumnDto;
  const nov = column('nov', '2026-11-10') as GradebookColumnDto;
  const columns = [sept, kp1, nov, kp2];

  it('builds periods from the column dates when the calendar gave nothing', () => {
    const spans = controlPeriodSpans(columns);
    expect(spans.map((s) => [s.id, s.label, s.from, s.to])).toEqual([
      ['kp1', 'КП1', null, '2026-10-31'],
      ['kp2', 'КП2', '2026-11-01', '2026-12-20'],
    ]);
  });

  it('takes bounds and ids from the calendar refs', () => {
    const ref: GradebookControlPeriodRef = {
      columnId: 'kp2',
      number: 2,
      title: 'Контрольний період 2',
      periodTitle: 'Контрольний період 2',
      startsOn: '2026-11-03',
      endsOn: '2026-12-25',
      detached: false,
      range: 'kp2',
    };
    const [, second] = controlPeriodSpans(columns, [ref]);
    expect(second).toMatchObject({ id: 'kp2', label: 'КП2', from: '2026-11-03', to: '2026-12-25', ref });
  });

  it('keeps the period columns and its own КП, falls back to the whole semester for an unknown range', () => {
    const spans = controlPeriodSpans(columns);
    expect(rangeColumns(columns, parseRange('kp1', spans)).map((c) => c.id)).toEqual(['sept', 'kp1']);
    expect(rangeColumns(columns, parseRange('kp2', spans)).map((c) => c.id)).toEqual(['nov', 'kp2']);
    expect(parseRange('kp9', spans)).toBeNull();
    expect(rangeColumns(columns, parseRange(null, spans))).toHaveLength(4);
  });
});

describe('the КП cell and words', () => {
  it('shows an override over the computation, «н/а» for too few, nothing for no grades', () => {
    const derived = { columnId: 'kp', studentId: STUDENT, value: 4, status: 'COMPUTED' as const, overridden: false, reason: null };
    expect(controlCellText(controlCell(undefined, derived))).toBe('4');
    const own = controlCell({ grade: 5, overrideReason: 'Перездав' }, derived);
    expect(own).toMatchObject({ value: 5, overridden: true, reason: 'Перездав' });
    expect(controlCellText(controlCell(undefined, { ...derived, value: null, status: 'TOO_FEW_GRADES' }))).toBe('н/а');
    expect(controlCellText(controlCell(undefined, { ...derived, value: null, status: 'NO_GRADES' }))).toBe('');
    expect(controlCellText(controlCell(undefined, { ...derived, value: 4.5 }))).toBe('4,5');
    // an older server without derived values: the stored grade is shown as is
    expect(controlCell({ grade: 3, overrideReason: null }, undefined)).toMatchObject({ value: 3, known: false });
  });

  it('formats numbers the Ukrainian way', () => {
    expect(formatAverage(4)).toBe('4,0');
    expect(formatAverage(4.5)).toBe('4,5');
    expect(formatAverage(4.33)).toBe('4,33');
    expect(formatControlValue(4)).toBe('4');
    expect(formatControlValue(4, 1)).toBe('4,0');
    expect(periodText('2026-09-01', '2026-10-31')).toBe('1.09–31.10');
    expect(periodText(null, '2026-10-31')).toBe('до 31.10');
  });

  it('names a source column by date and pair, or by its own title', () => {
    expect(sourceLabel(column('x', '2026-09-12'))).toBe('12.09 пара 2');
    expect(sourceLabel({ ...column('x', '2026-09-12'), subgroupNumber: 1 })).toBe('12.09 пара 2, пг1');
    expect(sourceLabel(column('m', '2026-10-20', { kind: 'MODULE', shortTitle: 'М1' }))).toBe('М1 (20.10)');
  });
});

describe('the КП dialog list', () => {
  it('follows the rows of the gradebook, not the server order by id; strangers go last', () => {
    const roster = [{ student: { id: 'c' } }, { student: { id: 'a' } }, { student: { id: 'b' } }];
    const students = [{ studentId: 'a' }, { studentId: 'b' }, { studentId: 'x' }, { studentId: 'c' }];
    expect(byRosterOrder(students, roster).map((s) => s.studentId)).toEqual(['c', 'a', 'b', 'x']);
  });
});
