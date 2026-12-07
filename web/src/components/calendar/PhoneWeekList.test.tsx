import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CalendarPeriod, CalendarWeek } from '@/api/calendar';
import { addDays } from '@/lib/date';
import { renderWithProviders } from '@/test/render';
import { groupsByCourseOf } from './semester-gantt';
import { PhoneWeekList } from './PhoneWeekList';

const weeks = Array.from({ length: 6 }, (_, i) => ({
  weekNumber: i + 1,
  weekStart: addDays('2026-11-02', i * 7),
  weekEnd: addDays('2026-11-02', i * 7 + 4),
  parity: i % 2 === 0 ? 'NUMERATOR' : 'DENOMINATOR',
  computedParity: i % 2 === 0 ? 'NUMERATOR' : 'DENOMINATOR',
  overridden: false,
})) as unknown as CalendarWeek[];

const ki2 = { id: 'g2', code: '4КІ2', course: 4 };
const ns = {
  id: 'ns',
  semesterId: 's',
  kind: 'PRACTICE',
  title: 'Основи національного спротиву',
  startsOn: '2026-11-30',
  endsOn: '2026-12-11',
  studyMode: null,
  orderNote: null,
  scope: 'GROUPS',
  courses: null,
  groupIds: [ki2.id],
  groups: [ki2],
  periodKind: { id: 'k', code: 'НС', name: 'Національний спротив', color: null, effect: 'SUSPEND' },
  version: 0,
} as unknown as CalendarPeriod;

function renderList(today: string, onOpenPeriod = vi.fn()) {
  renderWithProviders(
    <PhoneWeekList weeks={weeks} periods={[ns]} today={today} groupsByCourse={groupsByCourseOf([ki2, { id: 'g1', code: '4КІ1', course: 4 }], [])} onToggleWeek={vi.fn()} onOpenPeriod={onOpenPeriod} />,
  );
  return onOpenPeriod;
}

describe('тижні семестру на телефоні', () => {
  it('починаються з поточного тижня: минулі — за кнопкою', async () => {
    const user = userEvent.setup();
    renderList('2026-12-03');
    const list = screen.getByRole('list', { name: 'Тижні семестру' });
    expect(within(list).getAllByRole('listitem', { current: 'date' })).toHaveLength(1);
    expect(within(list).queryByText('2–6 листопада')).not.toBeInTheDocument();
    const more = screen.getByRole('button', { name: 'Показати минулі тижні (4)' });
    expect(more).toHaveAttribute('aria-expanded', 'false');
    await user.click(more);
    expect(within(list).getByText('2–6 листопада')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Сховати минулі тижні' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('період названо в кожному тижні, де він іде, — і в тому, куди він перейшов', async () => {
    const user = userEvent.setup();
    const open = renderList('2026-11-30');
    const week5 = screen.getByRole('list', { name: 'Періоди 5 тижня' });
    expect(within(week5).getByRole('button')).toHaveTextContent('4КІ2 · 30.11–11.12');
    const week6 = screen.getByRole('list', { name: 'Періоди 6 тижня' });
    expect(within(week6).getByRole('button')).toHaveTextContent('триває з 30.11 до 11.12');
    await user.click(within(week6).getByRole('button', { name: /Основи національного спротиву/ }));
    expect(open).toHaveBeenCalledWith(ns);
  });

  it('парність — у шапці тижня поруч із датами, а періоди — під нею на всю ширину', () => {
    renderList('2026-11-30');
    const parity = screen.getByRole('button', { name: '5 тиждень: чисельник. Меню тижня' });
    const header = parity.closest('[data-week-header]') as HTMLElement;
    expect(header).not.toBeNull();
    expect(header).toHaveTextContent('30 листопада – 4 грудня');
    // список періодів — не в шапці, а окремим рядком картки
    const periods = screen.getByRole('list', { name: 'Періоди 5 тижня' });
    expect(header).not.toContainElement(periods);
    expect(periods.parentElement).toBe(header.parentElement);
  });

  it('семестр минув — нічого не ховаємо', () => {
    renderList('2027-01-20');
    expect(screen.queryByRole('button', { name: /минулі тижні/ })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /Меню тижня/ })).toHaveLength(6);
  });
});
