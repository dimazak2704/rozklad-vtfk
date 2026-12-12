import { describe, expect, it } from 'vitest';
import { teacherTimesheet } from './my-timesheet';

const NOW = new Date('2026-11-20T08:00:00Z');

describe('мок табеля', () => {
  it('рядки й підсумок сходяться, дні лише в межах місяця, семестр — з мок-обліку', () => {
    const sheet = teacherTimesheet('2026-11', NOW);
    expect(sheet.daysInMonth).toBe(30);
    expect(sheet.rows.length).toBeGreaterThan(0);
    expect(sheet.rows.reduce((sum, row) => sum + row.heldHours, 0)).toBe(sheet.totals.heldHours);
    expect(sheet.rows.reduce((sum, row) => sum + row.plannedHours, 0)).toBe(sheet.totals.plannedHours);
    expect(sheet.totals.heldHours).toBeGreaterThan(0);
    expect(sheet.totals.plannedHours).toBeGreaterThan(0);
    for (const row of sheet.rows) {
      expect(row.days.every((day) => day.day >= 1 && day.day <= 30)).toBe(true);
      expect(row.days.reduce((sum, day) => sum + day.totalHours, 0)).toBe(row.totalHours);
    }
    expect(sheet.rows.some((row) => row.progress !== null)).toBe(true);
  });

  it('місяць поза семестром порожній', () => {
    expect(teacherTimesheet('2027-07', NOW).rows).toEqual([]);
  });
});
