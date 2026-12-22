import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { ImportReportRow } from '@/api/import';
import type { ImportKind } from '@/api/types';
import { renderWithProviders } from '@/test/render';
import { ReportTable } from './ReportTable';

const row = (patch: Partial<ImportReportRow> & Pick<ImportReportRow, 'type' | 'raw'>): ImportReportRow => ({
  severity: 'WARN',
  suggestions: [],
  location: 'Розклад друк!R128',
  ...patch,
});

/** Що написано в стовпці «Збіг у каталозі» для рядка з цією назвою. */
function matchOf(raw: string): string {
  const line = screen.getByRole('row', { name: new RegExp(raw) });
  return within(line).getAllByRole('cell')[2]?.textContent ?? '';
}

function show(kind: ImportKind, report: ImportReportRow[]) {
  renderWithProviders(<ReportTable kind={kind} report={report} />);
}

describe('звіт імпорту: стовпець «Збіг у каталозі»', () => {
  it('описка, вже обʼєднана з прізвищем із каталогу, — не «Новий запис»', () => {
    show('TIMETABLE_XLSX', [
      row({ type: 'TEACHER', raw: 'Вернигорв', message: 'Ймовірна описка: обʼєднано з «Вернигора».', mappable: false }),
      row({ type: 'TEACHER', raw: 'Ємельяненко' }),
    ]);
    expect(matchOf('Вернигорв')).toBe('—');
    expect(matchOf('Ємельяненко')).toBe('Новий запис');
  });

  it('розпорядження нічого в каталозі не створює: назва без збігу — «Не з каталогу»', () => {
    show('ORDER_DOCUMENT', [row({ type: 'TEACHER', raw: 'Ємельяненко' })]);
    expect(matchOf('Ємельяненко')).toBe('Не з каталогу');
  });

  it('дисципліна, якої importer не створить, — теж не «Новий запис»', () => {
    show('DISCIPLINE_PROGRAM', [row({ type: 'DISCIPLINE', raw: 'program-fragment', creatable: false }), row({ type: 'DISCIPLINE', raw: 'Культурологія' })]);
    expect(matchOf('program-fragment')).toBe('Не з каталогу');
    expect(matchOf('Культурологія')).toBe('Новий запис');
  });
});
