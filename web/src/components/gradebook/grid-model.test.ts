import { describe, expect, it } from 'vitest';
import type { GradebookLabelDto, GradebookSummaryDto } from '@/api/types';
import { TEST_MARK_ABSENT, TEST_MARK_LATE, testColumn, testEntry, testGradebook, testStudent } from '@/test/gradebook';
import {
  cellAriaLabel,
  cellScope,
  cellText,
  columnLabel,
  gridColumns,
  gridStudents,
  groupGradebooks,
  initialColumn,
  isFutureColumn,
  legendOf,
  nextPosition,
  parseSubgroupFilter,
  studentLabelIds,
  subgroupOn,
} from './grid-model';

const marks = new Map([TEST_MARK_ABSENT, TEST_MARK_LATE].map((m) => [m.id, m]));
const label: GradebookLabelDto = {
  id: 'label-made-up',
  scope: 'TEACHER',
  target: 'CELL',
  name: 'Відпрацьовано',
  meaning: 'Пропуск відпрацьовано',
  colorToken: 'add',
  active: true,
  position: 10,
  version: 0,
};
const labels = new Map([[label.id, label]]);

describe('фільтр підгрупи', () => {
  const split = testStudent(0, { subgroups: [{ number: 1, validFrom: '2026-09-01', validTo: '2026-10-31' }, { number: 2, validFrom: '2026-11-01', validTo: null }] });

  it('підгрупа студента на дату — з періоду, що її покриває; поза періодами — null', () => {
    expect(subgroupOn(split.subgroups, '2026-10-31')).toBe(1);
    expect(subgroupOn(split.subgroups, '2026-11-01')).toBe(2);
    expect(subgroupOn(split.subgroups, '2026-08-31')).toBeNull();
    expect(subgroupOn([], '2026-10-01')).toBeNull();
  });

  it('з адреси береться лише підгрупа, що є в журналі', () => {
    expect(parseSubgroupFilter('2', [1, 2])).toBe(2);
    expect(parseSubgroupFilter('3', [1, 2])).toBe(0);
    expect(parseSubgroupFilter('abc', [1, 2])).toBe(0);
    expect(parseSubgroupFilter(null, [1, 2])).toBe(0);
    expect(parseSubgroupFilter('1', [])).toBe(0);
  });

  it('стовпці: приховані випадають, порядок — дата, місце в дні, підгрупа; у фільтрі — свої й усієї групи', () => {
    const columns = [
      testColumn(2, { id: 'c', subgroupNumber: 2 }),
      testColumn(2, { id: 'b', subgroupNumber: 1 }),
      testColumn(1, { id: 'a' }),
      testColumn(1, { id: 'hidden', state: 'HIDDEN', position: 0 }),
      testColumn(1, { id: 'module', kind: 'MODULE', position: 100, pair: null, title: 'Модуль 1' }),
    ];
    expect(gridColumns(columns, 0).map((c) => c.id)).toEqual(['a', 'module', 'b', 'c']);
    expect(gridColumns(columns, 1).map((c) => c.id)).toEqual(['a', 'module', 'b']);
  });

  it('студенти: за номером у списку; у фільтрі — ті, хто хоч день був у підгрупі', () => {
    const rows = [testStudent(2, { position: 3, subgroups: [{ number: 2, validFrom: '2026-09-01', validTo: null }] }), split, testStudent(1, { position: 2 })];
    expect(gridStudents(rows, 0).map((r) => r.position)).toEqual([1, 2, 3]);
    expect(gridStudents(rows, 1).map((r) => r.position)).toEqual([1]);
    expect(gridStudents(rows, 2).map((r) => r.position)).toEqual([1, 3]);
  });
});

describe('клітинка', () => {
  it('поза датами в групі — «не в групі», пара іншої підгрупи — «не для цієї підгрупи»', () => {
    const late = testStudent(0, { memberFrom: '2026-09-03', memberTo: '2026-09-10' });
    expect(cellScope(late, testColumn(1))).toBe('not-member');
    expect(cellScope(late, testColumn(2))).toBe('ok');
    expect(cellScope(late, testColumn(9))).toBe('ok');
    expect(cellScope(late, testColumn(10))).toBe('not-member');

    // академвідпустка між двома періодами: у проміжку клітинки сірі, хоч memberFrom..memberTo її покриває
    const returned = testStudent(2, {
      memberFrom: '2026-09-01',
      memberTo: null,
      memberships: [
        { from: '2026-09-01', to: '2026-09-04' },
        { from: '2026-09-08', to: null },
      ],
    });
    expect(cellScope(returned, testColumn(3))).toBe('ok');
    expect(cellScope(returned, testColumn(4))).toBe('not-member');
    expect(cellScope(returned, testColumn(6))).toBe('not-member');
    expect(cellScope(returned, testColumn(7))).toBe('ok');

    const first = testStudent(1, { subgroups: [{ number: 1, validFrom: '2026-09-01', validTo: null }] });
    expect(cellScope(first, testColumn(0, { subgroupNumber: 1 }))).toBe('ok');
    expect(cellScope(first, testColumn(0, { subgroupNumber: 2 }))).toBe('other-subgroup');
    expect(cellScope(first, testColumn(0, { subgroupNumber: 0 }))).toBe('ok');
    // поза поділом студент не належить жодній підгрупі
    expect(cellScope(testStudent(2), testColumn(0, { subgroupNumber: 1 }))).toBe('other-subgroup');
  });

  it('пара попереду: пізніший день або сьогодні до початку; власні стовпці — ніколи', () => {
    const column = testColumn(0); // 01.09, 08:30
    expect(isFutureColumn(column, { date: '2026-08-31', minutes: 900 })).toBe(true);
    expect(isFutureColumn(column, { date: '2026-09-01', minutes: 8 * 60 + 29 })).toBe(true);
    expect(isFutureColumn(column, { date: '2026-09-01', minutes: 8 * 60 + 30 })).toBe(false);
    expect(isFutureColumn(column, { date: '2026-09-02', minutes: 0 })).toBe(false);
    expect(isFutureColumn(testColumn(5, { kind: 'MODULE', pair: null, startsAt: null }), { date: '2026-09-01', minutes: 0 })).toBe(false);
  });

  it('текст: оцінка й код позначки разом («8 в»), порожня клітинка — порожньо', () => {
    expect(cellText(testEntry(0, 0, { grade: 8, markId: TEST_MARK_LATE.id }), marks)).toBe('8 в');
    expect(cellText(testEntry(0, 0, { markId: TEST_MARK_ABSENT.id }), marks)).toBe('н');
    expect(cellText(testEntry(0, 0, { grade: 0 }), marks)).toBe('0');
    expect(cellText(undefined, marks)).toBe('');
  });

  it('підпис для читача екрана: «Прізвище І., 12.11 пара 3: 5, в» з міткою, коментарем і станом', () => {
    const student = testStudent(0).student;
    const column = testColumn(0, { pair: 3 });
    const entry = testEntry(0, 0, { grade: 5, markId: TEST_MARK_LATE.id, labelId: label.id, comment: 'Звіт пізніше' });
    expect(cellAriaLabel({ student, column, entry, scope: 'ok', future: false, marks, labels })).toBe(
      'Студент01 І., 01.09 пара 3: 5, в; мітка «Відпрацьовано»; коментар: Звіт пізніше',
    );
    expect(cellAriaLabel({ student, column, entry: undefined, scope: 'ok', future: true, marks, labels })).toBe('Студент01 І., 01.09 пара 3: порожньо; пара ще попереду');
    expect(cellAriaLabel({ student, column: { ...column, state: 'ORPHANED' }, entry: testEntry(0, 0, { grade: 10 }), scope: 'ok', future: false, marks, labels })).toBe(
      'Студент01 І., 01.09 пара 3: 10; пари вже немає',
    );
    expect(cellAriaLabel({ student, column: { ...column, subgroupNumber: 2 }, entry, scope: 'other-subgroup', future: false, marks, labels })).toBe(
      'Студент01 І., 01.09 пара 3, підгрупа 2: не для цієї підгрупи',
    );
  });

  it('власний стовпець підписано назвою й датою', () => {
    expect(columnLabel(testColumn(19, { kind: 'MODULE', title: 'Модуль 1', pair: null }))).toBe('Модуль 1 (20.09)');
    expect(columnLabel(testColumn(19, { kind: 'CONTROL', title: null, pair: null }))).toBe('Контрольна робота (20.09)');
  });
});

describe('легенда', () => {
  it('лише позначки й мітки, що є на екрані: у клітинках видимих стовпців, у стовпців і в студентів', () => {
    const gradebook = testGradebook({ students: 2, columns: 3, entries: [testEntry(0, 0, { markId: TEST_MARK_ABSENT.id }), testEntry(2, 1, { markId: TEST_MARK_LATE.id, labelId: label.id })] });
    const studentLabel: GradebookLabelDto = { ...label, id: 'remote', target: 'STUDENT', name: 'Дистанційне навчання', position: 1 };
    const columnLabelDto: GradebookLabelDto = { ...label, id: 'module', target: 'COLUMN', name: 'Модульний контроль', position: 11 };
    const unused: GradebookLabelDto = { ...label, id: 'unused', name: 'Не використано' };
    gradebook.labels = [label, studentLabel, columnLabelDto, unused];
    gradebook.studentLabels = [{ id: 'sl', studentId: 'student-1', labelId: 'remote', gradebookId: null, validFrom: '2026-09-01', validTo: null, version: 0 }];
    const columns = gradebook.columns.slice(0, 2).map((c, i) => (i === 1 ? { ...c, labelId: 'module' } : c));

    const legend = legendOf(gradebook, columns, gradebook.students);
    expect(legend.marks.map((m) => m.code)).toEqual(['н']);
    expect(legend.labels.map((l) => l.name)).toEqual(['Дистанційне навчання', 'Модульний контроль']);

    const all = legendOf(gradebook, gradebook.columns, gradebook.students);
    expect(all.marks.map((m) => m.code)).toEqual(['н', 'в']);
    expect(all.labels.map((l) => l.id)).toEqual(['remote', 'label-made-up']);
  });

  it('мітки студента — лише чинні на дату', () => {
    const gradebook = testGradebook();
    gradebook.studentLabels = [
      { id: 'a', studentId: 'student-0', labelId: 'remote', gradebookId: null, validFrom: '2026-09-01', validTo: '2026-09-30', version: 0 },
      { id: 'b', studentId: 'student-0', labelId: 'other', gradebookId: null, validFrom: '2026-10-01', validTo: null, version: 0 },
    ];
    expect(studentLabelIds(gradebook, 'student-0', '2026-09-15')).toEqual(['remote']);
    expect(studentLabelIds(gradebook, 'student-0', '2026-10-15')).toEqual(['other']);
    expect(studentLabelIds(gradebook, 'student-1', '2026-10-15')).toEqual([]);
  });
});

describe('клавіатура', () => {
  const bounds = { rows: 25, cols: 80, page: 10 };

  it('стрілки ведуть до сусідньої клітинки й зупиняються на краю, шапка — рядок 0', () => {
    expect(nextPosition({ row: 1, col: 0 }, 'ArrowRight', bounds)).toEqual({ row: 1, col: 1 });
    expect(nextPosition({ row: 1, col: 0 }, 'ArrowLeft', bounds)).toEqual({ row: 1, col: 0 });
    expect(nextPosition({ row: 1, col: 79 }, 'ArrowRight', bounds)).toEqual({ row: 1, col: 79 });
    expect(nextPosition({ row: 1, col: 4 }, 'ArrowUp', bounds)).toEqual({ row: 0, col: 4 });
    expect(nextPosition({ row: 0, col: 4 }, 'ArrowUp', bounds)).toEqual({ row: 0, col: 4 });
    expect(nextPosition({ row: 25, col: 4 }, 'ArrowDown', bounds)).toEqual({ row: 25, col: 4 });
  });

  it('Home/End — межі рядка; з Ctrl — перша й остання клітинка студентів', () => {
    expect(nextPosition({ row: 7, col: 30 }, 'Home', bounds)).toEqual({ row: 7, col: 0 });
    expect(nextPosition({ row: 7, col: 30 }, 'End', bounds)).toEqual({ row: 7, col: 79 });
    expect(nextPosition({ row: 0, col: 30 }, 'Home', bounds, true)).toEqual({ row: 1, col: 0 });
    expect(nextPosition({ row: 7, col: 30 }, 'End', bounds, true)).toEqual({ row: 25, col: 79 });
  });

  it('PageDown/PageUp — на сторінку рядків; PageUp не виходить у шапку', () => {
    expect(nextPosition({ row: 1, col: 3 }, 'PageDown', bounds)).toEqual({ row: 11, col: 3 });
    expect(nextPosition({ row: 20, col: 3 }, 'PageDown', bounds)).toEqual({ row: 25, col: 3 });
    expect(nextPosition({ row: 15, col: 3 }, 'PageUp', bounds)).toEqual({ row: 5, col: 3 });
    expect(nextPosition({ row: 4, col: 3 }, 'PageUp', bounds)).toEqual({ row: 1, col: 3 });
    expect(nextPosition({ row: 0, col: 3 }, 'PageUp', bounds)).toEqual({ row: 0, col: 3 });
    expect(nextPosition({ row: 0, col: 3 }, 'PageDown', bounds)).toEqual({ row: 10, col: 3 });
  });

  it('чужі клавіші й порожня сітка — не наші', () => {
    expect(nextPosition({ row: 1, col: 1 }, 'Enter', bounds)).toBeNull();
    expect(nextPosition({ row: 1, col: 1 }, 'a', bounds)).toBeNull();
    expect(nextPosition({ row: 0, col: 0 }, 'ArrowRight', { rows: 3, cols: 0, page: 10 })).toBeNull();
  });

  it('починаємо з останньої пари, що вже почалася; без таких — з першого стовпця', () => {
    const columns = [testColumn(0), testColumn(1), testColumn(2, { kind: 'MODULE', pair: null }), testColumn(3)];
    expect(initialColumn(columns, { date: '2026-09-03', minutes: 600 })).toBe(1);
    expect(initialColumn(columns, { date: '2026-09-04', minutes: 600 })).toBe(3);
    expect(initialColumn(columns, { date: '2026-08-01', minutes: 600 })).toBe(0);
    expect(initialColumn([], { date: '2026-08-01', minutes: 600 })).toBe(0);
  });
});

describe('список журналів', () => {
  const summary = (id: string, code: string, course: number, discipline: string): GradebookSummaryDto => ({
    ...testGradebook().gradebook,
    id,
    group: { id: `group-${code}`, code, course },
    discipline: { id, shortName: discipline, name: discipline, color: null },
  });

  it('групи за курсом і кодом, дисципліни в групі — за абеткою', () => {
    const sections = groupGradebooks([
      summary('1', '4КІ1', 4, 'Сучасні технології'),
      summary('2', '2КІ1', 2, 'Фізика'),
      summary('3', '4КІ1', 4, 'Комп’ютерні мережі'),
      summary('4', '4КІ2', 4, 'Алгоритми'),
    ]);
    expect(sections.map((s) => [s.code, s.gradebooks.map((g) => g.id)])).toEqual([
      ['2КІ1', ['2']],
      ['4КІ1', ['3', '1']],
      ['4КІ2', ['4']],
    ]);
  });
});
