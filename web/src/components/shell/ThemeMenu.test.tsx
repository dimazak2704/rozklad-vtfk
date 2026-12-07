import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useThemeStore } from '@/stores/theme';
import { ThemeMenu } from './ThemeMenu';

afterEach(() => {
  useThemeStore.getState().setPreference('system');
});

describe('ThemeMenu у підвалі: меню вантажиться на першу взаємодію', () => {
  it('до натискання — звичайна кнопка; Enter відкриває меню, вибір теми запамʼятовується', { timeout: 10_000 }, async () => {
    const user = userEvent.setup();
    render(<ThemeMenu />);
    const button = screen.getByRole('button', { name: 'Тема: як у системі' });
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(screen.queryByRole('menu')).toBeNull();

    button.focus();
    await user.keyboard('{Enter}');
    // частина коду вантажиться ліниво: під паралельним прогоном усього набору 1 с (типове) буває замало
    expect(await screen.findByRole('menu', {}, { timeout: 5000 })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitemradio', { name: 'Темна' }));

    expect(useThemeStore.getState().preference).toBe('dark');
    expect(screen.getByRole('button', { name: 'Тема: темна' })).toBeInTheDocument();
  });

  it('меню не завантажилось — кнопка перемикає теми по колу', async () => {
    vi.resetModules();
    vi.doMock('./ThemeMenuDropdown', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const { ThemeMenu: Fresh } = await import('./ThemeMenu');
    const { useThemeStore: store } = await import('@/stores/theme');
    const user = userEvent.setup();
    render(<Fresh />);
    await user.click(screen.getByRole('button', { name: 'Тема: як у системі' }));
    await vi.waitFor(() => expect(screen.getByRole('button')).not.toHaveAttribute('aria-haspopup'));
    await user.click(screen.getByRole('button'));
    expect(store.getState().preference).toBe('light');
    expect(screen.getByRole('button', { name: 'Тема: світла' })).toBeInTheDocument();
    vi.doUnmock('./ThemeMenuDropdown');
  });
});
