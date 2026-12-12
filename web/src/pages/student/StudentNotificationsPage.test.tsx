import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { NotifyPreferencesDto } from '@/api/notify-preferences';
import { setMockTelegram } from '@/mocks/features';
import { apiPath } from '@/mocks/kit';
import { resetMockStores } from '@/mocks/store';
import { renderWithProviders } from '@/test/render';
import StudentNotificationsPage from './StudentNotificationsPage';

const WAIT = { timeout: 4_000 };
const AS_STUDENT = '?mockRole=STUDENT';

beforeEach(() => {
  resetMockStores();
  // мок налаштувань бачить роль із прапорця в адресі сторінки
  window.history.replaceState(null, '', `/s/notifications${AS_STUDENT}`);
});
afterEach(() => window.history.replaceState(null, '', '/'));

describe('«Сповіщення» студента', () => {
  it('лише свої види, без пошти; Telegram — лише особистий чат', async () => {
    setMockTelegram(true);
    renderWithProviders(<StudentNotificationsPage />, { route: '/s/notifications' });
    expect(screen.getByRole('heading', { level: 1, name: 'Сповіщення' })).toBeInTheDocument();
    expect(await screen.findByRole('switch', { name: 'Нові оцінки — Telegram' }, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: 'Листи на пошту' })).not.toBeInTheDocument();
    expect(screen.queryByText('Вам поставили заміну')).not.toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Загальне', 'Навчання', 'Документи']);
    expect(screen.getByText(/Telegram надсилає лише в особистий чат з ботом/)).toBeInTheDocument();
    // «Документ готовий» у застосунку не вимикається
    const document = screen.getByText('Документ готовий').closest('li')!;
    expect(within(document).getByText('Завжди')).toBeInTheDocument();
  });

  it('«Нові оцінки» раз на день: вибір зберігається для студента', async () => {
    const user = userEvent.setup();
    renderWithProviders(<StudentNotificationsPage />, { route: '/s/notifications' });
    const group = await screen.findByRole('radiogroup', { name: 'Нові оцінки — коли' }, WAIT);
    await user.click(within(group).getByRole('radio', { name: 'Раз на день' }));
    await waitFor(async () => {
      const prefs = (await fetch(apiPath(`/notify/preferences/me${AS_STUDENT}`)).then((r) => r.json())) as NotifyPreferencesDto;
      expect(prefs.kinds.find((k) => k.kind === 'STUDENT_GRADES_DIGEST')?.digestMode).toBe('DAILY');
    });
  });

  it('без бота — ні стовпця Telegram, ні рядка про чат', async () => {
    renderWithProviders(<StudentNotificationsPage />, { route: '/s/notifications' });
    expect(await screen.findByRole('switch', { name: 'Нові оцінки — У застосунку' }, WAIT)).toBeInTheDocument();
    expect(screen.queryByRole('switch', { name: /— Telegram$/ })).not.toBeInTheDocument();
    expect(screen.queryByText(/Telegram/)).not.toBeInTheDocument();
  });
});
