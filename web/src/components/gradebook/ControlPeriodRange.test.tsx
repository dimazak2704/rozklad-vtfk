import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { testColumn } from '@/test/gradebook';
import type { ControlPeriodSpan } from './control-period';
import { ControlPeriodRange } from './ControlPeriodRange';

const span = (n: number): ControlPeriodSpan => ({
  id: `kp${n}`,
  label: `КП${n}`,
  column: testColumn(n, { kind: 'CONTROL_PERIOD' }),
  ref: null,
  from: null,
  to: '2026-10-31',
});

describe('ControlPeriodRange', () => {
  it('no periods — no filter', () => {
    const { container } = render(<ControlPeriodRange spans={[]} value={null} onChange={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('a few periods are a segmented switch; «Семестр» clears the choice', async () => {
    const onChange = vi.fn();
    const user = userEvent.setup();
    render(<ControlPeriodRange spans={[span(1), span(2)]} value="kp1" onChange={onChange} />);
    expect(screen.getByRole('radio', { name: 'КП1' })).toBeChecked();
    await user.click(screen.getByRole('radio', { name: 'КП2' }));
    expect(onChange).toHaveBeenLastCalledWith('kp2');
    await user.click(screen.getByRole('radio', { name: 'Семестр' }));
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it('many periods become a list, so the toolbar does not overflow a phone', () => {
    render(<ControlPeriodRange spans={[span(1), span(2), span(3), span(4)]} value={null} onChange={vi.fn()} />);
    expect(screen.queryByRole('radio')).not.toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Період журналу' })).toHaveTextContent('Семестр');
  });
});
