import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';

describe('ShortcutsHost: довідка зі скорочень окремою частиною коду', () => {
  it('«?» відкриває довідку, хоча код вікна на старті не вантажився', { timeout: 10_000 }, async () => {
    const { ShortcutsHost } = await import('./ShortcutsHost');
    render(<ShortcutsHost />);
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.keyboard('?');
    // частина коду вантажиться ліниво: під паралельним прогоном усього набору 1 с (типове) буває замало
    expect(await screen.findByRole('dialog', { name: 'Клавіатурні скорочення' }, { timeout: 5000 })).toBeInTheDocument();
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
    render(<ShortcutsHost />);
    act(() => useShortcutsStore.getState().setHelpOpen(true));
    await vi.waitFor(() => expect(notify.error).toHaveBeenCalledWith('Не вдалося відкрити довідку зі скорочень', undefined, expect.anything()));
    expect(useShortcutsStore.getState().helpOpen).toBe(false);
    vi.doUnmock('./ShortcutsDialog');
    vi.doUnmock('../ui/toast');
  });
});
