import { act, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { useCommandStore } from '@/stores/commands';
import { renderWithProviders } from '@/test/render';
import { CommandPaletteHost } from './CommandPaletteHost';

const code = vi.hoisted(() => ({ missing: true }));
const error = vi.hoisted(() => vi.fn());
vi.mock('../ui/toast', () => ({ notify: { error } }));
vi.mock('./CommandPalette', () => ({
  get CommandPalette() {
    if (code.missing) throw new TypeError('Failed to fetch dynamically imported module');
    return () => <p>Палітра</p>;
  },
}));

afterEach(() => act(() => useCommandStore.getState().setOpen(false)));

it('пошук не завантажився: сторінка лишається, є пояснення, а наступне відкриття пробує знову', async () => {
  renderWithProviders(
    <>
      <p>Сторінка</p>
      <CommandPaletteHost />
    </>,
  );
  act(() => useCommandStore.getState().setOpen(true));
  await vi.waitFor(() => expect(error).toHaveBeenCalledWith('Не вдалося відкрити пошук', undefined, expect.anything()));
  expect(useCommandStore.getState().open).toBe(false);
  expect(screen.getByText('Сторінка')).toBeInTheDocument();
  code.missing = false;
  act(() => useCommandStore.getState().setOpen(true));
  expect(await screen.findByText('Палітра')).toBeInTheDocument();
});
