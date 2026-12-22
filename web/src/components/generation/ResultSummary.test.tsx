import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { ConstraintAnalysis, GroupComparison, MetricsComparison } from './ResultSummary';

describe('результат генерації: правило «Не враховувати»', () => {
  it('«Було і стало» не фарбує його зміну як погіршення й підписує «не враховувалось»', () => {
    renderWithProviders(
      <MetricsComparison
        rows={[
          { key: 'latePairs', label: '4-та пара зміни', before: 291, after: 300, ignored: true },
          { key: 'groupWindows', label: 'Вікна груп', before: 1, after: 3 },
        ]}
      />,
    );
    const late = screen.getByRole('row', { name: /4-та пара зміни/ });
    expect(late).toHaveTextContent('не враховувалось');
    expect(late.querySelector('[data-tone]')).toHaveAttribute('data-tone', 'neutral');
    expect(screen.getByRole('row', { name: /Вікна груп/ }).querySelector('[data-tone]')).toHaveAttribute('data-tone', 'worse');
  });

  it('підпис рядка пояснює, що він рахує', () => {
    renderWithProviders(<MetricsComparison rows={[{ key: 'hard', label: 'Жорсткі порушення', note: 'за правилами генератора', before: 83, after: 0 }]} />);
    expect(screen.getByRole('rowheader', { name: /Жорсткі порушення/ })).toHaveTextContent('за правилами генератора');
  });

  it('«Що лишилось» без нього; він — сірим рядком «не враховувалось»', () => {
    renderWithProviders(
      <ConstraintAnalysis
        scoped={false}
        ignored={new Set(['latePairs'])}
        items={[
          { constraint: '4-та пара зміни', constraintId: 'Late pair', matchCount: 59, score: '0hard/0soft' },
          { constraint: 'Вікна у викладача', constraintId: 'Teacher windows', matchCount: 26, score: '0hard/-260soft' },
        ]}
      />,
    );
    const section = screen.getByRole('heading', { name: 'Що лишилось' }).closest('section') as HTMLElement;
    const remaining = within(section).getAllByRole('list')[0] as HTMLElement;
    expect(remaining).toHaveTextContent('Вікна у викладача');
    expect(remaining).not.toHaveTextContent('4-та пара зміни');
    expect(within(section).getByRole('list', { name: 'Не враховувалось' })).toHaveTextContent(/4-та пара зміни · не враховувалось\s*59\sразів/);
  });

  it('«Що лишилось» пояснює, що рахує спрацювання правила, а не пари: числа не суперечать таблиці поруч', () => {
    renderWithProviders(
      <ConstraintAnalysis
        scoped={false}
        items={[{ constraint: 'Вікна у викладача', constraintId: 'Teacher windows', matchCount: 4, score: '0hard/-40soft' }]}
      />,
    );
    const section = screen.getByRole('heading', { name: 'Що лишилось' }).closest('section') as HTMLElement;
    expect(section).toHaveTextContent(
      'Числа тут — скільки разів спрацювало правило (на день викладача чи групи або на пару), а не пари, тож вони можуть не збігатися з таблицею поруч.',
    );
    // таблиці «показників» на сторінці немає: підпис таблиці — «Було і стало» або «Що вийшло»
    expect(section).not.toHaveTextContent('таблиці показників');
  });

  it('без порушень пояснення немає: нічого порівнювати', () => {
    renderWithProviders(<ConstraintAnalysis scoped={false} items={[]} />);
    expect(screen.queryByText(/спрацювало правило/)).not.toBeInTheDocument();
  });

  it('«По групах»: колонка правила, яке не враховувалось, без червоного й зеленого', () => {
    renderWithProviders(
      <GroupComparison
        rows={[
          {
            group: { id: 'g', code: '4КІ2', course: 4 },
            cells: [
              { key: 'latePairs', before: 4, after: 10, ignored: true },
              { key: 'windows', before: 2, after: 3, ignored: false },
              { key: 'brokenDays', before: 1, after: 1, ignored: false },
              { key: 'onePairDays', before: 1, after: 0, ignored: false },
            ],
            moved: null,
          },
        ]}
      />,
    );
    const table = screen.getByRole('table', { hidden: true });
    const late = within(table).getByRole('columnheader', { name: /4-та пара зміни/, hidden: true });
    expect(late).toHaveTextContent('не враховувалось');
    const cells = within(table).getAllByRole('cell', { hidden: true });
    expect(cells[0]?.querySelector('[data-tone]')).toHaveAttribute('data-tone', 'neutral');
    expect(cells[0]?.querySelector('.text-danger, .text-add')).toBeNull();
    expect(cells[1]?.querySelector('[data-tone]')).toHaveAttribute('data-tone', 'worse');
    const card = within(screen.getByRole('list', { name: 'По групах: картки' })).getByRole('listitem');
    expect(within(card).getByText(/4-та пара зміни/)).toHaveTextContent('не враховувалось');
    expect(card.querySelector('.text-danger')).not.toBeNull();
    expect(within(card).getByText('10')).toHaveAttribute('data-tone', 'neutral');
  });
});

describe('По групах на телефоні', () => {
  it('картка на групу: кожен показник, і «Переставлено», — своїм рядком, без таблиці, що ховає колонки', () => {
    renderWithProviders(
      <GroupComparison
        rows={[
          {
            group: { id: 'g', code: '4КІ2', course: 4 },
            cells: [
              { key: 'latePairs', before: 4, after: 2 },
              { key: 'windows', before: 0, after: 0 },
              { key: 'brokenDays', before: 1, after: 1 },
              { key: 'onePairDays', before: 1, after: 0 },
            ],
            moved: { moved: 2, total: 18 },
          },
        ]}
      />,
    );
    const card = within(screen.getByRole('list', { name: 'По групах: картки' })).getByRole('listitem');
    expect(within(card).getByText('Дні з однією парою')).toBeInTheDocument();
    expect(within(card).getByText('Переставлено').nextElementSibling).toHaveTextContent('2 з 18');
    expect(card.closest('ul')).toHaveClass('sm:hidden');
    // таблиця — лише з ширини sm
    expect(screen.getByRole('table', { hidden: true }).parentElement?.parentElement).toHaveClass('hidden', 'sm:block');
  });
});
