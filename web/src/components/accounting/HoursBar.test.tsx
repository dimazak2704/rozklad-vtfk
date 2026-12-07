import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccountingRow } from '@/api/accounting';
import { HoursBar, HoursBarLegend } from './HoursBar';

const row: AccountingRow = {
  group: { id: 'g-4ki2', code: '4КІ2', course: 4 },
  discipline: { id: 'd-km', shortName: 'КМ', name: 'Комп’ютерні мережі', color: null },
  plan: 46,
  fact: 30,
  remaining: 12,
  forecast: 42,
  status: 'WILL_UNDERRUN',
  forecastFinishDate: null,
  suggestion: null,
  hoursPerWeek: 3,
  planSource: 'AUTO',
};

/** Доріжка 200 px від x = 0: шкала 46 × 1,04 ≈ 47,8 год, тож 1 год ≈ 4,2 px. */
function stubTrack() {
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 200,
    bottom: 8,
    width: 200,
    height: 8,
    toJSON: () => ({}),
  });
}
const xOf = (hours: number) => (hours / (46 * 1.04)) * 200;
const segment = (container: HTMLElement, kind: string) => container.querySelector(`[data-segment="${kind}"]`);

afterEach(() => vi.restoreAllMocks());

describe('смуга «Хід»', () => {
  it('наведення на частину показує її власну підказку, а сусідні частини тьмяніють', async () => {
    stubTrack();
    const { container } = render(<HoursBar row={row} />);
    const bar = screen.getByRole('button');
    fireEvent.pointerMove(bar, { pointerType: 'mouse', clientX: xOf(44) });
    const tip = await screen.findByRole('tooltip');
    expect(tip).toHaveTextContent('Бракує до плану — 4 год');
    expect(tip).toHaveTextContent('До кінця семестру в розкладі замало пар');
    expect(bar).toHaveAttribute('aria-describedby', tip.id);
    expect(segment(container, 'fact')).toHaveClass('opacity-60');
    expect(segment(container, 'shortfall')).not.toHaveClass('opacity-60');

    // між частинами однієї смуги — одразу, без нової затримки
    fireEvent.pointerMove(bar, { pointerType: 'mouse', clientX: xOf(10) });
    expect(screen.getByRole('tooltip')).toHaveTextContent('Вичитано — 30 год');

    fireEvent.pointerLeave(bar, { pointerType: 'mouse' });
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('з клавіатури: фокус показує першу частину, стрілки ходять частинами до риски плану, Esc ховає', async () => {
    const user = userEvent.setup();
    render(<HoursBar row={row} />);
    await user.tab();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Вичитано — 30');
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('tooltip')).toHaveTextContent('Заплановано далі — 12');
    await user.keyboard('{End}');
    expect(screen.getByRole('tooltip')).toHaveTextContent('План — 46');
    await user.keyboard('{ArrowLeft}');
    expect(screen.getByRole('tooltip')).toHaveTextContent('Бракує до плану — 4');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
    expect(screen.getByRole('button')).toHaveFocus();
  });

  it('назва смуги для читача екрана — повний підсумок з нестачею', () => {
    render(<HoursBar row={row} />);
    expect(screen.getByRole('button')).toHaveAccessibleName('План 46 год, вичитано 30, ще заплановано 12, прогноз 42. Не вистачить 4 год.');
  });

  it('вичитана дисципліна — минулим часом і з зайвими парами, без «буде вичитано»', () => {
    render(
      <HoursBar
        row={{
          ...row,
          plan: 30,
          fact: 30,
          remaining: 4,
          forecast: 34,
          status: 'FINISHED',
          forecastFinishDate: '2026-12-03',
          suggestion: { kind: 'DISCIPLINE_FINISHED', text: 'Вичитано 3 грудня: зняти 2 пари після цієї дати', fromDate: '2026-12-04', lessons: 2 },
        }}
      />,
    );
    expect(screen.getByRole('button')).toHaveAccessibleName(
      'План 30 год, вичитано 30, ще заплановано 4, прогноз 34. Вичитано 03.12.2026 · 2 пари зайві.',
    );
  });

  it('штрихування — лише коли стан «Не вистачить»; у межах допуску нестача — порожня доріжка', () => {
    const { container, rerender } = render(<HoursBar row={row} />);
    expect((segment(container, 'shortfall') as HTMLElement).style.backgroundImage).toContain('repeating-linear-gradient');
    rerender(<HoursBar row={{ ...row, forecast: 44, remaining: 14, status: 'ON_TRACK' }} />);
    expect((segment(container, 'shortfall') as HTMLElement).style.backgroundImage).toBe('');
  });

  it('бурштин понад план — лише коли стан «Перевищить»', () => {
    const { container, rerender } = render(<HoursBar row={{ ...row, forecast: 56, remaining: 26, status: 'WILL_OVERRUN' }} />);
    expect(segment(container, 'surplus')).toHaveAttribute('data-emphasis', 'true');
    rerender(<HoursBar row={{ ...row, forecast: 48, remaining: 18, status: 'ON_TRACK' }} />);
    expect(segment(container, 'surplus')).toBeNull();
  });

  it('без прапорця дати над рискою: усі рядки однієї висоти, дата — у підказці риски', async () => {
    const user = userEvent.setup();
    render(<HoursBar row={{ ...row, forecast: 46, remaining: 16, status: 'ON_TRACK', forecastFinishDate: '2026-12-14' }} />);
    expect(screen.queryByText('14.12')).not.toBeInTheDocument();
    await user.tab();
    await user.keyboard('{End}');
    expect(screen.getByRole('tooltip')).toHaveTextContent('Буде вичитано 14.12.2026');
  });

  it('легенда називає всі частини тими самими словами, що й підказки', () => {
    render(<HoursBarLegend />);
    const items = screen.getAllByRole('listitem').map((li) => li.textContent);
    expect(items).toEqual(['план', 'вичитано', 'заплановано далі', 'бракує до плану', 'понад план']);
  });
});
