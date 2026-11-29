import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, Routes } from 'react-router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type * as Toast from '@/components/ui/toast';
import { renderWithProviders } from '@/test/render';
import GroupSchedulePage from '@/pages/public/GroupSchedulePage';

const notifyError = vi.hoisted(() => vi.fn());

vi.mock('@/components/ui/toast', async (importOriginal) => {
  const actual = await importOriginal<typeof Toast>();
  return { ...actual, notify: { ...actual.notify, error: notifyError } };
});
// обидва вікна не завантажились (немає мережі, сайт оновили)
vi.mock('./CalendarDialog', () => {
  throw new Error('chunk failed');
});
vi.mock('./QrDoorDialog', () => {
  throw new Error('chunk failed');
});

beforeEach(() => notifyError.mockClear());

describe('Вікна сторінки розкладу, що не завантажились', () => {
  it('кожне вікно, що не завантажилось, пояснює це вже з першого натискання', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <Routes>
        <Route path="/g/:code" element={<GroupSchedulePage />} />
      </Routes>,
      { route: '/g/4КІ1?view=week&date=2026-11-12' },
    );

    const more = await screen.findByRole('button', { name: 'Ще дії' }, { timeout: 5000 });
    await user.click(more);
    await user.click(await screen.findByRole('menuitem', { name: 'Додати в календар…' }));
    await vi.waitFor(() => expect(notifyError).toHaveBeenCalledTimes(1));

    // друге вікно падає вже після першого: людина однаково отримує пояснення, а не тишу
    await user.click(screen.getByRole('button', { name: 'Ще дії' }));
    await user.click(await screen.findByRole('menuitem', { name: 'QR-код для дверей' }));
    await vi.waitFor(() => expect(notifyError).toHaveBeenCalledTimes(2));
    expect(notifyError).toHaveBeenLastCalledWith('Не вдалося відкрити вікно', undefined, expect.anything());
  });
});
