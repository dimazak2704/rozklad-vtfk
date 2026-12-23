import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { describe, expect, it, vi } from 'vitest';

/** Довідка стежить за адресою, тож живе всередині маршрутизатора, як у RootLayout. */
function renderInRouter(host: ReactElement) {
  const router = createMemoryRouter([{ path: '*', element: host }], { initialEntries: ['/admin', '/admin/changes'], initialIndex: 1 });
  render(<RouterProvider router={router} />);
  return router;
}

describe('ShortcutsHost: довідка зі скорочень окремою частиною коду', () => {
  it('«?» відкриває довідку, хоча код вікна на старті не вантажився', { timeout: 10_000 }, async () => {
    const { ShortcutsHost } = await import('./ShortcutsHost');
    renderInRouter(<ShortcutsHost />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.keyboard('?');
    // частина коду вантажиться ліниво: під паралельним прогоном усього набору 1 с (типове) буває замало
    expect(await screen.findByRole('dialog', { name: 'Клавіатурні скорочення' }, { timeout: 5000 })).toBeInTheDocument();
  });

  it('«Назад» браузера закриває довідку разом зі сторінкою, до якої вона належала', { timeout: 10_000 }, async () => {
    const { ShortcutsHost } = await import('./ShortcutsHost');
    const router = renderInRouter(<ShortcutsHost />);
    await userEvent.keyboard('?');
    await screen.findByRole('dialog', { name: 'Клавіатурні скорочення' }, { timeout: 5000 });
    await act(() => router.navigate(-1));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(router.state.location.pathname).toBe('/admin');
  });

  it('вікно не завантажилось — довідка закривається і людина бачить пояснення', async () => {
    vi.resetModules();
    vi.doMock('./ShortcutsDialog', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const notify = { error: vi.fn() };
    vi.doMock('../ui/toast', () => ({ notify }));
    const { ShortcutsHost } = await import('./ShortcutsHost');
    const { useShortcutsStore } = await import('@/stores/shortcuts');
    renderInRouter(<ShortcutsHost />);
    act(() => useShortcutsStore.getState().setHelpOpen(true));
    await vi.waitFor(() => expect(notify.error).toHaveBeenCalledWith('Не вдалося відкрити довідку зі скорочень', undefined, expect.anything()));
    expect(useShortcutsStore.getState().helpOpen).toBe(false);
    vi.doUnmock('./ShortcutsDialog');
    vi.doUnmock('../ui/toast');
  });
});
