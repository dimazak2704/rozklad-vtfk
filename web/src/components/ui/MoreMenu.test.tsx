import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';

describe('MoreMenu: меню «⋯» окремою частиною коду', () => {
  it('до натискання — лише кнопка; ↓ з клавіатури відкриває меню, пункт виконує дію', async () => {
    const { MoreMenu } = await import('./MoreMenu');
    const share = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<MoreMenu items={[{ label: 'Поділитися', onSelect: share }]} />);
    const button = screen.getByRole('button', { name: 'Ще дії' });
    expect(button).toHaveAttribute('aria-haspopup', 'menu');
    expect(screen.queryByRole('menu')).toBeNull();

    button.focus();
    await user.keyboard('{ArrowDown}');
    await user.click(await screen.findByRole('menuitem', { name: 'Поділитися' }));
    expect(share).toHaveBeenCalledOnce();
  });

  it('меню не завантажилось — ті самі пункти простим списком', async () => {
    vi.resetModules();
    vi.doMock('./MoreMenuDropdown', () => {
      throw new Error('Failed to fetch dynamically imported module');
    });
    const { MoreMenu } = await import('./MoreMenu');
    const print = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<MoreMenu items={[{ label: 'Друкувати', onSelect: print }, { label: 'Про систему', to: '/about' }]} />);
    await user.click(screen.getByRole('button', { name: 'Ще дії' }));
    await user.click(await screen.findByRole('button', { name: 'Друкувати' }));
    expect(print).toHaveBeenCalledOnce();
    expect(screen.queryByRole('link', { name: 'Про систему' })).toBeNull();

    await user.click(screen.getByRole('button', { name: 'Ще дії' }));
    expect(screen.getByRole('link', { name: 'Про систему' })).toHaveAttribute('href', '/about');
    vi.doUnmock('./MoreMenuDropdown');
  });
});
