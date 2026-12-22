import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { notify } from '@/components/ui';
import { renderWithProviders } from '@/test/render';
import { WeekNav } from './WeekNav';

/** Клітинка дня в календарі (react-day-picker позначає її `data-day`). */
function dayCell(grid: HTMLElement, iso: string): HTMLElement {
  const cell = grid.querySelector<HTMLElement>(`[data-day="${iso}"]`);
  if (!cell) throw new Error(`Немає дня ${iso} у календарі`);
  return cell;
}

// гостю відкрито з четверга, 5 листопада: розклад — цілими тижнями, тобто з понеділка, 2 листопада
const MIN_DATE = '2026-11-05';
const TODAY = '2026-11-12';

describe('WeekNav: увечері в пʼятницю сторінка відкриває наступний тиждень', () => {
  const FRIDAY = '2026-11-20';
  const MONDAY = '2026-11-23';

  it('тиждень на екрані не зветься «цим», а в календарі «Цей» і «Наступний» — за календарем', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<WeekNav value={MONDAY} onChange={onChange} today={FRIDAY} home={MONDAY} />);
    const dates = screen.getByRole('button', { name: /^23–27\sлистопада\. Обрати тиждень$/ });
    await user.click(dates);
    await user.click(await screen.findByRole('button', { name: 'Цей тиждень' }));
    expect(onChange).toHaveBeenLastCalledWith(FRIDAY);
    await user.click(dates);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Наступний тиждень' }));
    expect(onChange).toHaveBeenLastCalledWith(MONDAY);
  });

  it('на поточному тижні посилання повернення називає дати, а не «цей тиждень»', async () => {
    const onChange = vi.fn();
    renderWithProviders(<WeekNav value={FRIDAY} onChange={onChange} today={FRIDAY} home={MONDAY} />);
    expect(screen.getByRole('button', { name: /^16–20\sлистопада, цей тиждень\. Обрати тиждень$/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'До цього тижня' })).not.toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: /^До тижня 23–27\sлистопада$/ }));
    expect(onChange).toHaveBeenCalledWith(MONDAY);
  });
});

describe('WeekNav: «Цей» і «Наступний» у календарі за датами', () => {
  it.each([
    ['субота', '2026-11-21', '2026-11-23', '2026-11-20', '2026-11-23'],
    ['неділя', '2026-11-22', '2026-11-23', '2026-11-20', '2026-11-23'],
    ['четвер увечері, завтра свято', '2026-11-19', '2026-11-23', '2026-11-19', '2026-11-23'],
    ['останній день семестру, далі канікули', '2026-12-30', '2027-01-11', '2026-12-30', '2027-01-04'],
  ])('%s', async (_name, today, home, thisWeek, nextWeek) => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<WeekNav value={home} onChange={onChange} today={today} home={home} />);
    const dates = screen.getByRole('button', { name: /Обрати тиждень$/ });
    expect(dates).not.toHaveAccessibleName(/цей тиждень/);
    for (const [label, date] of [['Цей тиждень', thisWeek], ['Наступний тиждень', nextWeek]] as const) {
      await user.click(dates);
      await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: label }));
      expect(onChange).toHaveBeenLastCalledWith(date);
    }
  });
});

describe('WeekNav: межа архіву для гостя', () => {
  it('на тижні межі «‹» вимкнено з поясненням і не гортає далі; тиждень пізніше — гортає', async () => {
    const info = vi.spyOn(notify, 'info').mockImplementation(() => 0);
    const onChange = vi.fn();
    const user = userEvent.setup();
    const view = renderWithProviders(<WeekNav value="2026-11-04" onChange={onChange} today={TODAY} minDate={MIN_DATE} hotkeys />);

    const previous = screen.getByRole('button', { name: /^Попередній тиждень/ });
    expect(previous).toHaveAttribute('aria-disabled', 'true');
    expect(previous).toHaveAccessibleName('Попередній тиждень — лише для персоналу коледжу');
    await user.click(previous);
    await user.keyboard('{ArrowLeft}');
    expect(onChange).not.toHaveBeenCalled();
    expect(info).toHaveBeenCalledWith('Старіший розклад бачить лише персонал коледжу.');

    view.rerender(<WeekNav value="2026-11-11" onChange={onChange} today={TODAY} minDate={MIN_DATE} hotkeys />);
    const enabled = screen.getByRole('button', { name: 'Попередній тиждень' });
    expect(enabled).not.toHaveAttribute('aria-disabled');
    await user.click(enabled);
    expect(onChange).toHaveBeenCalledWith('2026-11-04');
  });

  it('календар не дає обрати тиждень, давніший за межу, і каже чому', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<WeekNav value="2026-11-11" onChange={onChange} today={TODAY} minDate={MIN_DATE} />);
    await user.click(screen.getByRole('button', { name: /Обрати тиждень$/ }));
    const grid = await screen.findByRole('grid');
    // понеділок тижня межі відкритий (тиждень показується цілим), дні перед ним — ні
    expect(within(dayCell(grid, '2026-11-02')).getByRole('button')).toBeEnabled();
    expect(within(dayCell(grid, '2026-11-04')).getByRole('button')).toBeEnabled();
    expect(dayCell(grid, '2026-11-01')).toHaveAttribute('data-disabled', 'true');
    expect(dayCell(grid, '2026-10-30')).toHaveAttribute('data-disabled', 'true');
    expect(screen.getByText('Старіший розклад бачить лише персонал коледжу.')).toBeInTheDocument();
    await user.click(within(dayCell(grid, '2026-11-03')).getByRole('button'));
    expect(onChange).toHaveBeenCalledWith('2026-11-03');
  });

  it('без межі (персонал, розклад кабінету) «‹» завжди гортає', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<WeekNav value="2026-11-04" onChange={onChange} today={TODAY} />);
    const previous = screen.getByRole('button', { name: 'Попередній тиждень' });
    expect(previous).not.toHaveAttribute('aria-disabled');
    await user.click(previous);
    expect(onChange).toHaveBeenCalledWith('2026-10-28');
    await user.click(screen.getByRole('button', { name: /Обрати тиждень$/ }));
    expect(screen.queryByText('Старіший розклад бачить лише персонал коледжу.')).not.toBeInTheDocument();
  });
});

describe('WeekNav на телефоні (compact)', () => {
  it('тиждень на межі місяців — цифрами: дві назви місяців зіштовхували «День / Тиждень» у другий рядок', () => {
    const view = renderWithProviders(<WeekNav value="2026-12-02" onChange={vi.fn()} today={TODAY} compact />);
    expect(screen.getByRole('button', { name: /Обрати тиждень$/ })).toHaveTextContent(/^30\.11–4\.12$/);
    view.rerender(<WeekNav value="2026-11-25" onChange={vi.fn()} today={TODAY} compact />);
    expect(screen.getByRole('button', { name: /Обрати тиждень$/ })).toHaveTextContent(/^23–27\s+лист\.$/);
  });
});

describe('WeekNav: T і стрілки', () => {
  it('після останнього дзвінка пʼятниці T веде до наступного навчального дня, а стрілка гортає від тижня на екрані', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    // пʼятниця, 13 листопада, увечері: сторінка відкрила понеділок, 16-те
    const view = renderWithProviders(<WeekNav value="2026-11-16" onChange={onChange} today="2026-11-13" home="2026-11-16" hotkeys />);
    expect(screen.getByRole('button', { name: /Обрати тиждень$/ })).toHaveAccessibleName(/^16–20\s+листопада\. Обрати тиждень$/);

    view.rerender(<WeekNav value="2026-11-13" onChange={onChange} today="2026-11-13" home="2026-11-16" hotkeys />);
    expect(screen.getByRole('button', { name: /Обрати тиждень$/ })).toHaveAccessibleName(/^9–13\s+листопада, цей тиждень\. Обрати тиждень$/);
    await user.keyboard('t');
    expect(onChange).toHaveBeenLastCalledWith('2026-11-16');
    await user.click(screen.getByRole('button', { name: 'Наступний тиждень' }));
    expect(onChange).toHaveBeenLastCalledWith('2026-11-20');
  });
});
