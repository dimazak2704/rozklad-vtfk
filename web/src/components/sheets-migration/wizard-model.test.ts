import { describe, expect, it } from 'vitest';
import type { SheetsColumnDto, SheetsPreviewDto, SheetsStudentRowDto, SheetsTargetDto } from '@/api/sheets-migration';
import {
  assignTarget,
  columnTone,
  columnsSentence,
  effectiveColumns,
  needsLook,
  NO_OVERRIDES,
  overridesKey,
  previewGrid,
  rankedTargets,
  rowDecision,
  skippedLines,
  studentSections,
  targetLabel,
  toRequestOverrides,
  writesSentence,
  type WizardOverrides,
} from './wizard-model';

const T1 = 't1';
const T2 = 't2';
const T3 = 't3';
const KP = 'kp';

const targets: SheetsTargetDto[] = [
  { id: T1, kind: 'LESSON', subgroup: 0, date: '2026-09-24', pair: 2, lessonKind: 'LECTURE', title: null, writable: true },
  { id: T2, kind: 'LESSON', subgroup: 0, date: '2026-10-01', pair: 1, lessonKind: 'PRACTICE', title: null, writable: true },
  { id: T3, kind: 'LESSON', subgroup: 1, date: '2026-10-08', pair: 3, lessonKind: 'LAB', title: null, writable: true },
  { id: KP, kind: 'CONTROL_PERIOD', subgroup: 0, date: '2026-10-31', pair: null, lessonKind: null, title: 'КП1', writable: true },
  { id: 'hidden', kind: 'LESSON', subgroup: 0, date: '2026-09-25', pair: 1, lessonKind: 'LECTURE', title: null, writable: false },
];

function column(over: Partial<SheetsColumnDto> & Pick<SheetsColumnDto, 'index'>): SheetsColumnDto {
  return {
    letter: String.fromCharCode(65 + over.index),
    header: '24.вер.',
    kind: 'LESSON',
    status: 'RULES',
    targetColumnId: T1,
    sheetDate: '2026-09-24',
    date: '2026-09-24',
    pair: 2,
    confidence: 0.95,
    note: null,
    filled: 20,
    writes: 18,
    ...over,
  };
}

const columns: SheetsColumnDto[] = [
  column({ index: 0, header: '№', kind: 'NUMBER', status: 'SKIPPED', targetColumnId: null, filled: 0 }),
  column({ index: 2 }),
  column({ index: 3, header: '30.09', status: 'TIMETABLE', targetColumnId: T2, sheetDate: '2026-09-30', date: '2026-10-01', pair: 1, confidence: 0.84 }),
  column({ index: 4, header: 'Пр.6', status: 'AI', targetColumnId: T3, sheetDate: null, date: '2026-10-08', pair: 3, confidence: 0.62 }),
  column({ index: 5, header: 'Л.р.?', status: 'UNRESOLVED', targetColumnId: null, sheetDate: null, date: null, pair: null, confidence: 0 }),
  column({ index: 6, header: 'КП1', kind: 'CONTROL_PERIOD', status: 'SKIPPED', targetColumnId: KP, sheetDate: null, date: null, pair: null }),
];

function row(over: Partial<SheetsStudentRowDto> & Pick<SheetsStudentRowDto, 'row'>): SheetsStudentRowDto {
  return { name: 'Мельник Тарас', match: 'EXACT', studentId: `s${over.row}`, candidates: [], similarity: 1, mergedInto: null, needsConfirmation: false, ...over };
}

const students: SheetsStudentRowDto[] = [
  row({ row: 4 }),
  row({ row: 5, name: 'Коваль О.', match: 'NORMALISED' }),
  row({ row: 6, name: 'Бондра Іра', match: 'FUZZY', needsConfirmation: true, similarity: 0.86 }),
  row({ row: 7, name: 'Олійник Марта', match: 'NONE', studentId: null, candidates: ['s4'] }),
  row({ row: 8, mergedInto: 5, studentId: 's5' }),
];
const roster = [
  { id: 's4', name: 'Мельник Тарас Олегович' },
  { id: 's5', name: 'Коваль Олена Петрівна' },
  { id: 's6', name: 'Бондар Ірина Василівна' },
  { id: 's9', name: 'Ткач Андрій Іванович' },
];

const withColumns = (entries: Array<[number, string | null]>): WizardOverrides => ({ columns: new Map(entries), students: new Map() });

describe('column tone', () => {
  it('reads every status as a word', () => {
    expect(columns.map(columnTone)).toEqual(['skipped', 'sure', 'moved', 'check', 'missing', 'skipped']);
    expect(columnTone(column({ index: 9, status: 'MANUAL' }))).toBe('manual');
    // a shifted column below the threshold asks to be checked rather than calling itself «moved»
    expect(columnTone(column({ index: 9, status: 'TIMETABLE', confidence: 0.5 }))).toBe('check');
    expect(columns.filter(needsLook).map((c) => c.index)).toEqual([4, 5]);
  });

  it('says how many columns are placed and how many to check', () => {
    expect(columnsSentence(columns)).toBe('Розставили 3 з 5\u00a0стовпців з оцінками. 2 варто перевірити: натисніть на стовпець, щоб вибрати пару.');
    expect(columnsSentence(columns.slice(0, 3))).toBe('Розставили 2 з 2\u00a0стовпців з оцінками. Усе на своїх місцях — можна йти далі.');
  });
});

describe('overrides', () => {
  it('apply at once: a target makes the column MANUAL, null leaves it out', () => {
    const eff = effectiveColumns(columns, targets, withColumns([[5, 'hidden'], [2, null]]));
    expect(eff.find((c) => c.index === 5)).toMatchObject({ status: 'MANUAL', targetColumnId: 'hidden', date: '2026-09-25', pair: 1, confidence: 1 });
    expect(eff.find((c) => c.index === 2)).toMatchObject({ status: 'SKIPPED', targetColumnId: null });
    expect(effectiveColumns(columns, targets, NO_OVERRIDES)).toEqual(columns);
  });

  it('a gradebook column takes one sheet column: the old holder is left out and named', () => {
    const { overrides, displaced } = assignTarget(NO_OVERRIDES, columns, targets, 5, T2);
    expect(displaced).toBe('D');
    expect([...overrides.columns]).toEqual([
      [5, T2],
      [3, null],
    ]);
    const free = assignTarget(NO_OVERRIDES, columns, targets, 5, KP);
    // the КП column is only suggested (SKIPPED), so nobody holds it
    expect(free.displaced).toBeNull();
    expect(assignTarget(NO_OVERRIDES, columns, targets, 2, null).displaced).toBeNull();
  });

  it('serialise for the request and key the last check', () => {
    const overrides: WizardOverrides = { columns: new Map([[5, T2]]), students: new Map([[6, 's6'], [7, null]]) };
    expect(toRequestOverrides(overrides)).toEqual({
      columns: [{ index: 5, targetColumnId: T2 }],
      students: [
        { row: 6, studentId: 's6' },
        { row: 7, studentId: null },
      ],
    });
    const reordered: WizardOverrides = { columns: new Map([[5, T2]]), students: new Map([[7, null], [6, 's6']]) };
    expect(overridesKey(reordered, false)).toBe(overridesKey(overrides, false));
    expect(overridesKey(overrides, true)).not.toBe(overridesKey(overrides, false));
  });
});

describe('targets', () => {
  it('labels lessons and own columns', () => {
    expect(targetLabel(targets[0] as SheetsTargetDto)).toBe('Чт, 24.09 · 2 пара');
    expect(targetLabel(targets[2] as SheetsTargetDto)).toBe('Чт, 08.10 · 3 пара · 1 п/г');
    expect(targetLabel(targets[3] as SheetsTargetDto)).toBe('КП1 · 31.10');
    expect(targetLabel({ kind: 'MODULE', date: null, pair: null, title: null, subgroup: 0 })).toBe('Модуль');
  });

  it('ranks writable targets by distance to the sheet date; КП columns first for a КП header', () => {
    const ranked = rankedTargets(targets, { sheetDate: '2026-09-30', date: null, kind: 'LESSON' });
    expect(ranked.map((t) => t.id)).toEqual([T2, T1, T3, KP]);
    expect(rankedTargets(targets, { sheetDate: null, date: null, kind: 'CONTROL_PERIOD' })[0]?.id).toBe(KP);
    // no date at all: journal order
    expect(rankedTargets(targets, { sheetDate: null, date: null, kind: 'LAB' }).map((t) => t.id)).toEqual([T1, T2, T3, KP]);
  });
});

describe('students', () => {
  it('decides every row with the teacher’s changes', () => {
    const none: WizardOverrides = NO_OVERRIDES;
    expect(students.map((r) => rowDecision(r, none).decision)).toEqual(['sure', 'sure', 'confirm', 'missing', 'merged']);
    const decided: WizardOverrides = { columns: new Map(), students: new Map([[6, 's6'], [7, null], [4, 's9']]) };
    expect(rowDecision(students[2] as SheetsStudentRowDto, decided)).toEqual({ decision: 'chosen', studentId: 's6' });
    expect(rowDecision(students[3] as SheetsStudentRowDto, decided)).toEqual({ decision: 'skipped', studentId: null });
    expect(rowDecision(row({ row: 9, match: 'SKIPPED', studentId: null }), none).decision).toBe('skipped');
  });

  it('splits rows into attention, sure and merged, and finds roster students missing from the sheet', () => {
    const open = studentSections({ students, roster }, NO_OVERRIDES);
    expect(open.attention.map((r) => r.row)).toEqual([6, 7]);
    expect(open.sure.map((r) => r.row)).toEqual([4, 5]);
    expect(open.merged.map((r) => r.row)).toEqual([8]);
    expect(open.open).toBe(1);
    // the fuzzy suggestion does not count as used until confirmed
    expect(open.absent.map((s) => s.id)).toEqual(['s6', 's9']);

    const decided = studentSections({ students, roster }, { columns: new Map(), students: new Map([[6, 's6'], [4, 's9']]) });
    expect(decided.open).toBe(0);
    // a row changed by hand stays in the attention list so it can change again
    expect(decided.attention.map((r) => r.row)).toEqual([4, 6, 7]);
    expect(decided.absent.map((s) => s.id)).toEqual(['s4']);
  });
});

describe('preview grid and sentences', () => {
  it('keeps placed columns with cells in journal order and rows with cells', () => {
    const preview: Pick<SheetsPreviewDto, 'columns' | 'students' | 'cells' | 'roster'> = {
      columns,
      students,
      roster,
      cells: [
        { row: 5, index: 4, value: '5', state: 'NEW' },
        { row: 4, index: 2, value: 'н', state: 'SAME' },
        { row: 4, index: 3, value: '4', state: 'KEPT' },
        { row: 7, index: 5, value: '3', state: 'SKIPPED' },
      ],
    };
    const grid = previewGrid(preview);
    expect(grid.columns.map((c) => c.index)).toEqual([2, 3, 4]);
    expect(grid.rows).toEqual([
      { row: 4, name: 'Мельник Тарас', studentName: 'Мельник Тарас Олегович' },
      { row: 5, name: 'Коваль О.', studentName: 'Коваль Олена Петрівна' },
      { row: 7, name: 'Олійник Марта', studentName: null },
    ]);
    expect(grid.cell(4, 3)?.state).toBe('KEPT');
    expect(grid.cell(5, 2)).toBeUndefined();
  });

  it('writes the totals as a sentence', () => {
    expect(writesSentence({ writes: 0, grades: 0, marks: 0, overwrites: 0 })).toBe('Нічого переносити: усе вже є в журналі або пропущено.');
    expect(writesSentence({ writes: 23, grades: 21, marks: 2, overwrites: 0 })).toBe('Перенесемо 21 оцінку і 2 позначки.');
    expect(writesSentence({ writes: 5, grades: 5, marks: 0, overwrites: 1 })).toBe('Перенесемо 5 оцінок, 1 з них замінить наявні.');
    expect(skippedLines({ KEPT_EXISTING: 3, INVALID: 1, ODD: 2, UNCHANGED: 0 })).toEqual([
      '3 клітинки мають у журналі інші значення',
      '2 клітинки пропущено',
      '1 клітинка має значення, якого журнал не знає',
    ]);
  });
});

describe('when', () => {
  it('writes an instant in Kyiv time', async () => {
    const { whenText } = await import('./wizard-model');
    expect(whenText('2026-12-12T16:20:00Z')).toBe('12.12.2026 о 18:20');
    // past midnight in Kyiv, still the previous day in UTC
    expect(whenText('2026-12-12T22:30:00Z')).toBe('13.12.2026 о 00:30');
  });
});
