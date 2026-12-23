import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useThemeStore } from '@/stores/theme';
import { renderWithProviders } from '@/test/render';
import { ThemeSwitch } from './ThemeSwitch';

const preference = () => useThemeStore.getState().preference;

/** Система хоче темну тему: як у телефона чи компʼютера з нічним режимом. */
function darkSystem() {
  const original = window.matchMedia;
  vi.spyOn(window, 'matchMedia').mockImplementation((query) => ({
    ...original.call(window, query),
    matches: query === '(prefers-color-scheme: dark)',
  }));
}

afterEach(() => {
  vi.restoreAllMocks();
  useThemeStore.getState().setPreference('system');
});

describe('ThemeSwitch: тумблер теми в шапці', () => {
  it('система світла: перше натискання вмикає темну, друге повертає «як у системі»', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ThemeSwitch />);
    const toggle = screen.getByRole('switch', { name: 'Темна тема' });
    expect(toggle).not.toBeChecked();

    await user.click(toggle);
    expect(toggle).toBeChecked();
    expect(preference()).toBe('dark');

    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(preference()).toBe('system');
  });

  it('система темна: тумблер уже ввімкнено, натискання вмикає світлу', async () => {
    darkSystem();
    const user = userEvent.setup();
    renderWithProviders(<ThemeSwitch />);
    const toggle = screen.getByRole('switch', { name: 'Темна тема' });
    expect(toggle).toBeChecked();

    await user.click(toggle);
    expect(toggle).not.toBeChecked();
    expect(preference()).toBe('light');
  });

  it('перемикається пробілом з клавіатури', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ThemeSwitch />);
    await user.tab();
    expect(screen.getByRole('switch', { name: 'Темна тема' })).toHaveFocus();
    await user.keyboard(' ');
    expect(preference()).toBe('dark');
  });
});
