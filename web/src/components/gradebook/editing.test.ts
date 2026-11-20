import { describe, expect, it } from 'vitest';
import { entriesByKey } from '@/api/gradebook';
import type { GradebookMarkDto } from '@/api/types';
import { TEST_MARK_ABSENT, TEST_MARK_LATE, testColumn, testEntry, testGradebook, testStudent } from '@/test/gradebook';
import {
  applyPatch,
  cellsCount,
  completeInput,
  copyRect,
  markSuggestions,
  parseCellInput,
  parseTsv,
  planClear,
  planField,
  planFillDown,
  planFillRect,
  planPaste,
  planValues,
  rectOf,
  toTsv,
  valueText,
  type GridSnapshot,
} from './editing';

const MARK_NA: GradebookMarkDto = { ...TEST_MARK_ABSENT, id: 'mark-na', code: 'на', meaning: 'Не атестований', absence: false, averageMode: 'ZERO', position: 3 };
const MARK_OFF: GradebookMarkDto = { ...TEST_MARK_ABSENT, id: 'mark-off', code: 'нз', meaning: 'Вимкнена', active: false, position: 4 };
const MARKS = [TEST_MARK_ABSENT, TEST_MARK_LATE, MARK_NA, MARK_OFF];

function snapshot(options: Parameters<typeof testGradebook>[0] = {}, edit?: (g: ReturnType<typeof testGradebook>) => void): GridSnapshot {
  const gradebook = testGradebook({ students: 3, columns: 4, ...options });
  gradebook.marks = MARKS;
  edit?.(gradebook);
  return {
    columns: gradebook.columns,
    students: gradebook.students,
    entries: entriesByKey(gradebook.entries),
    marks: new Map(gradebook.marks.map((m) => [m.id, m])),
  };
}

describe('набраний текст', () => {
  it('оцінка, позначка, обидві разом у будь-якому записі; «Н» — та сама «н»', () => {
    expect(parseCellInput('5', MARKS)).toEqual({ ok: true, patch: { grade: 5, markCode: null } });
    expect(parseCellInput('н', MARKS)).toEqual({ ok: true, patch: { grade: null, markCode: 'н' } });
    expect(parseCellInput('Н', MARKS)).toEqual({ ok: true, patch: { grade: null, markCode: 'н' } });
    expect(parseCellInput('5в', MARKS)).toEqual({ ok: true, patch: { grade: 5, markCode: 'в' } });
    expect(parseCellInput(' 12  В ', MARKS)).toEqual({ ok: true, patch: { grade: 12, markCode: 'в' } });
    expect(parseCellInput('', MARKS)).toEqual({ ok: true, patch: { grade: null, markCode: null } });
  });

  it('невідома чи вимкнена позначка й сміття — помилка зі словами, межі шкали лишаються серверу', () => {
    expect(parseCellInput('x', MARKS)).toEqual({ ok: false, error: 'Позначки «x» немає в довіднику.' });
    expect(parseCellInput('нз', MARKS)).toEqual({ ok: false, error: 'Позначки «нз» немає в довіднику.' });
    expect(parseCellInput('в5', MARKS)).toMatchObject({ ok: false });
    expect(parseCellInput('5 6', MARKS)).toMatchObject({ ok: false });
    // 13 — ціле число: чи воно в шкалі, вирішує налаштування сервера
    expect(parseCellInput('13', MARKS)).toEqual({ ok: true, patch: { grade: 13, markCode: null } });
  });

  it('підказки: точний збіг першим, без огляду на регістр, без вимкнених; без літер — нічого', () => {
    expect(markSuggestions('н', MARKS).map((m) => m.code)).toEqual(['н', 'на']);
    expect(markSuggestions('5 Н', MARKS).map((m) => m.code)).toEqual(['н', 'на']);
    expect(markSuggestions('на', MARKS).map((m) => m.code)).toEqual(['на']);
    expect(markSuggestions('12', MARKS)).toEqual([]);
    expect(markSuggestions('', MARKS)).toEqual([]);
    expect(completeInput('5 н', MARK_NA)).toBe('5 на');
    expect(completeInput('Н', TEST_MARK_ABSENT)).toBe('н');
  });

  it('значення: зміна лише названих полів; порожнє стає null', () => {
    expect(applyPatch(null, { grade: 5, markCode: null })).toEqual({ grade: 5, markCode: null, comment: null, labelId: null });
    expect(applyPatch({ grade: 5, markCode: null, comment: 'х', labelId: null }, { grade: null, markCode: null })).toEqual({ grade: null, markCode: null, comment: 'х', labelId: null });
    expect(applyPatch({ grade: 5, markCode: null, comment: null, labelId: null }, { grade: null, markCode: null })).toBeNull();
    expect(applyPatch({ grade: 5, markCode: 'в', comment: null, labelId: null }, null)).toBeNull();
    expect(valueText({ grade: 8, markCode: 'в' })).toBe('8 в');
    expect(cellsCount(1)).toBe('1 клітинку');
    expect(cellsCount(3)).toBe('3 клітинки');
    expect(cellsCount(12)).toBe('12 клітинок');
    expect(cellsCount(22)).toBe('22 клітинки');
  });
});

describe('TSV', () => {
  it('як із Google Таблиць: CRLF, завершальний перенос, лапки з табуляцією й переносом, нерівні рядки', () => {
    expect(parseTsv('5\tн\r\n8 в\t\r\n')).toEqual([
      ['5', 'н'],
      ['8 в', ''],
    ]);
    expect(parseTsv('"a\tb"\t"c\n""d"""\nx')).toEqual([
      ['a\tb', 'c\n"d"'],
      ['x', ''],
    ]);
    expect(parseTsv('')).toEqual([]);
    expect(parseTsv(toTsv([['5', 'a\tb'], ['', '"q"']]))).toEqual([
      ['5', 'a\tb'],
      ['', '"q"'],
    ]);
  });

  it('копіювання прямокутника: оцінка й позначка, поза підгрупою — порожньо', () => {
    const grid = snapshot({ entries: [testEntry(0, 0, { grade: 8, markId: TEST_MARK_LATE.id }), testEntry(1, 1, { markId: TEST_MARK_ABSENT.id })] }, (g) => {
      g.columns[1] = testColumn(1, { subgroupNumber: 1 });
      g.students[0] = testStudent(0, { subgroups: [{ number: 1, validFrom: '2026-09-01', validTo: null }] });
    });
    expect(copyRect(grid, { top: 1, left: 0, bottom: 2, right: 1 })).toBe('8 в\t\n\t');
  });
});

describe('вставка', () => {
  it('прямокутник з лівого верхнього кута виділення; незмінні клітинки пропускаються', () => {
    const grid = snapshot({ entries: [testEntry(0, 0, { grade: 5 })] });
    const plan = planPaste(grid, { top: 1, left: 0, bottom: 1, right: 0 }, [
      ['5', 'н'],
      ['8 в', ''],
    ]);
    expect(plan.problems).toEqual([]);
    expect(plan.rect).toEqual({ top: 1, left: 0, bottom: 2, right: 1 });
    expect(plan.changes).toEqual([
      { columnId: 'col-1', studentId: 'student-0', patch: { grade: null, markCode: 'н' } },
      { columnId: 'col-0', studentId: 'student-1', patch: { grade: 8, markCode: 'в' } },
    ]);
  });

  it('одне значення заповнює виділення; кратний прямокутник повторюється; за край сітки не виходить', () => {
    const grid = snapshot();
    expect(planPaste(grid, { top: 1, left: 0, bottom: 3, right: 1 }, [['н']]).changes).toHaveLength(6);
    const tiled = planPaste(grid, { top: 1, left: 0, bottom: 2, right: 3 }, [['1', '2']]);
    expect(tiled.changes.map((c) => c.patch?.grade)).toEqual([1, 2, 1, 2, 1, 2, 1, 2]);
    const clipped = planPaste(grid, { top: 3, left: 3, bottom: 3, right: 3 }, [
      ['7', '7'],
      ['7', '7'],
    ]);
    expect(clipped.rect).toEqual({ top: 3, left: 3, bottom: 3, right: 3 });
    expect(clipped.changes).toHaveLength(1);
  });

  it('помилки до запису: невідома позначка, пара без розкладу, чужа підгрупа; порожнє в чужій підгрупі — не помилка', () => {
    const grid = snapshot({}, (g) => {
      g.columns[1] = testColumn(1, { state: 'ORPHANED', writable: false, readOnlyReason: 'COLUMN_ORPHANED' });
      g.columns[2] = testColumn(2, { subgroupNumber: 1 });
      g.students[0] = testStudent(0, { subgroups: [{ number: 2, validFrom: '2026-09-01', validTo: null }] });
    });
    const plan = planPaste(grid, { top: 1, left: 0, bottom: 1, right: 0 }, [['x', '5', '6', '']]);
    expect(plan.changes).toEqual([]);
    expect(plan.problems.map((p) => [p.cell, p.text, p.reason])).toEqual([
      ['Студент01 І., 01.09 пара 1', 'x', 'Позначки «x» немає в довіднику.'],
      ['Студент01 І., 02.09 пара 1', '5', 'Пари вже немає в розкладі, а оцінки лишилися, тому стовпець не видалено.'],
      ['Студент01 І., 03.09 пара 1, підгрупа 1', '6', 'Клітинка не для цієї підгрупи.'],
    ]);
  });
});

describe('заповнення й очищення', () => {
  it('Ctrl+D: верхній рядок виділення вниз; одна клітинка — з рядка над нею', () => {
    const grid = snapshot({ entries: [testEntry(0, 0, { grade: 10 }), testEntry(1, 0, { markId: TEST_MARK_ABSENT.id }), testEntry(0, 2, { grade: 10 })] });
    const plan = planFillDown(grid, rectOf({ anchor: { row: 1, col: 0 }, focus: { row: 3, col: 1 } }));
    expect(plan.changes).toEqual([
      { columnId: 'col-0', studentId: 'student-1', patch: { grade: 10, markCode: null } },
      { columnId: 'col-1', studentId: 'student-1', patch: { grade: null, markCode: 'н' } },
      { columnId: 'col-1', studentId: 'student-2', patch: { grade: null, markCode: 'н' } },
    ]);
    expect(planFillDown(grid, { top: 2, left: 0, bottom: 2, right: 0 }).changes).toEqual([{ columnId: 'col-0', studentId: 'student-1', patch: { grade: 10, markCode: null } }]);
    expect(planFillDown(grid, { top: 1, left: 0, bottom: 1, right: 0 }).changes).toEqual([]);
  });

  it('Delete прибирає лише оцінки й позначки; Ctrl+Enter — те саме в усі клітинки', () => {
    const grid = snapshot({ entries: [testEntry(0, 0, { grade: 5, comment: 'х' }), testEntry(0, 1, { grade: 7 })] });
    expect(planClear(grid, { top: 1, left: 0, bottom: 3, right: 1 }).changes).toEqual([
      { columnId: 'col-0', studentId: 'student-0', patch: { grade: null, markCode: null } },
      { columnId: 'col-0', studentId: 'student-1', patch: { grade: null, markCode: null } },
    ]);
    expect(planFillRect(grid, { top: 1, left: 0, bottom: 2, right: 0 }, 'н').changes).toHaveLength(2);
  });

  it('коментар і мітка — у клітинки, куди можна писати; чужа підгрупа пропускається мовчки', () => {
    const grid = snapshot({ entries: [testEntry(0, 0, { comment: 'старий' })] }, (g) => {
      g.columns[1] = testColumn(1, { subgroupNumber: 1 });
      g.columns[2] = testColumn(2, { writable: false, readOnlyReason: 'PAIR_NOT_STARTED' });
    });
    const plan = planField(grid, { top: 1, left: 0, bottom: 1, right: 2 }, { comment: 'новий' });
    expect(plan.changes).toEqual([{ columnId: 'col-0', studentId: 'student-0', patch: { comment: 'новий' } }]);
    expect(plan.problems.map((p) => p.reason)).toEqual(['Пара ще не почалася: оцінки можна ставити з її початку.']);
  });
});

describe('вимкнені й чужі позначки', () => {
  const FOREIGN: GradebookMarkDto = { ...TEST_MARK_LATE, id: 'mark-foreign', code: 'зк', meaning: 'Зараховано', foreign: true, position: 5 };

  it('нову вимкнену чи чужу позначку не ввести й не підказати; ту, що вже стоїть у клітинці, — можна', () => {
    expect(parseCellInput('5 нз', MARKS)).toEqual({ ok: false, error: 'Позначки «нз» немає в довіднику.' });
    expect(parseCellInput('5 НЗ', MARKS, 'нз')).toEqual({ ok: true, patch: { grade: 5, markCode: 'нз' } });
    expect(parseCellInput('зк', [...MARKS, FOREIGN])).toEqual({ ok: false, error: 'Позначки «зк» немає в довіднику.' });
    expect(parseCellInput('зк', [...MARKS, FOREIGN], 'зк')).toEqual({ ok: true, patch: { grade: null, markCode: 'зк' } });
    expect(markSuggestions('з', [...MARKS, FOREIGN])).toEqual([]);
    expect(markSuggestions('н', [...MARKS, FOREIGN]).map((m) => m.code)).toEqual(['н', 'на']);
  });

  it('F2 → Enter у клітинці з вимкненою позначкою: без змін і без помилки; нова оцінка лишає позначку', () => {
    const grid = snapshot({ entries: [testEntry(0, 0, { grade: 5, markId: MARK_OFF.id })] });
    expect(planValues(grid, [{ row: 1, col: 0, text: '5 нз' }])).toEqual({ changes: [], problems: [] });
    expect(planValues(grid, [{ row: 1, col: 0, text: '6 нз' }]).changes).toEqual([
      { columnId: 'col-0', studentId: 'student-0', patch: { grade: 6, markCode: 'нз' } },
    ]);
    // в іншу клітинку вимкнену позначку не вставити
    expect(planValues(grid, [{ row: 2, col: 0, text: '6 нз' }]).problems.map((p) => p.reason)).toEqual(['Позначки «нз» немає в довіднику.']);
  });
});
