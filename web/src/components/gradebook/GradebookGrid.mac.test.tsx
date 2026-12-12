import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { GradebookDto } from '@/api/types';
import { renderWithProviders } from '@/test/render';
import { testEntry, testGradebook } from '@/test/gradebook';
import { GradebookGrid, type GridWriteRequest } from './GradebookGrid';
import { gridColumns, gridStudents } from './grid-model';
import type * as Keys from '@/lib/keys';

// на Mac модифікатор скорочень — ⌘, як у Sheets
vi.mock('@/lib/keys', async (importOriginal) => {
  const keys = await importOriginal<typeof Keys>();
  return { ...keys, IS_MAC: true, keyLabel: (key: string) => (key === 'mod' ? '⌘' : keys.keyLabel(key)) };
});

const CLOCK = { date: '2026-09-03', minutes: 600 };

function renderEditable(gradebook: GradebookDto) {
  const onWrite = vi.fn<(request: GridWriteRequest) => void>();
  renderWithProviders(
    <GradebookGrid
      gradebook={gradebook}
      columns={gridColumns(gradebook.columns, 0)}
      students={gridStudents(gradebook.students, 0)}
      clock={CLOCK}
      label="Журнал: СТП, 4КІ1"
      editing={{ pendingKeys: new Set(), failedKeys: new Set(), onWrite, onComment: vi.fn() }}
    />,
  );
  return { onWrite, grid: screen.getByRole('grid') };
}

describe('GradebookGrid на Mac', () => {
  it('⌘D заповнює виділення вниз, а підказка називає ⌘', async () => {
    const user = userEvent.setup();
    const { onWrite, grid } = renderEditable(testGradebook({ entries: [testEntry(0, 0, { grade: 10 })] }));
    await user.click(within(grid).getByRole('gridcell', { name: /^Студент01 І., 01.09/ }));
    await user.keyboard('{Shift>}{ArrowDown}{ArrowDown}{/Shift}');
    expect(screen.getByText(/⌘\+D заповнює вниз/)).toBeInTheDocument();

    await user.keyboard('{Meta>}d{/Meta}');
    expect((onWrite.mock.calls.at(-1)?.[0] as GridWriteRequest).label).toBe('Заповнено вниз 2 клітинки');
  });

  it('⌘ з літерою не починає редагування клітинки', async () => {
    const user = userEvent.setup();
    const { onWrite, grid } = renderEditable(testGradebook());
    await user.click(within(grid).getByRole('gridcell', { name: /^Студент01 І., 01.09/ }));
    await user.keyboard('{Meta>}5{/Meta}');
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
    expect(onWrite).not.toHaveBeenCalled();
  });
});
