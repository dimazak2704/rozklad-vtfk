import { CircleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { SheetsCellState, SheetsPreviewDto, SheetsTargetDto } from '@/api/sheets-migration';
import { cn } from '@/lib/cn';
import { formatShortWeekdayDate } from '@/lib/date';
import { CELL_STATE_WORD, previewGrid, targetLabel } from './wizard-model';

/** Shape and word first (DESIGN §3.3): wash, underline or strike-through; the colour only repeats it. */
const CELL_CLASS: Readonly<Record<SheetsCellState, string>> = {
  NEW: 'bg-add-subtle text-primary font-[650]',
  OVERWRITE: 'bg-change-subtle text-change font-[650] underline decoration-2 underline-offset-4',
  SAME: 'text-muted',
  KEPT: 'text-muted line-through',
  INVALID: 'text-cancel font-[650] line-through',
  SKIPPED: 'text-disabled',
};

const LEGEND: ReadonlyArray<{ state: SheetsCellState; label: string; sample: string }> = [
  { state: 'NEW', label: 'Нова в журналі', sample: '5' },
  { state: 'OVERWRITE', label: 'Замінить наявну', sample: '4' },
  { state: 'SAME', label: 'Уже є', sample: '5' },
  { state: 'KEPT', label: 'Лишаємо як у журналі', sample: '3' },
  { state: 'INVALID', label: 'Журнал не знає значення', sample: '5+' },
  { state: 'SKIPPED', label: 'Не переносимо', sample: 'н' },
];

interface CellPreviewProps {
  preview: Pick<SheetsPreviewDto, 'columns' | 'students' | 'cells' | 'roster' | 'targets'>;
  /** The server is re-checking: the cells are from the previous check. */
  stale?: boolean;
}

/**
 * The tinted preview: one row per student, one column per placed sheet column (in journal order), each value
 * tinted by what will happen to it. On narrow screens the table scrolls inside its own region with the names
 * pinned, so the page never scrolls sideways.
 */
export function CellPreview({ preview, stale }: CellPreviewProps) {
  const grid = previewGrid(preview);
  const targets = new Map(preview.targets.map((t) => [t.id, t]));
  const used = new Set(preview.cells.map((c) => c.state));
  const region = useRef<HTMLDivElement>(null);
  const [overflows, setOverflows] = useState(false);

  useEffect(() => {
    const element = region.current;
    if (!element) return;
    const measure = () => setOverflows(element.scrollWidth > element.clientWidth + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [grid.columns.length, grid.rows.length]);

  if (grid.columns.length === 0 || grid.rows.length === 0) {
    return <p className="text-body text-secondary">Жодного стовпця не вибрано, тож переносити нічого. Поверніться до кроку «Стовпці».</p>;
  }

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ul aria-label="Що означають кольори" className="flex flex-wrap gap-x-4 gap-y-1.5">
        {LEGEND.filter((item) => used.has(item.state)).map((item) => (
          <li key={item.state} className="inline-flex items-center gap-2 text-caption text-secondary">
            <span aria-hidden="true" className={cn('figures inline-flex h-6 min-w-7 items-center justify-center rounded-tag px-1 text-ui', CELL_CLASS[item.state])}>
              {item.sample}
            </span>
            {item.label}
          </li>
        ))}
      </ul>

      <div
        ref={region}
        role="region"
        aria-label="Попередній перегляд перенесення"
        aria-busy={stale || undefined}
        tabIndex={overflows ? 0 : undefined}
        className={cn(
          'relative max-h-[min(36rem,70dvh)] max-w-full min-w-0 overflow-auto rounded-panel border border-default bg-surface transition-opacity duration-150',
          'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
          stale && 'opacity-60',
        )}
      >
        <table className="w-max min-w-full border-separate border-spacing-0 text-ui">
          <caption className="sr-only">Значення з таблиці й що з ними станеться в журналі</caption>
          <thead>
            <tr>
              <th scope="col" className="sticky top-0 left-0 z-20 min-w-40 border-b border-separator bg-surface px-3 py-2 text-start text-caption font-[650] text-secondary">
                Студент
              </th>
              {grid.columns.map((column) => {
                const target = column.targetColumnId ? targets.get(column.targetColumnId) : undefined;
                return (
                  <th key={column.index} scope="col" className="sticky top-0 z-10 border-b border-separator bg-surface px-2 py-2 text-center align-bottom font-normal">
                    <span className="sr-only">{target ? targetLabel(target) : column.header}, стовпець {column.letter} таблиці</span>
                    <span aria-hidden="true" className="flex flex-col items-center leading-tight">
                      <span className="figures text-caption font-[650] text-primary">{headDate(target, column.header)}</span>
                      <span className="text-meta text-muted">{headSub(target, column.letter)}</span>
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {grid.rows.map((row) => (
              <tr key={row.row}>
                <th scope="row" className={cn('sticky left-0 z-[5] max-w-56 border-b border-separator bg-surface px-3 py-1.5 text-start font-normal', overflows && 'shadow-[1px_0_0_var(--border-color-separator)]')}>
                  <span className="block truncate text-ui font-[600] text-primary">{row.studentName ?? row.name}</span>
                  {row.studentName && !row.studentName.startsWith(row.name) ? <span className="block truncate text-meta text-muted">у таблиці «{row.name}»</span> : null}
                </th>
                {grid.columns.map((column) => {
                  const cell = grid.cell(row.row, column.index);
                  return (
                    <td key={column.index} className="border-b border-separator p-1 text-center">
                      {cell ? (
                        <span
                          title={CELL_STATE_WORD[cell.state]}
                          className={cn('figures inline-flex h-8 min-w-9 items-center justify-center gap-0.5 rounded-tag px-1.5', CELL_CLASS[cell.state])}
                        >
                          {cell.value}
                          {cell.state === 'INVALID' ? <CircleAlert aria-hidden="true" className="size-3" /> : null}
                          <span className="sr-only">: {CELL_STATE_WORD[cell.state]}</span>
                        </span>
                      ) : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function headDate(target: SheetsTargetDto | undefined, fallback: string): string {
  if (!target) return fallback;
  if (target.kind === 'LESSON' && target.date) return formatShortWeekdayDate(target.date).split(', ')[1] ?? target.date;
  return target.title?.trim() || fallback;
}

function headSub(target: SheetsTargetDto | undefined, letter: string): string {
  const pair = target?.kind === 'LESSON' && target.pair !== null ? `${target.pair} п. · ` : '';
  return `${pair}з ${letter}`;
}
