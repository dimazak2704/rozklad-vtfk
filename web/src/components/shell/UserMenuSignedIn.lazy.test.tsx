import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type * as SessionModule from '@/auth/session';
import { renderWithProviders } from '@/test/render';
import { UserMenuSignedIn } from './UserMenuSignedIn';

/**
 * Вікно пароля — лінива частина коду (PERFORMANCE.md). Якщо вона не завантажилась (немає мережі), меню не падає
 * на сторінку помилки: тост, вікно закрите, наступне відкриття пробує ще раз.
 */
const chunk = vi.hoisted(() => ({ attempts: 0 }));
const notify = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn(), info: vi.fn(), warning: vi.fn() }));

vi.mock('@/components/ui/toast', () => ({ notify }));

vi.mock('./ChangePasswordDialog', () => {
  chunk.attempts += 1;
  // перша спроба — попереднє завантаження, коли меню відкрили; друга — саме вікно; обидві без мережі
  if (chunk.attempts <= 2) throw new Error('Failed to fetch dynamically imported module');
  return {
    ChangePasswordDialog: ({ open }: { open: boolean }) =>
      open ? <div role="dialog" aria-label="Змінити пароль" /> : null,
  };
});

vi.mock('@/auth/useCurrentUser', () => ({
  useCurrentUser: () => ({
    status: 'authenticated',
    user: { name: 'Кренцін Максим Дмитрович', username: 'krentsin' },
    isAdmin: false,
    isTeacher: true,
    isStudent: false,
    roles: ['TEACHER'],
    isDevBypass: false,
    signOut: () => undefined,
  }),
}));

vi.mock('@/auth/session', async (importOriginal) => ({
  ...(await importOriginal<typeof SessionModule>()),
  getAccessToken: () => Promise.resolve('test-access-token'),
  renewSession: () => Promise.resolve(),
}));

describe('лінива частина вікна пароля', () => {
  it('не завантажилась — тост замість сторінки помилки; наступна спроба відкриває вікно', async () => {
    const user = userEvent.setup();
    renderWithProviders(<UserMenuSignedIn variant="avatar" />, { route: '/me' });
    const trigger = screen.getByRole('button', { name: 'Обліковий запис: Кренцін Максим Дмитрович' });

    await user.click(trigger);
    await user.click(await screen.findByRole('menuitem', { name: 'Змінити пароль' }));
    await waitFor(
      () => expect(notify.error).toHaveBeenCalledWith('Не вдалося відкрити вікно пароля', undefined, expect.anything()),
      { timeout: 10_000 },
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    // меню живе далі
    expect(trigger).toBeInTheDocument();

    await user.click(trigger);
    await user.click(await screen.findByRole('menuitem', { name: 'Змінити пароль' }));
    expect(await screen.findByRole('dialog', { name: 'Змінити пароль' }, { timeout: 10_000 })).toBeInTheDocument();
    expect(notify.error).toHaveBeenCalledTimes(1);
  });
});
