import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';

/** Вужче 768 px таблиця або стає списком, або прокручується всередині себе — сторінка вбік не їде ніколи. */
export const RESPONSIVE_TABLE_QUERY = '(max-width: 767.98px)';

export interface ResponsiveTableColumn<T> {
  id: string;
  /** Підпис стовпця; у списку на телефоні — підпис значення («Пропуски: 12 год»). */
  header: string;
  cell: (row: T) => ReactNode;
  /** Числа: праворуч і табличні цифри. */
  numeric?: boolean;
  /** Ширина стовпця на ширших екранах: `8rem`, `20%`. */
  width?: string;
}

/** Рядок у списку на телефоні: назва, один рядок підпису, коротке значення праворуч. */
export interface ResponsiveTableMobileRow {
  title: ReactNode;
  caption?: ReactNode;
  /** Одне значення чи стан праворуч: «12 год», `StatusText`. */
  trailing?: ReactNode;
}

export interface ResponsiveTableProps<T> {
  /** Назва таблиці для читача екрана (і області прокрутки). */
  caption: string;
  columns: ReadonlyArray<ResponsiveTableColumn<T>>;
  rows: readonly T[];
  getRowId: (row: T) => string;
  /**
   * Що робити вужче 768 px: `stack` — список рядків (назва, підпис, значення); `scroll` — та сама таблиця,
   * що прокручується всередині себе з прилиплим першим стовпцем (матриці, де важливо порівнювати стовпці).
   */
  narrow?: 'stack' | 'scroll';
  /** Як скласти рядок у список. Без цього — перший стовпець назвою, решта парами «Підпис: значення». */
  mobileRow?: (row: T) => ResponsiveTableMobileRow;
  /** Порожній стан замість таблиці. */
  empty?: ReactNode;
  /** Тло під таблицею: прилиплий стовпець має бути того самого кольору (`surface` — усередині `Panel`). */
  surface?: 'canvas' | 'surface';
  className?: string;
}

/**
 * Легка таблиця для звітів і зведень (без сортування, сторінок і вибору — для цього `DataTable`).
 * Гарантія одна: на жодній ширині вона не робить горизонтальної прокрутки сторінки. Вужче 768 px —
 * список (`stack`) або власна область прокрутки (`scroll`) з прилиплим першим стовпцем і тінню, що
 * зʼявляється, лише коли під стовпцем щось сховалося. Область прокрутки отримує фокус клавіатурою,
 * лише коли їй справді є що прокручувати.
 */
export function ResponsiveTable<T>({
  caption,
  columns,
  rows,
  getRowId,
  narrow = 'stack',
  mobileRow,
  empty,
  surface = 'canvas',
  className,
}: ResponsiveTableProps<T>) {
  const phone = useMediaQuery(RESPONSIVE_TABLE_QUERY);
  if (rows.length === 0 && empty) return <>{empty}</>;
  if (phone && narrow === 'stack') {
    return <StackedList caption={caption} columns={columns} rows={rows} getRowId={getRowId} mobileRow={mobileRow} className={className} />;
  }
  return (
    <ScrollTable
      caption={caption}
      columns={columns}
      rows={rows}
      getRowId={getRowId}
      stickyFirst={narrow === 'scroll'}
      surface={surface}
      className={className}
    />
  );
}

function StackedList<T>({
  caption,
  columns,
  rows,
  getRowId,
  mobileRow,
  className,
}: Pick<ResponsiveTableProps<T>, 'caption' | 'columns' | 'rows' | 'getRowId' | 'mobileRow' | 'className'>) {
  const [first, ...rest] = columns;
  return (
    <ul aria-label={caption} className={cn('flex flex-col', className)}>
      {rows.map((row) => {
        const custom = mobileRow?.(row);
        return (
          <li key={getRowId(row)} className="flex items-start gap-3 border-b border-separator py-3">
            <div className="flex min-w-0 flex-1 flex-col gap-1">
              <span className="text-cell text-primary">{custom ? custom.title : first?.cell(row)}</span>
              {custom ? (
                custom.caption ? <span className="text-caption text-secondary">{custom.caption}</span> : null
              ) : rest.length > 0 ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-caption">
                  {rest.map((column) => (
                    <div key={column.id} className="contents">
                      <dt className="text-muted">{column.header}</dt>
                      <dd className={cn('min-w-0 text-secondary', column.numeric && 'figures')}>{column.cell(row)}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
            </div>
            {custom?.trailing ? <span className="figures shrink-0 text-ui text-primary">{custom.trailing}</span> : null}
          </li>
        );
      })}
    </ul>
  );
}

function ScrollTable<T>({
  caption,
  columns,
  rows,
  getRowId,
  stickyFirst,
  surface,
  className,
}: Pick<ResponsiveTableProps<T>, 'caption' | 'columns' | 'rows' | 'getRowId' | 'className'> & {
  stickyFirst: boolean;
  surface: 'canvas' | 'surface';
}) {
  const region = useRef<HTMLDivElement | null>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [scrolled, setScrolled] = useState(false);

  const measure = useCallback(() => {
    const element = region.current;
    if (!element) return;
    setOverflowing(element.scrollWidth > element.clientWidth + 1);
    // у RTL scrollLeft відʼємний: зсув від початку — модуль
    setScrolled(Math.abs(element.scrollLeft) > 0);
  }, []);

  useEffect(() => {
    const element = region.current;
    if (!element) return;
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [measure, rows, columns]);

  const sticky = (index: number) =>
    stickyFirst && index === 0
      ? cn('sticky start-0 z-10', surface === 'surface' ? 'bg-surface' : 'bg-canvas', scrolled && 'shadow-[inset_-1px_0_0_var(--border-color-separator)] rtl:shadow-[inset_1px_0_0_var(--border-color-separator)]')
      : undefined;

  return (
    <div
      ref={region}
      role="region"
      aria-label={caption}
      // фокус лише тоді, коли є що прокручувати: інакше зайва зупинка Tab
      tabIndex={overflowing ? 0 : undefined}
      onScroll={measure}
      data-overflowing={overflowing ? '' : undefined}
      className={cn(
        'max-w-full overflow-x-auto overscroll-x-contain rounded-control',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
        className,
      )}
    >
      <table className="w-full border-collapse text-start text-cell">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-b border-separator">
            {columns.map((column, index) => (
              <th
                key={column.id}
                scope="col"
                style={column.width ? { width: column.width } : undefined}
                className={cn(
                  'h-10 px-3 text-caption font-[650] whitespace-nowrap text-secondary',
                  column.numeric ? 'text-end' : 'text-start',
                  sticky(index),
                )}
              >
                {column.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={getRowId(row)} className="border-b border-separator">
              {columns.map((column, index) => {
                const Cell = index === 0 ? 'th' : 'td';
                return (
                  <Cell
                    key={column.id}
                    scope={index === 0 ? 'row' : undefined}
                    className={cn(
                      'h-11 px-3 text-primary',
                      index === 0 ? 'text-start font-[550]' : '',
                      column.numeric ? 'figures text-end whitespace-nowrap' : '',
                      sticky(index),
                    )}
                  >
                    {column.cell(row)}
                  </Cell>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
