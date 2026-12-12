import { useLayoutEffect, useRef } from 'react';
import type { RosterColumnDto, RosterColumnRole } from '@/api/roster-import';
import { Select, type SelectOption } from '@/components/ui';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/cn';
import { columnLetter, ROLE_INFO, ROLE_ORDER, STORED_ROLES } from './roster-mapping';
import { snapChip } from './snap';

/** Вужче 768 px стовпці йдуть списком згори вниз, ширше — рядком карток, як стовпці таблиці. */
export const COLUMN_LIST_QUERY = '(max-width: 767.98px)';

const OPTIONS: ReadonlyArray<SelectOption<RosterColumnRole>> = ROLE_ORDER.map((role) => ({
  value: role,
  label: ROLE_INFO[role].label,
  description: ROLE_INFO[role].description,
}));

/** Тон чипа — не колір, а форма: збережене — заповнене, лише прочитане — тихе, пропущене — пунктир. */
function chipClass(role: RosterColumnRole): string {
  if (role === 'IGNORE') return 'border-dashed border-control bg-transparent text-muted';
  if (STORED_ROLES.has(role)) return 'border-transparent bg-selected font-[650] text-accent';
  return 'border-transparent bg-sunken text-secondary';
}

const columnName = (column: RosterColumnDto) => `${columnLetter(column.index)}${column.header ? ` «${column.header}»` : ''}`;

interface ColumnRolesProps {
  columns: readonly RosterColumnDto[];
  onRoleChange: (index: number, role: RosterColumnRole) => void;
  /** Стовпці, у яких сервер не впевнений або яких бракує: підсвічуються, щоб людина глянула саме туди. */
  attention?: ReadonlySet<number>;
  disabled?: boolean;
}

/**
 * «Ми зрозуміли так»: для кожного стовпця — чип ролі над заголовком і першими значеннями. Чип — це вибір: натиснули,
 * обрали іншу роль, і роль «перескочила» (якщо вона вже була в іншому стовпці, той стає «Пропустити»).
 */
export function ColumnRoles({ columns, onRoleChange, attention, disabled }: ColumnRolesProps) {
  const phone = useMediaQuery(COLUMN_LIST_QUERY);
  const chips = useRef(new Map<number, HTMLElement>());
  const previous = useRef<Map<number, RosterColumnRole> | null>(null);

  // перша поява — усі чипи по черзі; далі — лише ті, чия роль змінилася
  useLayoutEffect(() => {
    const before = previous.current;
    columns.forEach((column, order) => {
      if (before === null) snapChip(chips.current.get(column.index) ?? null, order);
      else if (before.get(column.index) !== column.role) snapChip(chips.current.get(column.index) ?? null);
    });
    previous.current = new Map(columns.map((c) => [c.index, c.role]));
  }, [columns]);

  const chip = (column: RosterColumnDto, className?: string) => (
    <span
      ref={(el) => {
        if (el) chips.current.set(column.index, el);
        else chips.current.delete(column.index);
      }}
      className={cn('block', className)}
    >
      <Select<RosterColumnRole>
        aria-label={`Що в стовпці ${columnName(column)}`}
        value={column.role}
        onValueChange={(role) => onRoleChange(column.index, role)}
        options={OPTIONS}
        disabled={disabled}
        className={cn('h-9 w-full rounded-full border px-3 text-ui', chipClass(column.role))}
        contentClassName="max-h-80"
      />
    </span>
  );

  const samples = (column: RosterColumnDto) =>
    column.samples.length > 0 ? column.samples : ['порожньо'];

  if (phone) {
    return (
      <ul aria-label="Стовпці таблиці" className="flex flex-col divide-y divide-separator">
        {columns.map((column) => (
          <li key={column.index} data-attention={attention?.has(column.index) || undefined} className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0">
            <div className="flex min-w-0 items-baseline gap-2">
              <span className="figures text-caption text-muted">{columnLetter(column.index)}</span>
              <span className="min-w-0 truncate text-ui text-primary">{column.header ?? 'без заголовка'}</span>
              {attention?.has(column.index) ? <span className="ms-auto shrink-0 text-meta text-change">перевірте</span> : null}
            </div>
            <p className={cn('truncate text-caption', column.samples.length > 0 ? 'text-secondary' : 'text-muted')}>{samples(column).join(', ')}</p>
            {chip(column)}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <div className="-mx-1 overflow-x-auto px-1 pb-2" role="group" aria-label="Стовпці таблиці">
      <ol className="flex w-max gap-2">
        {columns.map((column) => {
          const flagged = attention?.has(column.index) ?? false;
          return (
            <li
              key={column.index}
              data-attention={flagged || undefined}
              className={cn(
                'flex w-44 shrink-0 flex-col gap-3 rounded-popover border p-3',
                flagged ? 'border-change bg-change-subtle' : 'border-separator bg-surface',
              )}
            >
              {chip(column)}
              <div className="flex min-w-0 flex-col gap-1">
                <span className="flex min-w-0 items-baseline gap-1.5">
                  <span className="figures text-caption text-muted">{columnLetter(column.index)}</span>
                  <span className="min-w-0 truncate text-caption font-[650] text-primary" title={column.header ?? undefined}>
                    {column.header ?? 'без заголовка'}
                  </span>
                </span>
                <ul className={cn('flex flex-col gap-0.5 text-caption', column.role === 'IGNORE' || column.samples.length === 0 ? 'text-muted' : 'text-secondary')}>
                  {samples(column).map((value, i) => (
                    <li key={`${i}-${value}`} className="truncate" title={value}>
                      {value}
                    </li>
                  ))}
                </ul>
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
