import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Pencil, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { ActionSheet } from './ActionSheet';
import { BottomActionBar } from './BottomActionBar';
import { Button } from './Button';
import { Dialog, DialogContent } from './Dialog';
import { FILTER_SHEET_QUERY, FilterSheet } from './FilterSheet';
import { ACTION_SHEET_QUERY, MoreMenu } from './MoreMenu';
import { RESPONSIVE_TABLE_QUERY, ResponsiveTable, type ResponsiveTableColumn } from './ResponsiveTable';
import { StickySubHeader } from './StickySubHeader';
import { TOAST_CLEARANCE_VAR } from './toastClearance';

const original = window.matchMedia;

/** Емуляція ширини й вказівника: збігаються лише перелічені медіазапити. */
function emulate(...matching: string[]) {
  window.matchMedia = ((query: string) => ({ ...original(query), matches: matching.includes(query) }));
}

beforeAll(() => {
  // jsdom не вміє захоплювати вказівник, а vaul викликає це на pointerdown усередині шторки
  Element.prototype.setPointerCapture ??= () => {};
  Element.prototype.releasePointerCapture ??= () => {};
});

afterEach(() => {
  window.matchMedia = original;
});

function GroupFilter({ onReset = () => {} }: { onReset?: () => void }) {
  const [course, setCourse] = useState('');
  return (
    <FilterSheet activeCount={course ? 1 : 0} onReset={onReset} resultLabel="Показати 4 групи">
      <label>
        Курс
        <input value={course} onChange={(event) => setCourse(event.target.value)} />
      </label>
    </FilterSheet>
  );
}

describe('FilterSheet', () => {
  it('від 768 px — рядок полів без кнопки; «Скинути» лише коли щось вибрано', async () => {
    const user = userEvent.setup();
    const onReset = vi.fn();
    renderWithProviders(<GroupFilter onReset={onReset} />);
    expect(screen.getByRole('group', { name: 'Фільтри' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Фільтри/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Скинути' })).not.toBeInTheDocument();
    await user.type(screen.getByLabelText('Курс'), '4');
    await user.click(screen.getByRole('button', { name: 'Скинути' }));
    expect(onReset).toHaveBeenCalledTimes(1);
  });

  it('на телефоні — кнопка з числом вибраних, шторка з тими самими полями, головна кнопка закриває її', async () => {
    emulate(FILTER_SHEET_QUERY);
    const user = userEvent.setup();
    renderWithProviders(<GroupFilter />);
    const trigger = screen.getByRole('button', { name: 'Фільтри' });
    expect(trigger).toHaveAttribute('aria-haspopup', 'dialog');
    await user.click(trigger);
    const sheet = await screen.findByRole('dialog', { name: 'Фільтри' });
    await user.type(within(sheet).getByLabelText('Курс'), '4');
    expect(within(sheet).getByRole('button', { name: 'Скинути' })).toBeEnabled();
    await user.click(within(sheet).getByRole('button', { name: 'Показати 4 групи' }));
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
    // число на кнопці — вибраних фільтрів; читач екрана чує «Фільтри, вибрано: 1»
    expect(trigger).toHaveAccessibleName(/^Фільтри\s*, вибрано:\s*1$/);
  });

  it('на телефоні без результатів — рядок стану, а головна кнопка лишається «Готово»', async () => {
    emulate(FILTER_SHEET_QUERY);
    const user = userEvent.setup();
    renderWithProviders(
      <FilterSheet activeCount={1} onReset={() => {}} resultNote="Нічого не знайдено.">
        <label>
          Курс
          <input defaultValue="9" />
        </label>
      </FilterSheet>,
    );
    await user.click(screen.getByRole('button', { name: /Фільтри/ }));
    const sheet = await screen.findByRole('dialog', { name: 'Фільтри' });
    expect(within(sheet).getByRole('status')).toHaveTextContent('Нічого не знайдено.');
    expect(within(sheet).getByRole('button', { name: 'Готово' })).toBeInTheDocument();
    expect(within(sheet).queryByRole('button', { name: 'Нічого не знайдено.' })).not.toBeInTheDocument();
  });

  it('на телефоні без вибраних фільтрів «Скинути» вимкнене', async () => {
    emulate(FILTER_SHEET_QUERY);
    const user = userEvent.setup();
    renderWithProviders(<GroupFilter />);
    await user.click(screen.getByRole('button', { name: 'Фільтри' }));
    expect(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Скинути' })).toBeDisabled();
  });
});

describe('ActionSheet і MoreMenu', () => {
  const items = [
    { label: 'Редагувати', icon: <Pencil />, onSelect: vi.fn() },
    { label: 'Відкрити журнал', to: '/me/journal' },
    { label: 'Видалити', icon: <Trash2 />, tone: 'danger' as const, separatorBefore: true, onSelect: vi.fn() },
    { label: 'Недоступно', disabled: true, onSelect: vi.fn() },
  ];

  it('шторка: вибір закриває її і лише тоді виконує дію; вимкнений пункт не натискається', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    const select = vi.fn();
    renderWithProviders(
      <ActionSheet open onOpenChange={onOpenChange} title="4КІ1 · Математика" items={[{ label: 'Видалити', tone: 'danger', onSelect: select }, items[3]!]} />,
    );
    const sheet = await screen.findByRole('dialog', { name: '4КІ1 · Математика' });
    expect(within(sheet).getByRole('button', { name: 'Недоступно' })).toBeDisabled();
    await user.click(within(sheet).getByRole('button', { name: 'Видалити' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onOpenChange.mock.invocationCallOrder[0]!).toBeLessThan(select.mock.invocationCallOrder[0]!);
  });

  it('MoreMenu мишею — звичайне меню', async () => {
    const user = userEvent.setup();
    renderWithProviders(<MoreMenu items={items} />);
    await user.click(screen.getByRole('button', { name: 'Ще дії' }));
    expect(await screen.findByRole('menu')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(within(screen.getByRole('menu')).getAllByRole('separator')).toHaveLength(1);
  });

  it('розділювач перед першим видимим пунктом не малюється — ні в меню, ні в шторці', async () => {
    const user = userEvent.setup();
    const first = [{ label: 'Інші журнали групи', separatorBefore: true, onSelect: vi.fn() }, items[1]!];
    const { unmount } = renderWithProviders(<MoreMenu items={first} />);
    await user.click(screen.getByRole('button', { name: 'Ще дії' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).queryByRole('separator')).not.toBeInTheDocument();
    unmount();

    renderWithProviders(<ActionSheet open onOpenChange={vi.fn()} title="Дії" items={first} />);
    const sheet = await screen.findByRole('dialog', { name: 'Дії' });
    expect(within(sheet).getAllByRole('listitem')[0]).not.toHaveClass('border-t');
  });

  it('MoreMenu пальцем на телефоні — шторка знизу з тими самими пунктами, посилання ведуть куди треба', async () => {
    emulate(ACTION_SHEET_QUERY);
    const user = userEvent.setup();
    renderWithProviders(<MoreMenu items={items} label="Дії з журналом" />);
    const trigger = screen.getByRole('button', { name: 'Дії з журналом' });
    await user.click(trigger);
    const sheet = await screen.findByRole('dialog', { name: 'Дії з журналом' });
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(within(sheet).getByRole('link', { name: 'Відкрити журнал' })).toHaveAttribute('href', '/me/journal');
    await user.click(within(sheet).getByRole('button', { name: 'Редагувати' }));
    expect(items[0]!.onSelect).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(trigger).toHaveAttribute('aria-expanded', 'false'));
  });
});

describe('BottomActionBar', () => {
  it('область з назвою, стан озвучується ввічливо, сповіщення піднімаються над панеллю', () => {
    const { unmount } = renderWithProviders(
      <BottomActionBar label="Збереження відмітки" status="Змінено 3 позначки">
        <Button variant="primary">Зберегти</Button>
      </BottomActionBar>,
    );
    const region = screen.getByRole('region', { name: 'Збереження відмітки' });
    expect(within(region).getByText('Змінено 3 позначки')).toHaveAttribute('aria-live', 'polite');
    expect(region.className).toContain('bottom-[calc(var(--tabbar-height)+env(safe-area-inset-bottom)+0.75rem)]');
    // jsdom не має розмітки (висота 0) — перевіряємо, що панель зареєстрована і знята без залишку
    unmount();
    expect(document.documentElement.style.getPropertyValue(TOAST_CLEARANCE_VAR)).toBe('');
  });

  it('без нижніх вкладок — над безпечною зоною, без висоти панелі вкладок', () => {
    renderWithProviders(
      <BottomActionBar label="Друк" aboveTabBar={false}>
        <Button>Друкувати</Button>
      </BottomActionBar>,
    );
    expect(screen.getByRole('region', { name: 'Друк' }).className).not.toContain('tabbar-height');
  });
});

describe('StickySubHeader', () => {
  it('область називається заголовком; лінія зʼявляється, лише коли панель прилипла', () => {
    let notify: (entries: Array<Partial<IntersectionObserverEntry>>) => void = () => {};
    class FakeObserver {
      constructor(callback: (entries: Array<Partial<IntersectionObserverEntry>>) => void) {
        notify = callback;
      }
      observe() {}
      disconnect() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeObserver);
    try {
      renderWithProviders(
        <StickySubHeader title="4КІ1 · Основи програмування">
          <Button>Фільтри</Button>
        </StickySubHeader>,
      );
      const region = screen.getByRole('region', { name: '4КІ1 · Основи програмування' });
      expect(region).not.toHaveAttribute('data-stuck');
      act(() => notify([{ isIntersecting: false, boundingClientRect: { top: -10 } as DOMRectReadOnly }]));
      expect(region).toHaveAttribute('data-stuck');
      act(() => notify([{ isIntersecting: true, boundingClientRect: { top: 40 } as DOMRectReadOnly }]));
      expect(region).not.toHaveAttribute('data-stuck');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

interface Row {
  id: string;
  name: string;
  hours: number;
}

const rows: Row[] = [
  { id: '1', name: 'Бойко Ірина', hours: 12 },
  { id: '2', name: 'Гнатюк Остап', hours: 0 },
];
const columns: ResponsiveTableColumn<Row>[] = [
  { id: 'name', header: 'Студент', cell: (row) => row.name },
  { id: 'hours', header: 'Пропуски, год', cell: (row) => row.hours, numeric: true },
];

describe('ResponsiveTable', () => {
  it('на ширшому екрані — справжня таблиця з підписом і заголовками рядків', () => {
    renderWithProviders(<ResponsiveTable caption="Пропуски 4КІ1" columns={columns} rows={rows} getRowId={(row) => row.id} />);
    const table = screen.getByRole('table', { name: 'Пропуски 4КІ1' });
    expect(within(table).getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual(['Студент', 'Пропуски, год']);
    expect(within(table).getByRole('rowheader', { name: 'Бойко Ірина' })).toBeInTheDocument();
    // нічого прокручувати — області прокрутки не треба зупинки Tab
    expect(screen.getByRole('region', { name: 'Пропуски 4КІ1' })).not.toHaveAttribute('tabindex');
  });

  it('на телефоні — список: назва й пари «Підпис: значення», без таблиці', () => {
    emulate(RESPONSIVE_TABLE_QUERY);
    renderWithProviders(<ResponsiveTable caption="Пропуски 4КІ1" columns={columns} rows={rows} getRowId={(row) => row.id} />);
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Пропуски 4КІ1' });
    const first = within(list).getAllByRole('listitem')[0]!;
    expect(first).toHaveTextContent('Бойко Ірина');
    expect(within(first).getByRole('term')).toHaveTextContent('Пропуски, год');
    expect(within(first).getByRole('definition')).toHaveTextContent('12');
  });

  it('на телефоні з mobileRow — свій рядок зі значенням праворуч', () => {
    emulate(RESPONSIVE_TABLE_QUERY);
    renderWithProviders(
      <ResponsiveTable
        caption="Пропуски"
        columns={columns}
        rows={rows}
        getRowId={(row) => row.id}
        mobileRow={(row) => ({ title: row.name, caption: 'неповажні', trailing: `${row.hours} год` })}
      />,
    );
    expect(screen.getByText('12 год')).toBeInTheDocument();
    expect(screen.queryByRole('term')).not.toBeInTheDocument();
  });

  it('narrow="scroll" лишає таблицю на телефоні, а переповнена область отримує фокус клавіатурою', () => {
    emulate(RESPONSIVE_TABLE_QUERY);
    const scrollWidth = vi.spyOn(HTMLElement.prototype, 'scrollWidth', 'get').mockReturnValue(900);
    const clientWidth = vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360);
    try {
      renderWithProviders(<ResponsiveTable caption="Матриця" narrow="scroll" columns={columns} rows={rows} getRowId={(row) => row.id} />);
      expect(screen.getByRole('table', { name: 'Матриця' })).toBeInTheDocument();
      const region = screen.getByRole('region', { name: 'Матриця' });
      expect(region).toHaveAttribute('tabindex', '0');
      expect(within(region).getByRole('rowheader', { name: 'Бойко Ірина' }).className).toContain('sticky');
    } finally {
      scrollWidth.mockRestore();
      clientWidth.mockRestore();
    }
  });

  it('порожньо — порожній стан замість таблиці', () => {
    renderWithProviders(
      <ResponsiveTable caption="Пропуски" columns={columns} rows={[]} getRowId={(row) => row.id} empty={<p>Пропусків немає.</p>} />,
    );
    expect(screen.getByText('Пропусків немає.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
  });
});

describe('Dialog', () => {
  it('вужче 768 px — шторка знизу: вікно по центру й рамка лише від md', async () => {
    renderWithProviders(
      <Dialog open>
        <DialogContent title="Нова відсутність">Вміст</DialogContent>
      </Dialog>,
    );
    const dialog = await screen.findByRole('dialog', { name: 'Нова відсутність' });
    expect(dialog.className).toContain('rounded-t-dialog');
    expect(dialog.className).toContain('md:rounded-dialog');
    expect(dialog.className).not.toMatch(/(^|\s)sm:/);
  });
});
