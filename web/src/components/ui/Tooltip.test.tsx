import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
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
    fireEvent.focus(screen.getByRole('button', { name: 'Додати відсутність' }));
    await screen.findByRole('tooltip');
    const content = document.querySelector('[data-radix-popper-content-wrapper] > *');
    expect(content).not.toBeNull();
    expect(content?.querySelector(':scope > span:empty')).toBeNull();
    expect(content).toHaveTextContent(/^N$/i);
  });
});

describe('TooltipProvider deferUntilPainted', () => {
  it('до першого кадру тригер — звичайний елемент, після нього підказка працює', async () => {
    render(
      <TooltipProvider deferUntilPainted>
        <Tooltip content="На головну">
          <button type="button">Знак</button>
        </Tooltip>
      </TooltipProvider>,
    );
    const before = screen.getByRole('button', { name: 'Знак' });
    // Radix ставить data-state на тригер; до першого кадру його ще немає
    expect(before).not.toHaveAttribute('data-state');

    await waitFor(() => expect(screen.getByRole('button', { name: 'Знак' })).toHaveAttribute('data-state', 'closed'));
    fireEvent.focus(screen.getByRole('button', { name: 'Знак' }));
    expect(await screen.findByRole('tooltip')).toHaveTextContent('На головну');
  });
});
