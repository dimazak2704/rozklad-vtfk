import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import type { CalendarSemester } from '@/api/calendar';
import { ACTIVE_SEMESTER } from '@/mocks/fixtures/calendar';
import { renderWithProviders } from '@/test/render';
import { DeriveDialog } from './DeriveDialog';

const WAIT = { timeout: 10_000 };

describe('вивести навантаження з розкладу', () => {
  it('пояснює чинне правило плану й що саме перезапишеться, до натискання «Вивести»', { timeout: 20_000 }, async () => {
    renderWithProviders(<DeriveDialog semester={ACTIVE_SEMESTER as CalendarSemester} open onOpenChange={() => undefined} />);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleDescription(/План рахується лише за тижні теорії групи/);
    expect(dialog).not.toHaveTextContent('навчальні тижні');
    expect(await screen.findByText(/Оновлюються лише записи з джерелом «З розкладу»/, undefined, WAIT)).toHaveTextContent('буде прибрано');
  });

  it('кількість занять версії — з узгодженим відмінком', { timeout: 20_000 }, async () => {
    const user = userEvent.setup();
    renderWithProviders(<DeriveDialog semester={ACTIVE_SEMESTER as CalendarSemester} open onOpenChange={() => undefined} />);
    await user.click(await screen.findByRole('combobox', { name: /Версія розкладу/ }, WAIT));
    const options = await screen.findAllByRole('option');
    for (const option of options) {
      const count = /(\d+)\u00a0(заняття|занять)/.exec(option.textContent ?? '');
      expect(count).not.toBeNull();
      const n = Number(count?.[1]);
      const few = n % 10 >= 1 && n % 10 <= 4 && !(n % 100 >= 11 && n % 100 <= 14);
      expect(count?.[2]).toBe(few ? 'заняття' : 'занять');
    }
  });
});
