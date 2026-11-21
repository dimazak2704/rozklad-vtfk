import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { GradebookDto } from '@/api/types';
import { ConfirmDialogHost } from '@/components/ui';
import { demoGradebookId } from '@/mocks/handlers/gradebook';
import { renderWithProviders } from '@/test/render';
import GradebookPage from './GradebookPage';

/** Сторінка журналу, хвиля 1f (OWNER-FEEDBACK 2026-11-20): тема пари, колір стовпця, журнали групи, шкала. */
function renderGradebook() {
  return renderWithProviders(
    <>
      <Routes>
        <Route path="/me/journal/:gradebookId" element={<GradebookPage />} />
      </Routes>
      <ConfirmDialogHost />
    </>,
    { route: `/me/journal/${demoGradebookId('СТП')}` },
  );
}

vi.setConfig({ testTimeout: 20_000 });

beforeEach(() => {
  Element.prototype.setPointerCapture ??= () => undefined;
  // четвер 19.11.2026, 10:00 у Києві
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});

afterEach(() => vi.useRealTimers());

async function openStartCell() {
  const grid = await screen.findByRole('grid', {}, { timeout: 5000 });
  const cell = grid.querySelector<HTMLElement>('[role="gridcell"][tabindex="0"]') as HTMLElement;
  return { grid, cell, col: Number((cell.dataset.pos ?? '').split(':')[1]) };
}

async function menu(user: ReturnType<typeof userEvent.setup>, item: string) {
  await user.click(screen.getByRole('button', { name: 'Ще дії з журналом' }));
  await user.click(await screen.findByRole('menuitem', { name: item }));
}

describe('Журнал: тема пари, колір стовпця, журнали групи', () => {
  it('шапка називає шкалу журналу', async () => {
    renderGradebook();
    expect(await screen.findByText('· шкала 1–12')).toBeInTheDocument();
  });

  it('«Тема пари…»: тему записано, її видно в підписі шапки й у рядку під сіткою', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, col } = await openStartCell();
    await user.click(cell);
    await menu(user, 'Тема пари…');
    const dialog = await screen.findByRole('dialog', { name: 'Тема пари' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Тема' }), 'Патерни: спостерігач');
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Тема пари' })).not.toBeInTheDocument());
    await waitFor(() => expect(grid.querySelector(`[data-pos="0:${col}"]`)).toHaveAccessibleName(/; тема: Патерни: спостерігач$/));
    expect(screen.getByText(/тема: Патерни: спостерігач/)).toBeInTheDocument();
  });

  it('тему тим часом змінив інший викладач: 409, текст лишається, видно тему з журналу', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { cell, col } = await openStartCell();
    await user.click(cell);
    await menu(user, 'Тема пари…');
    const dialog = await screen.findByRole('dialog', { name: 'Тема пари' });
    await user.type(within(dialog).getByRole('textbox', { name: 'Тема' }), 'Моя тема');
    // «з іншого компʼютера»
    const gradebook = await api.get<GradebookDto>(`/me/journal/gradebooks/${demoGradebookId('СТП')}`);
    const columns = gradebook.columns.filter((c) => c.state !== 'HIDDEN');
    const sorted = [...columns].sort((a, b) => a.date.localeCompare(b.date) || a.position - b.position || a.subgroupNumber - b.subgroupNumber);
    await api.put(`/me/journal/columns/${sorted[col]?.id ?? ''}/log`, { topic: 'Чужа тема', version: null });

    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Тему щойно змінив хтось інший');
    expect(within(dialog).getByRole('textbox', { name: 'Тема' })).toHaveValue('Моя тема');
    expect(await within(dialog).findByText('«Чужа тема»')).toBeInTheDocument();
    // друга спроба — з новою версією
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Тема пари' })).not.toBeInTheDocument());
  });

  it('«Колір стовпця…»: заливка стовпця й пояснення в легенді', async () => {
    const user = userEvent.setup();
    renderGradebook();
    const { grid, cell, col } = await openStartCell();
    await user.click(cell);
    await menu(user, 'Колір стовпця…');
    const dialog = await screen.findByRole('dialog', { name: 'Колір стовпця' });
    await user.click(within(dialog).getByRole('radio', { name: 'Бірюзовий' }));
    await user.type(within(dialog).getByRole('textbox', { name: 'Що означає колір' }), 'практичні');
    await user.click(within(dialog).getByRole('button', { name: 'Зберегти' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Колір стовпця' })).not.toBeInTheDocument());
    await waitFor(() => expect(grid.querySelector(`[data-pos="1:${col}"]`)).toHaveAttribute('data-colour', 'teal'));
    const legend = screen.getByRole('region', { name: 'Умовні позначення' });
    expect(within(legend).getByText('Бірюзовий стовпець')).toBeInTheDocument();
    expect(legend).toHaveTextContent('— практичні');
    // демо «Модуль 1» уже фіолетовий з поясненням
    expect(legend).toHaveTextContent('Фіолетовий стовпець— модульний контроль');
  });

  it('«Інші журнали групи»: свій журнал позначено, чужі відкриваються для перегляду', async () => {
    const user = userEvent.setup();
    renderGradebook();
    await openStartCell();
    await menu(user, 'Інші журнали групи');
    const list = await screen.findByRole('list', { name: 'Журнали групи 4КІ1' });
    // фокус переходить у шторку, а не лишається на кнопці меню за нею
    const drawer = screen.getByRole('dialog', { name: 'Журнали групи 4КІ1' });
    await waitFor(() => expect(within(drawer).getByRole('button', { name: 'Закрити' })).toHaveFocus());
    const here = within(list).getByRole('link', { name: /Сучасні технології проєктування/ });
    expect(here).toHaveAttribute('aria-current', 'page');
    expect(here).toHaveTextContent('Ви тут');
    const english = within(list).getByRole('link', { name: /Іноземна мова|Ін\.мова|Англ/ });
    expect(english).toHaveTextContent('Лише перегляд');
    expect(english.getAttribute('href')).toBe(`/me/journal/${demoGradebookId('Ін.мова')}`);
  });
});
