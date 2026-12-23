import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Select, type SelectOption } from './Select';

const KINDS: SelectOption[] = [
  { value: 'practice', label: 'Практика' },
  { value: 'exam', label: 'Сесія' },
];

/** Як форма періоду: спершу null (види ще вантажаться), потім значення за замовчуванням, потім скидання. */
function Harness({ initial = null }: { initial?: string | null }) {
  const [value, setValue] = useState<string | null>(initial);
  return (
    <>
      <Select aria-label="Вид" value={value} onValueChange={setValue} options={KINDS} placeholder="Оберіть вид" />
      <button type="button" onClick={() => setValue('practice')}>
        За замовчуванням
      </button>
      <button type="button" onClick={() => setValue(null)}>
        Скинути
      </button>
      <output data-testid="value">{value ?? '—'}</output>
    </>
  );
}

describe('Select', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('лишається керованим: перехід null → значення не дає попередження React', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    render(<Harness />);
    expect(screen.getByRole('combobox', { name: 'Вид' })).toHaveTextContent('Оберіть вид');

    await userEvent.click(screen.getByRole('button', { name: 'За замовчуванням' }));
    expect(screen.getByRole('combobox', { name: 'Вид' })).toHaveTextContent('Практика');

    const messages = [...error.mock.calls, ...warn.mock.calls].map((call) => call.map(String).join(' '));
    expect(messages.filter((message) => /uncontrolled|controlled/i.test(message))).toEqual([]);
  });

  it('скидання значення в null знову показує підказку, а не старий вибір', async () => {
    render(<Harness initial="exam" />);
    const trigger = screen.getByRole('combobox', { name: 'Вид' });
    expect(trigger).toHaveTextContent('Сесія');

    await userEvent.click(screen.getByRole('button', { name: 'Скинути' }));
    expect(trigger).toHaveTextContent('Оберіть вид');
    expect(trigger).toHaveAttribute('data-placeholder');
    expect(screen.getByTestId('value')).toHaveTextContent('—');
  });

  it('вибір зі списку передає значення назовні', async () => {
    render(<Harness />);
    await userEvent.click(screen.getByRole('combobox', { name: 'Вид' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Сесія' }));
    expect(screen.getByTestId('value')).toHaveTextContent('exam');
    expect(screen.getByRole('combobox', { name: 'Вид' })).toHaveTextContent('Сесія');
  });

  it('скидання форми (порожнє значення від Radix) не перетирає вибір значенням ""', () => {
    const onValueChange = vi.fn();
    const field = (value: string | null) => (
      <form data-testid="form">
        <Select aria-label="Вид" value={value} onValueChange={onValueChange} options={KINDS} />
      </form>
    );
    // Radix на reset повертає початкове значення першого рендера — тут порожнє
    const { rerender } = render(field(null));
    rerender(field('exam'));
    screen.getByTestId<HTMLFormElement>('form').reset();
    expect(onValueChange).not.toHaveBeenCalled();
  });
});
