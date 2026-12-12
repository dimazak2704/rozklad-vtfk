import { CircleAlert, Ellipsis } from 'lucide-react';
import { useRef, type PointerEvent } from 'react';
import type { GradebookMarkDto } from '@/api/types';
import { IconButton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { markTone, rowKey, type RollCallRow } from './roll-call-model';
import './roll-call.css';

/** Довгий дотик відкриває шторку позначок (як у Google Таблицях на телефоні — меню клітинки). */
export const LONG_PRESS_MS = 500;

export interface RollCallListProps {
  rows: readonly RollCallRow[];
  marks: readonly GradebookMarkDto[];
  /** Дотик: наступне значення циклу. */
  onTap: (row: RollCallRow) => void;
  /** Довгий дотик, правий клік чи «⋯»: шторка з усіма позначками. */
  onPick: (row: RollCallRow) => void;
}

function stateWord(row: RollCallRow, marks: readonly GradebookMarkDto[]): string {
  if (row.markCode === null) return 'присутній';
  const meaning = marks.find((mark) => mark.code === row.markCode)?.meaning;
  return meaning ? `«${row.markCode}», ${meaning.toLocaleLowerCase('uk')}` : `«${row.markCode}»`;
}

function Row({ row, marks, onTap, onPick }: { row: RollCallRow } & Omit<RollCallListProps, 'rows'>) {
  const timer = useRef<number | null>(null);
  const longPressed = useRef(false);
  const { student } = row;
  const name = `${student.student.lastName} ${student.student.firstName}`;

  const cancel = () => {
    if (timer.current !== null) window.clearTimeout(timer.current);
    timer.current = null;
  };
  const start = (event: PointerEvent<HTMLButtonElement>) => {
    if (!row.writable || event.button !== 0) return;
    longPressed.current = false;
    cancel();
    timer.current = window.setTimeout(() => {
      timer.current = null;
      longPressed.current = true;
      onPick(row);
    }, LONG_PRESS_MS);
  };

  const subgroup = student.subgroupNumber !== null && student.subgroupNumber > 0 ? student.subgroupNumber : null;
  const status = [stateWord(row, marks), row.pending ? 'ще не збережено' : null, row.issue ? 'потребує рішення' : null].filter(Boolean).join(', ');

  return (
    <li className="flex items-center gap-1 border-b border-separator last:border-b-0" data-student={student.student.id}>
      <button
        type="button"
        disabled={!row.writable}
        className={cn(
          'flex min-h-14 min-w-0 flex-1 items-center gap-3 rounded-control px-2 text-start outline-none select-none [-webkit-touch-callout:none]',
          'transition-colors duration-150 hover-fine:bg-hover active:bg-active focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus',
          'disabled:cursor-default disabled:hover:bg-transparent',
        )}
        onPointerDown={start}
        onPointerUp={cancel}
        onPointerLeave={cancel}
        onPointerCancel={cancel}
        onContextMenu={(event) => {
          event.preventDefault();
          cancel();
          if (row.writable && !longPressed.current) {
            longPressed.current = true;
            onPick(row);
          }
        }}
        onClick={() => {
          if (longPressed.current) {
            longPressed.current = false;
            return;
          }
          onTap(row);
        }}
      >
        {/* назва кнопки — те, що видно (номер, імʼя, підгрупа, значок), і стан словами для читача екрана */}
        <span className="figures w-5 shrink-0 text-end text-caption text-muted">{student.position}</span>{' '}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className={cn('truncate text-cell', row.markCode === null ? 'text-primary' : 'text-secondary', !row.writable && 'text-disabled')}>
            {name}
          </span>
          {subgroup ? (
            <>
              {' '}
              <span className="text-caption text-muted">підгрупа {subgroup}</span>
            </>
          ) : null}
        </span>{' '}
        <span className="relative grid size-11 shrink-0 place-items-center">
          {row.markCode !== null ? (
            <span
              key={row.markCode}
              className={cn('rc-tap grid size-10 place-items-center rounded-cell bg-sunken text-heading font-semibold', markTone(marks, row.markCode))}
            >
              {row.markCode}
            </span>
          ) : null}
          {row.issue ? (
            <CircleAlert aria-hidden="true" className="absolute -top-0.5 -right-0.5 size-4 rounded-full bg-canvas text-danger" />
          ) : row.pending ? (
            <span aria-hidden="true" className="absolute top-0.5 right-0.5 size-2.5 rounded-full border-2 border-canvas bg-[var(--fill-change)]" />
          ) : null}
        </span>
        <span className="sr-only">: {status}</span>
      </button>
      {row.writable ? (
        <IconButton
          label={`Інша позначка: ${student.student.shortName}`}
          icon={<Ellipsis aria-hidden="true" className="size-5" />}
          size="lg"
          hideTooltip
          className="text-muted"
          onClick={() => onPick(row)}
        />
      ) : null}
    </li>
  );
}

/**
 * Список пари: рядок 56 px на всю ширину — дотик змінює позначку (присутній → «н» → «в»), довгий дотик чи «⋯»
 * відкриває всі позначки. Присутній — без значка, щоб пропуски було видно одразу. Кілька груп — кожна під
 * своїм заголовком.
 */
export function RollCallList({ rows, marks, onTap, onPick }: RollCallListProps) {
  const groups = new Map<string, RollCallRow[]>();
  for (const row of rows) {
    const list = groups.get(row.student.group.code) ?? [];
    list.push(row);
    groups.set(row.student.group.code, list);
  }
  const several = groups.size > 1;
  return (
    <div className="flex flex-col gap-6">
      {[...groups.entries()].map(([code, list]) => (
        <section key={code} aria-labelledby={several ? `rc-group-${code}` : undefined}>
          {several ? (
            <h2 id={`rc-group-${code}`} className="figures mb-1 text-heading font-semibold text-primary">
              {code}
            </h2>
          ) : null}
          <ul aria-label={`Студенти ${code}`} className="flex flex-col">
            {list.map((row) => (
              <Row key={rowKey(row)} row={row} marks={marks} onTap={onTap} onPick={onPick} />
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
