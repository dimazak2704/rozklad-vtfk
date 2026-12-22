import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { CalendarPeriod, CalendarWeek } from '@/api/calendar';
import { addDays } from '@/lib/date';
import { renderWithProviders } from '@/test/render';
import { fitStep } from './bar-style';
import { groupsByCourseOf } from './semester-gantt';
import { SemesterGantt } from './SemesterGantt';

const weeks = Array.from({ length: 18 }, (_, i) => ({
  weekNumber: i + 1,
  weekStart: addDays('2026-08-31', i * 7),
  weekEnd: addDays('2026-08-31', i * 7 + 4),
  parity: i % 2 === 0 ? 'NUMERATOR' : 'DENOMINATOR',
  computedParity: i % 2 === 0 ? 'NUMERATOR' : 'DENOMINATOR',
  overridden: i === 13,
})) as unknown as CalendarWeek[];

const ki1 = { id: 'g1', code: '4КІ1', course: 4 };
const ki2 = { id: 'g2', code: '4КІ2', course: 4 };
const base = { semesterId: 's', kind: 'PRACTICE', studyMode: null, courses: null, version: 0, orderNote: null } as const;
const ns = {
  ...base,
  id: 'ns',
  title: 'Основи національного спротиву',
  startsOn: '2026-11-30',
  endsOn: '2026-12-11',
  scope: 'GROUPS',
  groupIds: [ki2.id],
  groups: [ki2],
  orderNote: '4КІ2 – Основи національного спротиву з 30.11.26р. по 11.12.26 р., ауд. 401',
  room: { id: 'r', name: '401', type: 'CLASSROOM' },
  periodKind: { id: 'k-ns', code: 'НС', name: 'Національний спротив', color: null, effect: 'SUSPEND' },
} as unknown as CalendarPeriod;
const holidays = {
  ...base,
  id: 'hol',
  title: 'Канікули',
  startsOn: '2026-12-28',
  endsOn: '2026-12-30',
  scope: 'ALL',
  groupIds: null,
  groups: [],
  periodKind: { id: 'k-k', code: 'К', name: 'Канікули', color: '#FFFFCC', effect: 'DAY_OFF' },
} as unknown as CalendarPeriod;
const groupsByCourse = groupsByCourseOf([ki1, ki2], []);

function renderGantt(today = '2026-12-03', onOpenPeriod = vi.fn()) {
  renderWithProviders(
    <SemesterGantt weeks={weeks} periods={[ns, holidays]} today={today} groupsByCourse={groupsByCourse} onToggleWeek={vi.fn()} onOpenPeriod={onOpenPeriod} />,
  );
  return onOpenPeriod;
}

describe('графік семестру', () => {
  it('keeps period codes in sight and opens the symbol guide on demand', async () => {
    renderGantt();
    const guide = screen.getByText('Кольори й позначки');
    expect(screen.getByRole('list', { name: 'Позначення графіка' })).toBeVisible();
    expect(screen.getByText('парність змінено вручну')).not.toBeVisible();
    await userEvent.click(guide);
    expect(screen.getByText('парність змінено вручну')).toBeVisible();
  });

  it('легенда розшифровує коди видів семестру: вузька смуга показує лише код', () => {
    renderGantt();
    const legend = screen.getByRole('list', { name: 'Позначення графіка' });
    const codes = [...legend.querySelectorAll('[data-legend-code]')].map((item) => item.textContent);
    expect(codes).toEqual(['К— канікули', 'НС— національний спротив']);
  });

  it('коротка смуга з кольором виду: коли код з крапкою не вміщується — лишається код, а не порожнє коло', () => {
    renderGantt();
    const bar = screen.getByRole('button', { name: /^Канікули, усі групи/ });
    const code = bar.querySelector('[data-bar-code]');
    expect(code).toHaveTextContent('К');
    // код без крапки з'являється саме там, де ховається пара «крапка + код»
    expect(code!.className).toContain(`@max-[${fitStep('К', true)}rem]/bar:inline`);
    expect(bar.querySelector('[data-color]')!.className).toContain(`@max-[${fitStep('К', true)}rem]/bar:hidden`);
  });

  it('смуга — кнопка з повною назвою; наведення показує картку (дати, тривалість, що зараз), натиск відкриває період', async () => {
    const user = userEvent.setup();
    const open = renderGantt();
    const bar = screen.getByRole('button', { name: 'Національний спротив, 4КІ2: 30 листопада – 11 грудня. Відкрити період' });
    await user.hover(bar);
    const card = await screen.findByRole('dialog', { name: 'Період: Основи національного спротиву' }, { timeout: 3000 });
    expect(card).toHaveTextContent('10 навчальних днів');
    expect(card).toHaveTextContent('Іде зараз, ще 7 навчальних днів');
    expect(card).toHaveTextContent('ауд. 401');
    await user.click(bar);
    expect(open).toHaveBeenCalledWith(ns);
  });

  it('натиск після наведення закриває картку, а не «закріплює» її над формою періоду', async () => {
    const user = userEvent.setup();
    const open = renderGantt();
    const bar = screen.getByRole('button', { name: /^Національний спротив, 4КІ2/ });
    await user.hover(bar);
    await screen.findByRole('dialog', { name: 'Період: Основи національного спротиву' }, { timeout: 3000 });
    await user.click(bar);
    expect(open).toHaveBeenCalledWith(ns);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Період: Основи національного спротиву' })).not.toBeInTheDocument());
  });

  it('курс розгортається в групи: кнопка з aria-expanded, у рядку групи — її період', async () => {
    const user = userEvent.setup();
    renderGantt();
    const course = screen.getByRole('button', { name: /4 курс/ });
    expect(course).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('group', { name: '4КІ2' })).not.toBeInTheDocument();
    await user.click(course);
    expect(course).toHaveAttribute('aria-expanded', 'true');
    const row = screen.getByRole('group', { name: '4КІ2' });
    expect(within(row).getByRole('button', { name: /^Національний спротив/ })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: '4КІ1' })).queryAllByRole('button')).toHaveLength(0);
  });

  it('канікули для всіх — у рядку «Увесь коледж» і штрихуванням через усі рядки', () => {
    renderGantt();
    expect(within(screen.getByRole('group', { name: 'Увесь коледж' })).getByRole('button', { name: /^Канікули, усі групи/ })).toBeInTheDocument();
    expect(screen.getByTestId('gantt-day-off')).toHaveStyle({ left: `${(85 / 90) * 100}%` });
  });

  it('лінія «сьогодні» — лише коли сьогодні в семестрі; поточний тиждень позначено, змінений вручну — пунктиром', () => {
    renderGantt();
    expect(screen.getByTestId('gantt-today')).toBeInTheDocument();
    const current = screen.getByRole('button', { name: /^14 тиждень.*Меню тижня/ });
    expect(current).toHaveAttribute('aria-current', 'date');
    expect(current).toHaveAttribute('data-overridden', 'true');
    expect(current).toHaveClass('border-dashed');
  });

  it('поза семестром лінії «сьогодні» немає', () => {
    renderGantt('2027-02-01');
    expect(screen.queryByTestId('gantt-today')).not.toBeInTheDocument();
    expect(screen.queryByText('Сьогодні')).not.toBeInTheDocument();
  });

  it('підпис показується лише тоді, коли влазить цілим: поріг росте з довжиною й крапкою виду', () => {
    expect(fitStep('НС', false)).toBe('1');
    expect(fitStep('4КІ2 · НС', false)).toBe('4');
    expect(Number(fitStep('Сесія', true))).toBeGreaterThan(Number(fitStep('Сесія', false)));
    expect(fitStep('x'.repeat(100), false)).toBe('16');
  });
});
