import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AbsenceHours, CuratorAttendanceDto } from '@/api/curator';
import { AttendanceHeatmap } from './AttendanceHeatmap';

const hours = (unexcused: number, excused = 0): AbsenceHours => ({ total: unexcused + excused, excused, unexcused });

function attendance(cells: AbsenceHours[]): CuratorAttendanceDto {
  return {
    asOf: '2026-12-01',
    by: 'month',
    thresholds: { warnHours: 20, criticalHours: 40 },
    columns: [
      { key: '2026-10', label: 'жовт.', title: 'Жовтень' },
      { key: '2026-11', label: 'лист.', title: 'Листопад' },
    ],
    rows: [
      {
        student: { id: 's-1', shortName: 'Зразкова Н.', fullName: 'Зразкова Ніна' },
        active: true,
        memberTo: null,
        cells,
        hours: hours(0),
        measuredHours: 0,
        level: 'OK',
      },
    ],
    totals: cells,
  } as unknown as CuratorAttendanceDto;
}

describe('матриця пропусків', () => {
  it('клітинка лише з поважними годинами — «·», пояснена легендою під матрицею й підказкою', () => {
    render(<AttendanceHeatmap data={attendance([hours(2), hours(0, 6)])} onOpenStudent={vi.fn()} />);

    expect(screen.getByTestId('attendance-legend')).toHaveTextContent('пропуски лише з поважної причини');
    expect(screen.getByTitle('Листопад: 0 год без причини, 6 год поважні')).toHaveTextContent('·');
  });

  it('без таких клітинок легенди немає', () => {
    render(<AttendanceHeatmap data={attendance([hours(2), hours(0)])} onOpenStudent={vi.fn()} />);

    expect(screen.queryByTestId('attendance-legend')).not.toBeInTheDocument();
  });
});
