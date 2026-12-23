import { onlineManager } from '@tanstack/react-query';
import { act, fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { DataTable, RowOpen, type DataTableColumn } from './DataTable';

interface Row {
  id: string;
  name: string;
  hours: number;
}

const ROWS: Row[] = [
  { id: '1', name: 'Кренцін', hours: 18 },
  { id: '2', name: 'Непийвода', hours: 12 },
];

const COLUMNS: Array<DataTableColumn<Row>> = [
  { id: 'name', header: 'Викладач', rowHeader: true, cell: (row) => <RowOpen>{row.name}</RowOpen> },
  {
    id: 'hours',
    header: 'Годин',
    numeric: true,
    cell: (row) => (
      <span>
        {row.hours}
        {/* власна дія в клітинці: її клік — не клік по рядку */}
        <button type="button">Деталі {row.name}</button>
      </span>
    ),
  },
];

function renderTable(props: { onRowClick?: (row: Row) => void; rowActions?: (row: Row) => React.ReactNode } = {}) {
  return renderWithProviders(<DataTable caption="Викладачі" columns={COLUMNS} rows={ROWS} getRowId={(row) => row.id} {...props} />);
}

const table = () => within(screen.getByRole('table', { name: 'Викладачі' }));
const rowOf = (name: string) => table().getByRole('rowheader', { name }).closest('tr') as HTMLElement;

describe('DataTable: сторінки', () => {
  const paged = (props: { rows: Row[]; page: number; total: number; hideSingle?: boolean; loading?: boolean }) => {
    const onPageChange = vi.fn();
    const { rows, loading, ...pagination } = props;
    renderWithProviders(
      <DataTable
        caption="Викладачі"
        columns={COLUMNS}
        rows={rows}
        loading={loading}
        getRowId={(row) => row.id}
        empty={<p>Викладачів ще немає.</p>}
        pagination={{ size: 25, noun: 'викладачів', onPageChange, ...pagination }}
      />,
    );
    return onPageChange;
  };

  it('сторінки вже немає — веде на останню наявну, а не каже, що записів ще немає', () => {
    const onPageChange = paged({ rows: [], page: 99, total: 109 });
    expect(onPageChange).toHaveBeenCalledExactlyOnceWith(4);
    expect(screen.queryByText('Викладачів ще немає.')).toBeNull();
    expect(screen.getByText('101–109 з 109 викладачів')).toBeInTheDocument();
  });

  it('останній рядок другої сторінки видалили, і лишилась одна — веде на неї без рядка сторінок', () => {
    const onPageChange = paged({ rows: [], page: 1, total: 25, hideSingle: true });
    expect(onPageChange).toHaveBeenCalledExactlyOnceWith(0);
    expect(screen.queryByRole('navigation', { name: 'Сторінки' })).toBeNull();
  });

  it('порожній список, завантаження й наявна сторінка нікуди не ведуть', () => {
    expect(paged({ rows: [], page: 3, total: 0 })).not.toHaveBeenCalled();
    expect(screen.getByText('Викладачів ще немає.')).toBeInTheDocument();
    expect(paged({ rows: [], page: 99, total: 109, loading: true })).not.toHaveBeenCalled();
    expect(paged({ rows: ROWS, page: 4, total: 102 })).not.toHaveBeenCalled();
  });
});

describe('DataTable без мережі', () => {
  const loadingTable = (rows: Row[] | undefined) => (
    <DataTable
      caption="Викладачі"
      columns={COLUMNS}
      rows={rows}
      getRowId={(row) => row.id}
      loading
      pagination={{ page: 0, size: 20, total: rows?.length ?? 0, onPageChange: () => undefined }}
    />
  );

  it('«завантажується» каже про звʼязок, а не малює силуети; звʼязок повернувся — знову силуети', () => {
    onlineManager.setOnline(false);
    try {
      renderWithProviders(loadingTable(undefined));
      expect(table().getByText('Немає звʼязку з сервером')).toBeInTheDocument();
      expect(screen.getByRole('table', { name: 'Викладачі' })).not.toHaveAttribute('aria-busy');
      expect(table().getAllByRole('row')).toHaveLength(2);
    } finally {
      act(() => onlineManager.setOnline(true));
    }
    expect(table().queryByText('Немає звʼязку з сервером')).not.toBeInTheDocument();
    expect(screen.getByRole('table', { name: 'Викладачі' })).toHaveAttribute('aria-busy', 'true');
  });

  it('рядки попереднього фільтра під новим не лишаються, а завантажені раніше — на місці', () => {
    onlineManager.setOnline(false);
    try {
      const { rerender } = renderWithProviders(loadingTable(ROWS));
      expect(screen.queryByText('Кренцін')).not.toBeInTheDocument();
      rerender(<DataTable caption="Викладачі" columns={COLUMNS} rows={ROWS} getRowId={(row) => row.id} />);
      expect(screen.getByText('Кренцін')).toBeInTheDocument();
      expect(screen.queryByText('Немає звʼязку з сервером')).not.toBeInTheDocument();
    } finally {
      act(() => onlineManager.setOnline(true));
    }
  });
});

describe('DataTable: основна дія рядка', () => {
  it('назва — кнопка, до неї доходить Tab; Enter відкриває рядок один раз', async () => {
    const onRowClick = vi.fn();
    const user = userEvent.setup();
    renderTable({ onRowClick });
    await user.tab();
    const open = table().getByRole('button', { name: 'Кренцін' });
    expect(open).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick).toHaveBeenCalledWith(ROWS[0]);
    // пробіл — теж (звичайна кнопка)
    await user.keyboard(' ');
    expect(onRowClick).toHaveBeenCalledTimes(2);
  });

  it('клік по самій назві не відкриває рядок удруге через клік рядка', async () => {
    const onRowClick = vi.fn();
    const user = userEvent.setup();
    renderTable({ onRowClick });
    await user.click(table().getByRole('button', { name: 'Непийвода' }));
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick).toHaveBeenCalledWith(ROWS[1]);
  });

  it('клік по вільному місцю рядка відкриває його й ставить фокус на назву: туди вікно поверне фокус', async () => {
    const onRowClick = vi.fn();
    const user = userEvent.setup();
    renderTable({ onRowClick });
    await user.click(within(rowOf('Непийвода')).getByText('12'));
    expect(onRowClick).toHaveBeenCalledTimes(1);
    expect(onRowClick).toHaveBeenCalledWith(ROWS[1]);
    expect(table().getByRole('button', { name: 'Непийвода' })).toHaveFocus();
  });

  it('власна кнопка в клітинці й меню «⋯» рядок не відкривають', async () => {
    const onRowClick = vi.fn();
    const onMenu = vi.fn();
    const user = userEvent.setup();
    renderTable({
      onRowClick,
      rowActions: (row) => (
        <button type="button" onClick={onMenu}>
          Дії: {row.name}
        </button>
      ),
    });
    await user.click(table().getByRole('button', { name: 'Деталі Кренцін' }));
    await user.click(table().getByRole('button', { name: 'Дії: Кренцін' }));
    expect(onMenu).toHaveBeenCalledTimes(1);
    expect(onRowClick).not.toHaveBeenCalled();
  });

  it('без onRowClick (лише перегляд) назва — звичайний текст: ні кнопки, ні зупинки Tab', async () => {
    const user = userEvent.setup();
    renderTable();
    expect(table().queryByRole('button', { name: 'Кренцін' })).not.toBeInTheDocument();
    expect(table().getByRole('rowheader', { name: 'Кренцін' })).toHaveTextContent('Кренцін');
    await user.tab();
    expect(document.activeElement).toBe(table().getByRole('button', { name: 'Деталі Кренцін' }));
    expect(rowOf('Кренцін')).not.toHaveClass('cursor-pointer');
  });

  it('виділення тексту протягуванням по рядку не відкриває його; старе виділення кліку не заважає', () => {
    const onRowClick = vi.fn();
    renderTable({ onRowClick });
    const row = rowOf('Непийвода');
    const hours = within(row).getByText('12');
    const select = () => {
      const range = document.createRange();
      range.selectNodeContents(hours);
      window.getSelection()?.removeAllRanges();
      window.getSelection()?.addRange(range);
    };

    // натиснули без виділення, протягнули — виділили «12», відпустили: це виділення, а не відкриття
    window.getSelection()?.removeAllRanges();
    fireEvent.mouseDown(hours);
    select();
    fireEvent.click(hours);
    expect(onRowClick).not.toHaveBeenCalled();

    // те саме виділення лишилося, а людина просто клікнула по рядку — відкриваємо
    fireEvent.mouseDown(hours);
    fireEvent.click(hours);
    expect(onRowClick).toHaveBeenCalledTimes(1);
    window.getSelection()?.removeAllRanges();
  });

  it('натискання рядка тонує його без зсуву, натиск на «⋯» — ні', () => {
    renderTable({ onRowClick: vi.fn(), rowActions: (row) => <button type="button">Дії: {row.name}</button> });
    const row = rowOf('Кренцін');
    expect(row.className).toContain('[&:active:not(:has([data-row-actions]_:active))]:bg-active');
    expect(row.className).not.toMatch(/scale|translate/);
    expect(within(row).getByRole('button', { name: 'Дії: Кренцін' }).closest('td')).toHaveAttribute('data-row-actions');
  });

  it('на телефоні рядок списку — кнопка з тонуванням під час натиску; без onRowClick — без кнопки', () => {
    const onRowClick = vi.fn();
    const { unmount } = renderWithProviders(
      <DataTable
        caption="Викладачі"
        columns={COLUMNS}
        rows={ROWS}
        getRowId={(row) => row.id}
        onRowClick={onRowClick}
        mobileRow={(row) => ({ title: row.name, caption: `${row.hours} год` })}
      />,
    );
    const list = within(screen.getByRole('list', { name: 'Викладачі' }));
    const item = list.getByRole('button', { name: /Кренцін/ });
    expect(item.closest('li')?.className).toContain('has-[>button:active]:bg-active');
    fireEvent.click(item);
    expect(onRowClick).toHaveBeenCalledTimes(1);
    unmount();

    renderWithProviders(
      <DataTable
        caption="Викладачі"
        columns={COLUMNS}
        rows={ROWS}
        getRowId={(row) => row.id}
        mobileRow={(row) => ({ title: row.name, caption: `${row.hours} год` })}
      />,
    );
    expect(within(screen.getByRole('list', { name: 'Викладачі' })).queryByRole('button', { name: /Кренцін/ })).not.toBeInTheDocument();
  });
});
