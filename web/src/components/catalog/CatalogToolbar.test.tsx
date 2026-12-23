import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { CatalogToolbar } from './CatalogToolbar';

const NOUN = ['група', 'групи', 'груп'] as const;

function renderToolbar(props: { search?: string; total?: number; filtered?: boolean; onSearch?: (value: string) => void; onReset?: () => void }) {
  return renderWithProviders(
    <CatalogToolbar
      search={props.search ?? ''}
      onSearch={props.onSearch ?? (() => undefined)}
      placeholder="Група або куратор"
      searchLabel="Пошук групи"
      total={props.total}
      noun={NOUN}
      filtered={props.filtered ?? false}
      onReset={props.onReset ?? (() => undefined)}
    />,
  );
}

describe('CatalogToolbar', () => {
  it('знайдено кілька: число й «Показати всі» під полем', async () => {
    const onReset = vi.fn();
    renderToolbar({ search: '4к', total: 3, filtered: true, onReset });
    expect(screen.getByText(/^Знайдено:\s3\sгрупи$/)).toBeVisible();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Показати всі' }));
    expect(onReset).toHaveBeenCalledOnce();
  });

  it.each([
    [1, 'група'],
    [11, 'груп'],
    [21, 'група'],
    [22, 'групи'],
    [101, 'група'],
  ])('%i — «%s»', (total, word) => {
    renderToolbar({ search: '4к', total, filtered: true });
    expect(screen.getByText(new RegExp(`^Знайдено:\\s${total}\\s${word}$`))).toBeVisible();
  });

  it('нуль: «немає» й «Показати всі» каже порожній стан таблиці, тут — лише число для читача екрана', () => {
    renderToolbar({ search: 'щщщзз', total: 0, filtered: true });
    expect(screen.getByText(/^Знайдено:\s0\sгруп$/)).toHaveClass('sr-only');
    expect(screen.queryByRole('button', { name: 'Показати всі' })).not.toBeInTheDocument();
  });

  it('пошук має один хрестик — свій «Очистити пошук», рідний хрестик Chromium схований', async () => {
    const onSearch = vi.fn();
    renderToolbar({ search: 'щщщзз', onSearch });
    expect(screen.getByRole('searchbox', { name: 'Пошук групи' })).toHaveClass('[&::-webkit-search-cancel-button]:hidden');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Очистити пошук' }));
    expect(onSearch).toHaveBeenCalledWith('');
  });
});
