import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/errors';
import { confirm } from '@/stores/confirm';
import { renderWithProviders } from '@/test/render';
import { ConfirmDialogHost } from './ConfirmDialogHost';
import { DateNav } from './DateNav';
import { DataTable, type DataTableColumn } from './DataTable';
import { ErrorState } from './ErrorState';
import { Field } from './Field';
import { IconButton } from './IconButton';
import { Input } from './Input';
import { NumberInput } from './NumberInput';
import { RowActions } from './RowActions';

describe('IconButton', () => {
  it('має доступну назву і показує підказку при фокусі', async () => {
    const user = userEvent.setup();
    renderWithProviders(<IconButton label="Попередній день" icon={<span>‹</span>} shortcut="arrowleft" />);
    const button = screen.getByRole('button', { name: 'Попередній день' });
    await user.tab();
    expect(button).toHaveFocus();
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Попередній день');
  });
});

describe('Field', () => {
  it('звʼязує підпис, підказку й помилку з полем', () => {
    renderWithProviders(
      <Field label="Логін" hint="Латиницею, без пробілів" error="Логін уже зайнятий" required>
        <Input />
      </Field>,
    );
    const input = screen.getByRole('textbox', { name: /Логін/ });
    expect(input).toBeRequired();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Латиницею, без пробілів Логін уже зайнятий');
  });
});

describe('NumberInput', () => {
  function Harness() {
    const [value, setValue] = useState<number | null>(4);
    return (
      <Field label="Годин">
        <NumberInput value={value} onValueChange={setValue} min={0} max={8} />
      </Field>
    );
  }

  it('змінює значення стрілками і тримає межі', async () => {
    const user = userEvent.setup();
    renderWithProviders(<Harness />);
    const input = screen.getByRole('spinbutton', { name: 'Годин' });
    await user.click(input);
    await user.keyboard('{ArrowUp}{ArrowUp}');
    expect(input).toHaveValue('6');
    await user.keyboard('{Shift>}{ArrowUp}{/Shift}');
    expect(input).toHaveValue('8');
    await user.clear(input);
    await user.type(input, '-3');
    await user.tab();
    expect(input).toHaveValue('0');
  });

  it('з порожнього поля + ставить min, а не min + 1', async () => {
    const user = userEvent.setup();
    function Empty() {
      const [value, setValue] = useState<number | null>(null);
      return (
        <Field label="Тижнів">
          <NumberInput value={value} onValueChange={setValue} min={1} max={53} />
        </Field>
      );
    }
    renderWithProviders(<Empty />);
    await user.click(screen.getByRole('button', { name: 'Збільшити' }));
    expect(screen.getByRole('spinbutton', { name: 'Тижнів' })).toHaveValue('1');
  });

  it('з порожнього поля −/+ крокують від emptyValue, яке видно сірим', async () => {
    const user = userEvent.setup();
    function Derived() {
      const [value, setValue] = useState<number | null>(null);
      return (
        <Field label="Тижнів">
          <NumberInput value={value} onValueChange={setValue} min={1} max={53} emptyValue={17} />
        </Field>
      );
    }
    renderWithProviders(<Derived />);
    const input = screen.getByRole('spinbutton', { name: 'Тижнів' });
    expect(input).toHaveValue('');
    expect(input).toHaveAttribute('placeholder', '17');
    await user.click(screen.getByRole('button', { name: 'Збільшити' }));
    expect(input).toHaveValue('18');
  });

  it('між − і + лише число, без одиниць', () => {
    renderWithProviders(<Harness />);
    const input = screen.getByRole('spinbutton', { name: 'Годин' });
    const control = input.parentElement!;
    expect(control.children).toHaveLength(3);
    expect(control.children[1]).toBe(input);
    expect(control).toHaveTextContent(/^$/);
  });
});

interface Row {
  id: string;
  name: string;
  count: number;
}

const ROWS: Row[] = [
  { id: '1', name: 'Кренцін', count: 2 },
  { id: '2', name: 'Алексєєнко', count: 5 },
  { id: '3', name: 'Непийвода', count: 1 },
];
const COLUMNS: Array<DataTableColumn<Row>> = [
  { id: 'name', header: 'Викладач', cell: (r) => r.name, sortValue: (r) => r.name, rowHeader: true },
  { id: 'count', header: 'Замін', cell: (r) => r.count, sortValue: (r) => r.count, numeric: true },
];

describe('DataTable', () => {
  it('сортує за кліком у заголовку й позначає aria-sort', async () => {
    const user = userEvent.setup();
    renderWithProviders(<DataTable caption="Викладачі" columns={COLUMNS} rows={ROWS} getRowId={(r) => r.id} />);
    const names = () => screen.getAllByRole('rowheader').map((cell) => cell.textContent);
    expect(names()).toEqual(['Кренцін', 'Алексєєнко', 'Непийвода']);

    await user.click(screen.getByRole('button', { name: /Викладач/ }));
    expect(names()).toEqual(['Алексєєнко', 'Кренцін', 'Непийвода']);
    expect(screen.getByRole('columnheader', { name: /Викладач/ })).toHaveAttribute('aria-sort', 'ascending');

    await user.click(screen.getByRole('button', { name: /Замін/ }));
    await user.click(screen.getByRole('button', { name: /Замін/ }));
    expect(names()).toEqual(['Алексєєнко', 'Кренцін', 'Непийвода']);
    expect(screen.getByRole('columnheader', { name: /Замін/ })).toHaveAttribute('aria-sort', 'descending');
  });

  it('показує порожній стан і помилку з повтором', async () => {
    const user = userEvent.setup();
    const onRetry = vi.fn();
    const { rerender } = renderWithProviders(
      <DataTable caption="Викладачі" columns={COLUMNS} rows={[]} getRowId={(r) => r.id} />,
    );
    expect(screen.getByText('Записів немає')).toBeInTheDocument();

    rerender(
      <DataTable caption="Викладачі" columns={COLUMNS} rows={undefined} getRowId={(r) => r.id} error={new Error('boom')} onRetry={onRetry} />,
    );
    const alert = screen.getByRole('alert');
    await user.click(within(alert).getByRole('button', { name: 'Спробувати ще раз' }));
    expect(onRetry).toHaveBeenCalledOnce();
  });
});

describe('confirm()', () => {
  it('повертає true після підтвердження й показує назву обʼєкта', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ConfirmDialogHost />);
    let result: Promise<boolean> = Promise.resolve(false);
    act(() => {
      result = confirm({ title: 'Видалити викладача?', objectName: 'Кренцін М.Д.', tone: 'danger', confirmLabel: 'Видалити' });
    });
    const dialog = await screen.findByRole('alertdialog', { name: 'Видалити викладача?' });
    expect(within(dialog).getByText('Кренцін М.Д.')).toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Видалити' }));
    await expect(result).resolves.toBe(true);
  });

  it('повертає false, коли передумали', async () => {
    const user = userEvent.setup();
    renderWithProviders(<ConfirmDialogHost />);
    let result: Promise<boolean> = Promise.resolve(true);
    act(() => {
      result = confirm({ title: 'Скасувати заміну?' });
    });
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: 'Не зараз' }));
    await expect(result).resolves.toBe(false);
  });
});

describe('ErrorState', () => {
  it('503 від gateway — сервіс тимчасово недоступний, з порадою сервера і повтором', () => {
    const error = new ApiError({ status: 503, title: 'Сервіс тимчасово недоступний', detail: 'Спробуйте ще раз за хвилину.' });
    renderWithProviders(<ErrorState error={error} onRetry={vi.fn()} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Сервіс тимчасово недоступний');
    expect(alert).toHaveTextContent('Спробуйте ще раз за хвилину.');
    expect(within(alert).getByRole('button', { name: /Спробувати ще раз/ })).toBeInTheDocument();
  });

  it('інша 5xx — загальне пояснення', () => {
    renderWithProviders(<ErrorState error={new ApiError({ status: 500, detail: 'Сталася непередбачена помилка.' })} />);
    expect(screen.getByRole('alert')).toHaveTextContent('Сервер не відповів як слід');
  });
});

describe('DateNav', () => {
  it('назва кнопки календаря — видима дата, а далі — що кнопка робить (WCAG 2.5.3)', () => {
    renderWithProviders(<DateNav value="2026-11-19" today="2026-11-19" onChange={() => undefined} />);
    // у jsdom немає CSS: у назві всі варіанти мітки (кожна ширина показує один), і всі вони — до підказки
    const button = screen.getByRole('button', { name: /^Сьогодні ·\s?чт, 19\sлистопада.*\. Обрати дату$/ });
    expect(button).not.toHaveAttribute('aria-label');
  });
});

describe('RowActions', () => {
  it('кнопку дій видно й без наведення на рядок', () => {
    renderWithProviders(<RowActions rowLabel="1ВЕ" actions={[{ label: 'Редагувати', onSelect: vi.fn() }]} />);
    expect(screen.getByRole('button', { name: 'Дії: 1ВЕ' }).className).not.toMatch(/opacity-0/);
  });

  it('підказку клавіші ховає на дотиковому екрані, а для читача екрана клавіша лишається', async () => {
    const user = userEvent.setup();
    renderWithProviders(
      <RowActions
        rowLabel="1ВЕ"
        actions={[
          { label: 'Редагувати', onSelect: vi.fn(), shortcut: 'e' },
          { label: 'Видалити', onSelect: vi.fn(), shortcut: 'delete', tone: 'danger' },
        ]}
      />,
    );
    await user.click(screen.getByRole('button', { name: /1ВЕ/ }));
    const remove = await screen.findByRole('menuitem', { name: /Видалити/ });
    expect(remove).toHaveAttribute('aria-keyshortcuts', 'Delete');
    const badge = remove.querySelector('[data-slot="shortcut"]');
    expect(badge).toHaveTextContent('Delete');
    expect(badge).toHaveClass('pointer-coarse:hidden');
  });
});
