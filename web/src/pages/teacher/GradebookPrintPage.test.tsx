import { screen, within } from '@testing-library/react';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { printChunks, PRINT_COLUMNS_PER_PAGE } from '@/components/gradebook/grid-model';
import { demoGradebookId } from '@/mocks/handlers/gradebook';
import { renderWithProviders } from '@/test/render';
import GradebookPrintPage, { GradebookPrintView } from './GradebookPrintPage';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});
afterEach(() => vi.useRealTimers());

describe('друк журналу', () => {
  it('стовпці частинами по аркушу A4', () => {
    expect(printChunks(Array.from({ length: 60 }, (_, i) => i)).map((chunk) => chunk.length)).toEqual([PRINT_COLUMNS_PER_PAGE, PRINT_COLUMNS_PER_PAGE, 10]);
    expect(printChunks([])).toEqual([]);
  });

  it('СТП: таблиці по 25 стовпців з іменами на кожній, A4 альбомно, легенда позначок', async () => {
    const { container } = renderWithProviders(
      <Routes>
        <Route path="/me/journal/:gradebookId/print" element={<GradebookPrintView />} />
      </Routes>,
      { route: `/me/journal/${demoGradebookId('СТП')}/print` },
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Сучасні технології проєктування, 4КІ1' }, { timeout: 5000 })).toBeInTheDocument();
    const tables = screen.getAllByRole('table');
    expect(tables.length).toBeGreaterThan(1);
    for (const table of tables) {
      expect(within(table).getAllByRole('row')).toHaveLength(27);
      expect(within(table).getByRole('columnheader', { name: 'Студент' })).toBeInTheDocument();
    }
    expect(container.querySelector('style')?.textContent).toContain('size: A4 landscape');
    expect(screen.getByText(/н — відсутній на парі/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Друкувати' })).toBeInTheDocument();
  });

  it('без входу сторінка веде на вхід, а не показує журнал', () => {
    renderWithProviders(
      <Routes>
        <Route path="/me/journal/:gradebookId/print" element={<GradebookPrintPage />} />
        <Route path="/login" element={<p>Сторінка входу</p>} />
      </Routes>,
      { route: `/me/journal/${demoGradebookId('СТП')}/print` },
    );
    expect(screen.getByText('Сторінка входу')).toBeInTheDocument();
  });
});
