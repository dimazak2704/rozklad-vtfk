import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef, type ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { groupHintText, groupTooltipText } from '@/components/public/group-hint';
import { renderWithProviders } from '@/test/render';
import { Tooltip, TooltipProvider, TruncatedText } from './Tooltip';
import { isTruncated } from './Tooltip.helpers';

function sized(el: HTMLElement, { scroll, client }: { scroll: number; client: number }) {
  Object.defineProperty(el, 'scrollWidth', { configurable: true, value: scroll });
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: client });
}

describe('TruncatedText', () => {
  it('показує повне значення, лише коли текст справді обрізано', async () => {
    renderWithProviders(<TruncatedText className="truncate">Надійність, діагностика та експлуатація</TruncatedText>);
    const text = screen.getByText('Надійність, діагностика та експлуатація');
    sized(text, { scroll: 400, client: 120 });
    fireEvent.focus(text);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Надійність, діагностика та експлуатація');
  });

  it('текст уміщається — підказки немає', () => {
    renderWithProviders(<TruncatedText className="truncate">КМ</TruncatedText>);
    const text = screen.getByText('КМ');
    sized(text, { scroll: 30, client: 120 });
    fireEvent.focus(text);
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('isTruncated: ширина або висота вмісту більша за видиму', () => {
    const el = document.createElement('span');
    sized(el, { scroll: 101, client: 100 });
    expect(isTruncated(el)).toBe(false);
    sized(el, { scroll: 140, client: 100 });
    expect(isTruncated(el)).toBe(true);
    expect(isTruncated(null)).toBe(false);
  });
});

describe('GroupHint', () => {
  it('називає групу повністю: спеціальність і курс', () => {
    expect(groupHintText({ course: 4, specialty: { letters: 'КІ', name: 'Компʼютерна інженерія' } })).toBe(
      'Компʼютерна інженерія · 4 курс',
    );
    // назва спеціальності збігається з літерами — лише курс; відділенням не підмінюємо (одне джерело для всіх кодів)
    const withDepartment = { course: 2, specialty: { letters: 'ЕА', name: 'ЕА' }, department: 'Відділення електроенергетики та електромеханіки' };
    expect(groupHintText(withDepartment)).toBe('2 курс');
    // підказка «2 курс» до коду «2ЕА2» нічого не додає — її немає; з назвою спеціальності є
    expect(groupTooltipText(withDepartment)).toBeNull();
    expect(groupTooltipText({ course: 4, specialty: { letters: 'КІ', name: 'Компʼютерна інженерія' } })).toBe('Компʼютерна інженерія · 4 курс');
  });
});

describe('Tooltip лише з клавішею', () => {
  it('без тексту не лишає порожнього місця перед клавішею', async () => {
    renderWithProviders(
      <Tooltip content="" shortcut="n">
        <button type="button">Додати відсутність</button>
      </Tooltip>,
    );
    await userEvent.tab();
    await screen.findByRole('tooltip');
    const content = document.querySelector('[data-radix-popper-content-wrapper] > *');
    expect(content).not.toBeNull();
    expect(content?.querySelector(':scope > span:empty')).toBeNull();
    expect(content).toHaveTextContent(/^N$/i);
  });
});

describe('підказка від фокуса', () => {
  const menu = (
    <Tooltip content="Меню розділів">
      <button type="button">Меню</button>
    </Tooltip>
  );

  it('клавіатурою — відкривається', async () => {
    renderWithProviders(menu);
    await userEvent.tab();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Меню розділів');
  });

  it('фокус, що повернувся сам після кліку чи дотику, підказки не показує', () => {
    renderWithProviders(menu);
    const button = screen.getByRole('button', { name: 'Меню' });
    // браузер не вважає такий фокус видимим
    const visible = vi.spyOn(button, 'matches').mockImplementation((selector) => selector !== ':focus-visible');
    act(() => button.focus());
    expect(button).toHaveFocus();
    expect(visible).toHaveBeenCalledWith(':focus-visible');
    expect(screen.queryByRole('tooltip')).not.toBeInTheDocument();
  });

  it('власний обробник фокуса елемента працює завжди', () => {
    const onFocus = vi.fn();
    renderWithProviders(
      <Tooltip content="Меню розділів">
        <button type="button" onFocus={onFocus}>
          Меню
        </button>
      </Tooltip>,
    );
    fireEvent.focus(screen.getByRole('button', { name: 'Меню' }));
    expect(onFocus).toHaveBeenCalledTimes(1);
  });
});

describe('TooltipProvider deferUntilPainted', () => {
  it('до першого кадру тригер — звичайний елемент, після нього підказка працює на тому самому вузлі', async () => {
    const ref = createRef<HTMLButtonElement>();
    render(
      <TooltipProvider deferUntilPainted>
        <Tooltip content="На головну">
          <button ref={ref} type="button">
            Знак
          </button>
        </Tooltip>
      </TooltipProvider>,
    );
    const before = screen.getByRole('button', { name: 'Знак' });
    // власний ref елемента працює й до першого кадру; Radix ставить data-state, а його ще немає
    expect(ref.current).toBe(before);
    expect(before).not.toHaveAttribute('data-state');

    await waitFor(() => expect(before).toHaveAttribute('data-state', 'closed'));
    // React не перестворив вузол: фокус, стан і анімації елемента лишаються
    expect(screen.getByRole('button', { name: 'Знак' })).toBe(before);
    expect(ref.current).toBe(before);
    await userEvent.tab();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('На головну');
  });

  it('до першого кадру тригер не перерендерює сторінку під час коміту', async () => {
    let renders = 0;
    function Probe({ ref, ...props }: ComponentProps<'button'>) {
      renders += 1;
      return <button ref={ref} type="button" {...props}>Знак</button>;
    }
    render(
      <TooltipProvider deferUntilPainted>
        <Tooltip content="На головну">
          <Probe />
        </Tooltip>
      </TooltipProvider>,
    );
    // без відкладення тригер записав би себе в стан Radix під час коміту — і одразу другий рендер
    expect(renders).toBe(1);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Знак' })).toHaveAttribute('data-state', 'closed'));
  });
});
