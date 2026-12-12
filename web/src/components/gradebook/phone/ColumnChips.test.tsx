import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ColumnChips } from './ColumnChips';
import type { ColumnChip } from './phone-model';

const chip = (id: string, title: string, extra: Partial<ColumnChip> = {}): ColumnChip => ({
  id,
  title,
  caption: '1 пара',
  today: false,
  future: false,
  orphaned: false,
  label: `${title}, 1 пара`,
  ...extra,
});

const CHIPS = [chip('a', '10.11'), chip('b', '12.11'), chip('c', '19.11', { today: true, label: '19.11, 1 пара, сьогодні' }), chip('d', 'КП1')];

function Controlled({ onChange }: { onChange?: (index: number) => void }) {
  const [index, setIndex] = useState(2);
  return (
    <ColumnChips
      chips={CHIPS}
      index={index}
      onIndexChange={(next) => {
        onChange?.(next);
        setIndex(next);
      }}
    />
  );
}

describe('ColumnChips', () => {
  it('вибраний чип натиснутий і єдиний у порядку Tab; сьогоднішній названо словом', () => {
    render(<Controlled />);
    const group = screen.getByRole('group', { name: 'Стовпці журналу' });
    const pressed = within(group).getByRole('button', { pressed: true });
    expect(pressed).toHaveAccessibleName('19.11, 1 пара, сьогодні');
    expect(within(group).getAllByRole('button').filter((b) => b.tabIndex === 0)).toEqual([pressed]);
  });

  it('дотик вибирає стовпець', async () => {
    const user = userEvent.setup();
    const onChange = vi.fn();
    render(<Controlled onChange={onChange} />);
    await user.click(screen.getByRole('button', { name: '10.11, 1 пара' }));
    expect(onChange).toHaveBeenCalledWith(0);
    expect(screen.getByRole('button', { name: '10.11, 1 пара' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('стрілки, Home і End ходять чипами й переносять фокус; на краю лишається', async () => {
    const user = userEvent.setup();
    render(<Controlled />);
    screen.getByRole('button', { pressed: true }).focus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: 'КП1, 1 пара' })).toHaveFocus();
    await user.keyboard('{ArrowRight}');
    expect(screen.getByRole('button', { name: 'КП1, 1 пара' })).toHaveAttribute('aria-pressed', 'true');
    await user.keyboard('{Home}');
    expect(screen.getByRole('button', { name: '10.11, 1 пара' })).toHaveFocus();
    await user.keyboard('{End}{ArrowLeft}');
    expect(screen.getByRole('button', { name: '19.11, 1 пара, сьогодні' })).toHaveAttribute('aria-pressed', 'true');
  });
});
