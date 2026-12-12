import { describe, expect, it } from 'vitest';
import type { TimesheetTotalsDto } from '@/api/timesheet';
import { daySentence, daysSentence, inMonth, isMonth, monthTense, pairsLabel, rowGroup, rowHours, rowNotes, semesterLine, shiftMonth, summary } from './model';

const totals = (heldHours: number, plannedHours: number): TimesheetTotalsDto => ({
  lessons: 0,
  heldHours,
  plannedHours,
  totalHours: heldHours + plannedHours,
  changeLessons: 0,
  additionalLessons: 0,
  days: [],
});

describe('модель табеля', () => {
  it('приймає лише місяць РРРР-ММ у межах сервера й гортає через рік', () => {
    expect(isMonth('2026-11')).toBe(true);
    expect(isMonth('2026-13')).toBe(false);
    expect(isMonth('1999-01')).toBe(false);
    expect(isMonth(null)).toBe(false);
    expect(shiftMonth('2026-12', 1)).toBe('2027-01');
    expect(shiftMonth('2027-01', -1)).toBe('2026-12');
    expect(inMonth('2026-11')).toBe('у листопаді');
    expect(monthTense('2026-10', '2026-11-20')).toBe('past');
    expect(monthTense('2026-11', '2026-11-20')).toBe('current');
    expect(monthTense('2026-12', '2026-11-20')).toBe('future');
  });

  it('головне речення: проведене, а що попереду — окремо; порожній місяць словами, без нулів', () => {
    expect(summary({ month: '2026-11', today: '2026-11-20', totals: totals(46, 8) })).toEqual({
      title: 'Проведено 46 год',
      detail: 'Ще 8 год за розкладом до кінця місяця',
    });
    expect(summary({ month: '2026-10', today: '2026-11-20', totals: totals(60, 0) }).detail).toBe('Місяць закрито: усі пари минули.');
    expect(summary({ month: '2026-12', today: '2026-11-20', totals: totals(0, 30) })).toEqual({
      title: 'За розкладом — 30 год',
      detail: 'Місяць ще не почався.',
    });
    expect(summary({ month: '2027-01', today: '2026-11-20', totals: totals(0, 0) }).title).toBe('У січні пар у розкладі немає');
  });

  it('рядок: група з підгрупою, години, позначки лише ненульові, семестр з обліку', () => {
    expect(rowGroup({ group: { id: 'g', code: '4КІ1', course: 4 }, subgroup: 2 })).toBe('4КІ1, підгрупа 2');
    expect(rowGroup({ group: { id: 'g', code: '4КІ1', course: 4 }, subgroup: 0 })).toBe('4КІ1');
    expect(rowHours({ heldHours: 12, plannedHours: 4 })).toBe('Проведено 12 год, ще 4 год');
    expect(rowHours({ heldHours: 0, plannedHours: 4 })).toBe('Ще 4 год за розкладом');
    expect(rowNotes({ changeLessons: 0, additionalLessons: 0, stream: false })).toEqual([]);
    expect(rowNotes({ changeLessons: 1, additionalLessons: 2, stream: true })).toEqual(['1 за розпорядженням', '2 додаткові', 'потокові пари']);
    expect(semesterLine(null)).toBe('Поза навантаженням групи');
    expect(semesterLine({ plan: 60, fact: 40, forecast: 60, status: 'ON_TRACK' })).toBe('Семестр: 40 з 60 год · За планом');
  });

  it('дні словами для підказки й читача екрана', () => {
    expect(pairsLabel([1])).toBe('1 пара');
    expect(pairsLabel([1, 3, 4])).toBe('1, 3 і 4 пара');
    expect(daySentence('2026-11', { day: 2, heldHours: 4, plannedHours: 0, totalHours: 4, pairs: [1, 2] })).toBe(
      '2 листопада: проведено 4 год, 1 і 2 пара',
    );
    const day = (n: number) => ({ day: n, heldHours: 2, plannedHours: 0, totalHours: 2, pairs: [1] });
    expect(daysSentence('2026-11', [day(2), day(9), day(16)])).toBe('Пари 2, 9 і 16 листопада');
    expect(daysSentence('2026-11', [])).toBe('');
  });
});
