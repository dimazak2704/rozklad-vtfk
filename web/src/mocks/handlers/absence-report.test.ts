import { describe, expect, it } from 'vitest';
import { groupNamed } from '../fixtures';
import { mockGroupAbsenceReport, mockPeriod } from './absence-report';

describe('мок звіту про пропуски', () => {
  it('період як у core: місяць за замовчуванням, перевірка меж', async () => {
    expect(mockPeriod(null, null, '2026-11-20')).toEqual({ from: '2026-11-01', to: '2026-11-30' });
    expect(mockPeriod('2026-10-10', null, '2026-11-20')).toEqual({ from: '2026-10-10', to: '2026-10-31' });
    expect(mockPeriod(null, '2026-02-10', '2026-11-20')).toEqual({ from: '2026-02-01', to: '2026-02-10' });
    for (const [from, to, field] of [
      ['2026-10-31', '2026-10-01', 'to'],
      ['2025-01-01', '2026-10-01', 'to'],
      ['жовтень', null, 'from'],
    ] as const) {
      const response = mockPeriod(from, to, '2026-11-20');
      expect(response).toBeInstanceOf(Response);
      const body = (await (response as Response).json()) as { errors: { field: string }[] };
      expect(body.errors[0]?.field).toBe(field);
    }
  });

  it('звіт узгоджений: суми рядків дорівнюють підсумку, поважні не більші за всі', () => {
    const report = mockGroupAbsenceReport(groupNamed('4КІ1'), '2026-10-01', '2026-10-31', '2026-11-20');
    expect(report.month).toBe(true);
    expect(report.students.length).toBeGreaterThan(0);
    const total = report.students.reduce((acc, line) => acc + line.hours.total, 0);
    expect(report.totals.hours.total).toBe(total);
    expect(report.totals.hours.total).toBeGreaterThan(0);
    for (const line of report.students) {
      expect(line.hours.excused).toBeLessThanOrEqual(line.hours.total);
      expect(line.disciplines.reduce((acc, h) => acc + h.total, 0)).toBe(line.hours.total);
    }
    // детерміновано: той самий запит — ті самі числа
    expect(mockGroupAbsenceReport(groupNamed('4КІ1'), '2026-10-01', '2026-10-31', '2026-11-20')).toEqual(report);
  });

  it('майбутні дні не мають пропусків', () => {
    const report = mockGroupAbsenceReport(groupNamed('4КІ1'), '2026-12-01', '2026-12-31', '2026-11-20');
    expect(report.totals.hours.total).toBe(0);
  });
});
