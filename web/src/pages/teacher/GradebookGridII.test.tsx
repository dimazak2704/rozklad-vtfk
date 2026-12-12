import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useEffect } from 'react';
import { Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConfirmDialogHost } from '@/components/ui';
import type * as files from '@/lib/files';
import { demoGradebookId } from '@/mocks/handlers/gradebook';
import { renderWithProviders } from '@/test/render';
import GradebookPage from './GradebookPage';

const downloads = vi.hoisted(() => ({ calls: [] as Array<{ url: string; name: string; query?: unknown }> }));
vi.mock('@/lib/files', async (original) => ({
  ...(await original<typeof files>()),
  downloadFile: vi.fn((url: string, name: string, options?: { query?: unknown }) => {
    downloads.calls.push({ url, name, query: options?.query });
    return Promise.resolve('downloaded' as const);
  }),
}));

/** Адреса сторінки: тест читає `?sort=` після кліку по заголовку. */
const location = { search: '' };
function LocationProbe() {
  const { search } = useLocation();
  useEffect(() => {
    location.search = search;
  }, [search]);
  return null;
}

/** Сітка журналу, хвиля 2 (J-08, J-07, S-05): підсумки рядків, пошук, щільність, вивантаження, коментар для студента. */
function renderGradebook(query = '') {
  return renderWithProviders(
    <>
      <Routes>
        <Route
          path="/me/journal/:gradebookId"
          element={
            <>
              <GradebookPage />
              <LocationProbe />
            </>
          }
        />
      </Routes>
      <ConfirmDialogHost />
    </>,
    { route: `/me/journal/${demoGradebookId('СТП')}${query}` },
  );
}

vi.setConfig({ testTimeout: 20_000 });

beforeEach(() => {
  Element.prototype.setPointerCapture ??= () => undefined;
  downloads.calls = [];
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});

afterEach(() => vi.useRealTimers());

const rows = (grid: HTMLElement) => [...grid.querySelectorAll<HTMLElement>('[role="row"][data-student]')];
const absences = (row: HTMLElement) => Number(row.querySelector<HTMLElement>('[data-summary="absences"]')?.textContent?.replace('*', '') ?? 'NaN');

describe('Підсумки рядків (J-08)', () => {
  it('стовпці підсумку в кожному рядку; сортування за пропусками — спершу найбільші, далі навпаки, далі за списком', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const grid = await screen.findByRole('grid', {}, { timeout: 5000 });
    await waitFor(() => expect(rows(grid).length).toBeGreaterThan(0));
    expect(within(grid).getByRole('columnheader', { name: /Середній бал/ })).toBeInTheDocument();
    const first = rows(grid)[0] as HTMLElement;
    expect(within(first).getByRole('gridcell', { name: /^Пропуски, годин: / })).toBeInTheDocument();

    await user.click(within(grid).getByRole('button', { name: 'Пропуски, годин: сортувати' }));
    await waitFor(() => expect(location.search).toContain('sort=absences-desc'));
    const desc = rows(grid).map(absences);
    expect(desc).toEqual([...desc].sort((a, b) => b - a));
    expect(desc[0]).toBeGreaterThan(0);
    expect(within(grid).getByRole('columnheader', { name: /Пропуски, годин/ })).toHaveAttribute('aria-sort', 'descending');

    await user.click(within(grid).getByRole('button', { name: /Пропуски, годин, за спаданням/ }));
    await waitFor(() => expect(location.search).toContain('sort=absences-asc'));
    const asc = rows(grid).map(absences);
    expect(asc).toEqual([...asc].sort((a, b) => a - b));

    await user.click(within(grid).getByRole('button', { name: /Пропуски, годин, за зростанням/ }));
    await waitFor(() => expect(location.search).not.toContain('sort='));
    const positions = rows(grid).map((row) => Number(row.querySelector('[role="rowheader"] span.figures')?.textContent));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it('щільний вигляд запамʼятовується й змінює висоту рядків', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const grid = await screen.findByRole('grid', {}, { timeout: 5000 });
    expect(grid).toHaveAttribute('data-density', 'comfortable');
    await user.click(screen.getByRole('radio', { name: 'Щільно' }));
    expect(grid).toHaveAttribute('data-density', 'compact');
    expect((rows(grid)[0] as HTMLElement).style.height).toBe('32px');
    expect(localStorage.getItem('rozklad.gradebook-view')).toContain('compact');
    await user.click(screen.getByRole('radio', { name: 'Звичайно' }));
  });
});

describe('Пошук студента (Ctrl+F) і ?student=', () => {
  it('Ctrl+F — у поле пошуку; знайдені рядки підсвічені; Enter — наступний; Esc — назад у сітку', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const grid = await screen.findByRole('grid', {}, { timeout: 5000 });
    const field = screen.getByRole('searchbox', { name: 'Знайти студента' });
    fireEvent.keyDown(window, { key: 'f', code: 'KeyF', ctrlKey: true });
    await waitFor(() => expect(field).toHaveFocus());

    const name = (rows(grid)[1]?.querySelector('[role="rowheader"] span[title]')?.textContent ?? '').split(' ')[0] as string;
    await user.type(field, name.toLocaleLowerCase('uk'));
    await waitFor(() => expect(grid.querySelectorAll('[data-marked="true"]').length).toBeGreaterThan(0));
    const found = grid.querySelectorAll('[data-marked="true"]').length;
    expect(screen.getByText(`1 з ${found}`)).toBeInTheDocument();
    expect(grid.querySelector('[data-marked="true"] [data-active-row="true"]')).not.toBeNull();

    await user.type(field, 'щось-якого-немає');
    expect(await screen.findByText('немає')).toBeInTheDocument();
    expect(grid.querySelectorAll('[data-marked="true"]')).toHaveLength(0);

    await user.keyboard('{Escape}');
    expect(field).toHaveValue('');
    await waitFor(() => expect(grid.contains(document.activeElement)).toBe(true));
  });

  it('?student= підсвічує рядок студента й робить його активним', async () => {
    const probe = renderGradebook();
    const grid = await screen.findByRole('grid', {}, { timeout: 5000 });
    const third = rows(grid)[2] as HTMLElement;
    const id = third.dataset.student as string;
    probe.unmount();

    renderGradebook(`?student=${id}`);
    const again = await screen.findByRole('grid', {}, { timeout: 5000 });
    await waitFor(() => expect(again.querySelector(`[data-student="${id}"]`)).toHaveAttribute('data-marked', 'true'));
    expect(again.querySelectorAll('[data-marked="true"]')).toHaveLength(1);
    await waitFor(() => expect(again.querySelector(`[data-student="${id}"] [data-active-row="true"]`)).not.toBeNull());
  });
});

describe('Вивантаження з «Ще дії» (J-07)', () => {
  it('Excel, Word, PDF і Excel усієї групи — через lib/files з назвою файлу', async () => {
    const user = userEvent.setup();
    renderGradebook();
    await screen.findByRole('grid', {}, { timeout: 5000 });
    const id = demoGradebookId('СТП');
    for (const [item, url] of [
      ['Excel (.xlsx)', `/me/journal/gradebooks/${id}/export.xlsx`],
      ['Word', `/me/journal/gradebooks/${id}/export.docx`],
      ['PDF для архіву', `/me/journal/gradebooks/${id}/export.pdf`],
    ] as const) {
      await user.click(screen.getByRole('button', { name: 'Ще дії з журналом' }));
      await user.click(await screen.findByRole('menuitem', { name: item }));
      await waitFor(() => expect(downloads.calls.at(-1)?.url).toBe(url));
    }
    expect(downloads.calls.map((call) => call.name)).toEqual(['4КІ1 СТП.xlsx', '4КІ1 СТП.docx', '4КІ1 СТП.pdf']);

    await user.click(screen.getByRole('button', { name: 'Ще дії з журналом' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Уся група в Excel — для Google Таблиць' }));
    await waitFor(() => expect(downloads.calls).toHaveLength(4));
    expect(downloads.calls[3]).toMatchObject({ url: expect.stringMatching(/^\/me\/journal\/groups\/.+\/export\.xlsx$/), name: '4КІ1 журнал.xlsx' });
    expect(downloads.calls[3]?.query).toMatchObject({ semesterId: expect.any(String) });
  });
});

describe('Коментар бачить студент (S-05, бік викладача)', () => {
  it('записаний з прапорцем коментар позначено більшим кутиком і в легенді', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const grid = await screen.findByRole('grid', {}, { timeout: 5000 });
    const cell = grid.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]') as HTMLElement;
    await user.click(cell);
    await user.click(screen.getByRole('button', { name: 'Коментар' }));
    const dialog = await screen.findByRole('dialog', { name: 'Коментар' });
    const text = within(dialog).getByRole('textbox', { name: /Текст коментаря/ });
    await user.clear(text);
    await user.type(text, 'Перездати звіт до пʼятниці');
    await user.click(within(dialog).getByRole('checkbox', { name: /Коментар бачить студент/ }));
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(cell.querySelector('[data-comment="public"]')).not.toBeNull(), { timeout: 5000 });
    expect(cell).toHaveAccessibleName(/коментар бачить студент: Перездати звіт до пʼятниці/);
    expect(screen.getByText('більший синій кутик — коментар бачить студент')).toBeInTheDocument();
  });
});
