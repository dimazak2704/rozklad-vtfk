import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { groupNamed } from '@/mocks/fixtures';
import StudentsPage from '@/pages/admin/StudentsPage';
import { renderWithProviders } from '@/test/render';
import { STACKED_QUERY } from './SubgroupAssignment';

const group = groupNamed('4КІ1');

/** Телефон вужчий за 640 px: збігається лише запит складеного рядка. */
function asNarrowPhone() {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (query: string) =>
      ({
        matches: query === STACKED_QUERY,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-19T08:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('підгрупи на телефоні', () => {
  it('рядок складений: імʼя, під ним перемикач на всю ширину; вибір позначає зміну', async () => {
    asNarrowPhone();
    const user = userEvent.setup();
    renderWithProviders(<StudentsPage />, { route: `/admin/students?group=${group.id}&view=subgroups` });

    const list = await screen.findByRole('list', { name: `Підгрупи студентів ${group.code}` });
    expect(screen.queryByRole('table', { name: `Підгрупи студентів ${group.code}` })).not.toBeInTheDocument();
    const first = within(list).getAllByRole('listitem')[0] as HTMLElement;
    const toggle = within(first).getByRole('radiogroup', { name: /^Підгрупа: / });
    const pressed = within(toggle).getAllByRole('radio').find((item) => item.getAttribute('aria-checked') === 'true');
    const target = within(toggle).getAllByRole('radio').find((item) => item !== pressed && item.textContent?.trim() !== 'Без поділу') as HTMLElement;
    await user.click(target);

    expect(screen.getByText(/змінено 1\sстудент/)).toBeInTheDocument();
    expect(within(first).getByText(/^було: /)).toBeInTheDocument();
  });
});
