import { useVirtualizer } from '@tanstack/react-virtual';
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import type {
  GradebookColumnDto,
  GradebookDto,
  GradebookEntryDto,
  GradebookLabelDto,
  GradebookLessonLogDto,
  GradebookMarkDto,
  GradebookStudentDto,
  Uuid,
} from '@/api/types';
import { entriesByKey, entryKey } from '@/api/gradebook';
import { HoverDetails } from '@/components/ui';
import { STATUS_LABEL } from '@/components/contingent/labels';
import { cn } from '@/lib/cn';
import { isoWeekday, type KyivClock } from '@/lib/date';
import { weekdayShort } from '@/lib/labels';
import { ColumnDetails } from './ColumnDetails';
import { CommentCorner } from './GradebookLegend';
import {
  cellAriaLabel,
  cellScope,
  cellText,
  columnLabel,
  columnTitle,
  initialColumn,
  isFutureColumn,
  nextPosition,
  originText,
  SCOPE_TEXT,
  shortDate,
  studentLabelIds,
  tokenText,
  type GridPosition,
} from './grid-model';

/** Ширина стовпця й рядка в пікселях: віртуалізатор рахує точно, без вимірювання DOM. */
export const COLUMN_WIDTH = 56;
export const NAME_WIDTH = 240;
const ROW_HEIGHT = 40;
const DATE_ROW_HEIGHT = 28;
const PAIR_ROW_HEIGHT = 44;
const HEADER_HEIGHT = DATE_ROW_HEIGHT + PAIR_ROW_HEIGHT;
/** Понад стільки стовпців у DOM лише видимі (§7): семестр пар — це 80 і більше. */
export const VIRTUALIZE_AFTER = 60;
/** PageUp/PageDown, коли висоту ще не виміряно. */
const DEFAULT_PAGE_ROWS = 10;

const posAttr = (position: GridPosition) => `${position.row}:${position.col}`;
const NO_LABELS: readonly Uuid[] = [];

/** Прокрутка, за якої стовпець `col` видно біля правого краю (з одним стовпцем запасу). */
const startOffset = (clientWidth: number, col: number) => (clientWidth > 0 ? Math.max(0, NAME_WIDTH + (col + 2) * COLUMN_WIDTH - clientWidth) : 0);

interface Dictionaries {
  marks: ReadonlyMap<Uuid, GradebookMarkDto>;
  labels: ReadonlyMap<Uuid, GradebookLabelDto>;
}

/** Стовпець, як його малює сітка: де стоїть, чи починає день, чи пара попереду. */
interface PlacedColumn {
  index: number;
  left: number;
  column: GradebookColumnDto;
  dayStart: boolean;
  future: boolean;
}

export interface GradebookGridProps {
  gradebook: GradebookDto;
  /** Стовпці й студенти вже відфільтровані за підгрупою (grid-model). */
  columns: readonly GradebookColumnDto[];
  students: readonly GradebookStudentDto[];
  clock: Pick<KyivClock, 'date' | 'minutes'>;
  /** Підпис сітки для читача екрана: «Журнал СТП, 4КІ1». */
  label: string;
}

/**
 * Сітка журналу лише для читання (PHASE-1-JOURNAL §7, крок W3): ARIA grid з липкими стовпцем студентів і
 * двома рядками шапки (дата, пара), одна клітинка у фокусі (стрілки, Home/End, Ctrl+Home/End, PageUp/PageDown).
 * Рядок 0 — шапка пар: Enter відкриває картку пари. Понад 60 стовпців у DOM лише видимі (`@tanstack/react-virtual`),
 * клітинка у фокусі — завжди. Під сіткою — рядок про вибрану клітинку: хто, що, коментар, хто змінив.
 */
export function GradebookGrid({ gradebook, columns, students, clock, label }: GradebookGridProps) {
  // useVirtualizer повертає функції, які компілятор React не може безпечно мемоізувати: компонент без нього
  'use no memo';
  const scrollRef = useRef<HTMLDivElement>(null);
  const focusPending = useRef(false);
  const scrolledToStart = useRef(false);
  const virtualize = columns.length > VIRTUALIZE_AFTER;
  // годинник тикає щокілька секунд: сітка перемальовується, лише коли змінилась хвилина
  const today = clock.date;
  const minutes = clock.minutes;

  const dictionaries = useMemo<Dictionaries>(
    () => ({ marks: new Map(gradebook.marks.map((m) => [m.id, m])), labels: new Map(gradebook.labels.map((l) => [l.id, l])) }),
    [gradebook.marks, gradebook.labels],
  );
  const entries = useMemo(() => entriesByKey(gradebook.entries), [gradebook.entries]);
  const logs = useMemo(() => new Map(gradebook.log.map((log) => [log.columnId, log])), [gradebook.log]);
  const placed = useMemo<PlacedColumn[]>(
    () =>
      columns.map((column, index) => ({
        index,
        left: NAME_WIDTH + index * COLUMN_WIDTH,
        column,
        dayStart: index > 0 && columns[index - 1]?.date !== column.date,
        future: isFutureColumn(column, { date: today, minutes }),
      })),
    [columns, today, minutes],
  );
  const labelsByStudent = useMemo(() => {
    const map = new Map<Uuid, Uuid[]>();
    for (const row of students) {
      const ids = studentLabelIds(gradebook, row.student.id, today);
      if (ids.length > 0) map.set(row.student.id, ids);
    }
    return map;
  }, [gradebook, students, today]);

  const [active, setActive] = useState<GridPosition>(() => ({ row: students.length > 0 ? 1 : 0, col: initialColumn(columns, clock) }));
  // фільтр підгрупи зменшив сітку: фокус лишається в її межах
  const current: GridPosition = {
    row: Math.min(active.row, students.length),
    col: Math.min(active.col, Math.max(0, columns.length - 1)),
  };

  // спершу видно останню пару, що вже почалася: туди викладач і дивиться
  const [startCol] = useState(() => initialColumn(columns, clock));

  // компонент уже поза компілятором ('use no memo' вище), тож попередження про бібліотеку тут нічого не змінює
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    // без віртуалізації віртуалізатор вимкнено: інакше він при підключенні прокручує сітку до 0
    enabled: virtualize,
    count: virtualize ? columns.length : 0,
    horizontal: true,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => COLUMN_WIDTH,
    paddingStart: NAME_WIDTH,
    overscan: 6,
  });
  const virtualItems = virtualizer.getVirtualItems();
  // клітинка у фокусі в DOM завжди, навіть якщо прокрутили далеко: інакше Tab не знайде, куди повернутись.
  // Додається лише тоді, коли її немає у видимому діапазоні, щоб рух фокусу не перемальовував усі рядки
  const pinned = virtualize && !virtualItems.some((item) => item.index === current.col) ? current.col : -1;
  const visible = useMemo(() => {
    if (!virtualize) return placed;
    const indexes = virtualItems.map((item) => item.index);
    if (pinned >= 0) indexes.push(pinned);
    return indexes
      .sort((a, b) => a - b)
      .flatMap((index) => {
        const item = placed[index];
        return item ? [item] : [];
      });
  }, [virtualize, virtualItems, placed, pinned]);

  // прокрутка до стартового стовпця лише при відкритті: у наступному кадрі, коли віртуалізатор уже підключився
  // (при підключенні він ставить свою позицію) і сітка має ширину (сторінку можуть показати не в першому кадрі)
  useEffect(() => {
    let frame = 0;
    let attempts = 0;
    const apply = () => {
      const element = scrollRef.current;
      if (scrolledToStart.current || !element) return;
      if (element.clientWidth === 0) {
        attempts += 1;
        if (attempts < 60) frame = requestAnimationFrame(apply);
        return;
      }
      scrolledToStart.current = true;
      const offset = startOffset(element.clientWidth, startCol);
      // віртуалізатор тримає власну позицію прокрутки: з ним — через нього
      if (virtualize) virtualizer.scrollToOffset(offset);
      else element.scrollLeft = offset;
    };
    frame = requestAnimationFrame(apply);
    return () => cancelAnimationFrame(frame);
  }, [startCol, virtualize, virtualizer]);

  useLayoutEffect(() => {
    if (!focusPending.current) return;
    focusPending.current = false;
    scrollRef.current?.querySelector<HTMLElement>(`[data-pos="${posAttr(current)}"]`)?.focus();
  });

  const pageRows = () => {
    const height = scrollRef.current?.clientHeight ?? 0;
    return height > HEADER_HEIGHT ? Math.max(1, Math.floor((height - HEADER_HEIGHT) / ROW_HEIGHT) - 1) : DEFAULT_PAGE_ROWS;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    // клавіші з картки пари (вона в порталі, але подія спливає крізь React) сітку не рухають
    if (!target.dataset.pos || event.altKey || event.metaKey) return;
    const next = nextPosition(current, event.key, { rows: students.length, cols: columns.length, page: pageRows() }, event.ctrlKey);
    if (!next) return;
    event.preventDefault();
    focusPending.current = true;
    setActive(next);
  };

  const onCellFocus = useCallback((position: GridPosition) => {
    setActive((previous) => (previous.row === position.row && previous.col === position.col ? previous : position));
  }, []);

  const activeColumn = columns[current.col];
  const activeRow = current.row > 0 ? students[current.row - 1] : undefined;
  const totalWidth = NAME_WIDTH + columns.length * COLUMN_WIDTH;

  return (
    <div className="flex flex-col gap-2">
      <div
        ref={scrollRef}
        role="grid"
        aria-label={label}
        aria-readonly="true"
        aria-rowcount={students.length + 2}
        aria-colcount={columns.length + 1}
        onKeyDown={onKeyDown}
        className="relative max-h-[calc(100dvh-17rem)] min-h-64 overflow-auto overscroll-x-contain rounded-panel border border-default bg-surface"
        style={{ scrollPaddingTop: HEADER_HEIGHT, scrollPaddingLeft: NAME_WIDTH }}
      >
        <div className="relative" style={{ width: totalWidth }}>
          <div role="rowgroup" className="sticky top-0 z-20 bg-surface">
            <div role="row" aria-rowindex={1} className="relative flex" style={{ height: DATE_ROW_HEIGHT }}>
              <div role="columnheader" aria-colindex={1} className="sticky left-0 z-10 shrink-0 bg-surface" style={{ width: NAME_WIDTH }}>
                <span className="sr-only">Дата</span>
              </div>
              {visible.map((item, position) => (
                <DateHeader key={item.column.id} item={item} labelled={position === 0 || item.dayStart} />
              ))}
            </div>
            <div role="row" aria-rowindex={2} className="relative flex border-b border-default" style={{ height: PAIR_ROW_HEIGHT }}>
              <div
                role="columnheader"
                aria-colindex={1}
                className="sticky left-0 z-10 flex shrink-0 items-end border-e border-separator bg-surface px-3 pb-2 text-caption font-[650] text-secondary"
                style={{ width: NAME_WIDTH }}
              >
                Студент
              </div>
              {visible.map((item) => (
                <PairHeader
                  key={item.column.id}
                  item={item}
                  log={logs.get(item.column.id)}
                  labels={dictionaries.labels}
                  active={current.row === 0 && current.col === item.index}
                  highlighted={current.col === item.index}
                  onFocus={onCellFocus}
                />
              ))}
            </div>
          </div>
          <div role="rowgroup">
            {students.map((row, index) => (
              <StudentRow
                key={row.student.id}
                row={row}
                rowNumber={index + 1}
                visible={visible}
                entries={entries}
                dictionaries={dictionaries}
                studentLabels={labelsByStudent.get(row.student.id) ?? NO_LABELS}
                activeCol={current.row === index + 1 ? current.col : -1}
                onFocus={onCellFocus}
              />
            ))}
          </div>
        </div>
      </div>
      <ActiveCellLine row={activeRow} column={activeColumn} entries={entries} dictionaries={dictionaries} />
    </div>
  );
}

const DateHeader = memo(function DateHeader({ item, labelled }: { item: PlacedColumn; labelled: boolean }) {
  const { column } = item;
  return (
    <div
      role="columnheader"
      aria-colindex={item.index + 2}
      className={cn(
        'absolute top-0 bottom-0 flex items-end justify-center pb-0.5 text-meta figures whitespace-nowrap',
        item.dayStart && 'border-s border-separator',
        item.future ? 'text-muted' : 'text-secondary',
      )}
      style={{ left: item.left, width: COLUMN_WIDTH }}
    >
      {labelled ? (
        <span title={`${weekdayShort(isoWeekday(column.date))}, ${shortDate(column.date)}`}>{shortDate(column.date)}</span>
      ) : (
        <span className="sr-only">{shortDate(column.date)}</span>
      )}
    </div>
  );
});

interface PairHeaderProps {
  item: PlacedColumn;
  log: GradebookLessonLogDto | undefined;
  labels: ReadonlyMap<Uuid, GradebookLabelDto>;
  active: boolean;
  highlighted: boolean;
  onFocus: (position: GridPosition) => void;
}

/** Шапка стовпця: номер пари (чи назва власного стовпця); картка з деталями — наведенням або Enter. */
const PairHeader = memo(function PairHeader({ item, log, labels, active, highlighted, onFocus }: PairHeaderProps) {
  const { column, future } = item;
  const orphaned = column.state === 'ORPHANED';
  const changed = column.lesson?.origin === 'CHANGE' && !orphaned;
  const label = column.labelId ? labels.get(column.labelId) : undefined;
  const position = { row: 0, col: item.index };
  const states = [orphaned ? 'пари вже немає' : null, future ? 'пара ще попереду' : null, changed ? originText(column)?.toLowerCase() : null]
    .filter(Boolean)
    .join(', ');

  return (
    <div
      role="columnheader"
      aria-colindex={item.index + 2}
      className={cn('absolute top-0 bottom-0 p-0.5', item.dayStart && 'border-s border-separator')}
      style={{ left: item.left, width: COLUMN_WIDTH }}
    >
      <HoverDetails label={columnTitle(column)} content={<ColumnDetails column={column} future={future} log={log} labels={labels} />}>
        <button
          type="button"
          data-pos={posAttr(position)}
          tabIndex={active ? 0 : -1}
          aria-label={`${columnLabel(column)}${states ? `: ${states}` : ''}`}
          onFocus={() => onFocus(position)}
          className={cn(
            'relative flex size-full flex-col items-center justify-center rounded-[6px] leading-none outline-none',
            'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
            orphaned && 'hatch text-secondary',
            changed && 'bg-change-subtle text-change',
            !orphaned && !changed && (highlighted ? 'bg-hover' : 'hover-fine:bg-hover'),
            future ? 'text-muted' : !changed && !orphaned && 'text-primary',
          )}
        >
          {label ? (
            <span aria-hidden="true" className={cn('absolute inset-x-2 top-0.5 h-0.5 rounded-full bg-current', tokenText(label.colorToken))} />
          ) : null}
          {column.kind === 'LESSON' ? (
            <>
              <span className="text-ui font-[650] figures">{column.pair}</span>
              {column.subgroupNumber > 0 ? <span className="mt-0.5 text-meta">пг{column.subgroupNumber}</span> : null}
            </>
          ) : (
            <span className="max-w-full truncate px-0.5 text-meta font-[700]">{column.shortTitle ?? column.title}</span>
          )}
        </button>
      </HoverDetails>
    </div>
  );
});

interface StudentRowProps {
  row: GradebookStudentDto;
  rowNumber: number;
  visible: readonly PlacedColumn[];
  entries: ReadonlyMap<string, GradebookEntryDto>;
  dictionaries: Dictionaries;
  studentLabels: readonly Uuid[];
  /** Стовпець клітинки у фокусі, якщо вона в цьому рядку; інакше -1 (рядок не перемальовується). */
  activeCol: number;
  onFocus: (position: GridPosition) => void;
}

const StudentRow = memo(function StudentRow({ row, rowNumber, visible, entries, dictionaries, studentLabels, activeCol, onFocus }: StudentRowProps) {
  const { student } = row;
  return (
    <div role="row" aria-rowindex={rowNumber + 2} className="relative flex" style={{ height: ROW_HEIGHT }}>
      <div
        role="rowheader"
        aria-colindex={1}
        className={cn(
          'sticky left-0 z-10 flex shrink-0 items-center gap-2 border-e border-b border-separator px-3',
          activeCol >= 0 ? 'bg-hover' : 'bg-surface',
        )}
        style={{ width: NAME_WIDTH }}
      >
        <span className="w-5 shrink-0 text-end text-caption text-muted figures">{row.position}</span>
        <span className="min-w-0 truncate text-ui text-primary" title={student.fullName}>
          {student.shortName}
        </span>
        {studentLabels.map((labelId) => {
          const label = dictionaries.labels.get(labelId);
          return label ? (
            <span key={labelId} title={`${label.name} — ${label.meaning}`} className={cn('size-2 shrink-0 rounded-full bg-current', tokenText(label.colorToken))}>
              <span className="sr-only">{label.name}</span>
            </span>
          ) : null;
        })}
        {row.status !== 'STUDYING' ? <span className="ms-auto shrink-0 text-meta text-muted">{STATUS_LABEL[row.status].toLowerCase()}</span> : null}
      </div>
      {visible.map((item) => (
        <GridCell
          key={item.column.id}
          item={item}
          row={row}
          rowNumber={rowNumber}
          entry={entries.get(entryKey(item.column.id, student.id))}
          dictionaries={dictionaries}
          active={activeCol === item.index}
          onFocus={onFocus}
        />
      ))}
    </div>
  );
});

interface GridCellProps {
  item: PlacedColumn;
  row: GradebookStudentDto;
  rowNumber: number;
  entry: GradebookEntryDto | undefined;
  dictionaries: Dictionaries;
  active: boolean;
  onFocus: (position: GridPosition) => void;
}

function GridCell({ item, row, rowNumber, entry, dictionaries, active, onFocus }: GridCellProps) {
  const { column, future } = item;
  const scope = cellScope(row, column);
  const position = { row: rowNumber, col: item.index };
  const mark = entry?.markId ? dictionaries.marks.get(entry.markId) : undefined;
  const label = entry?.labelId ? dictionaries.labels.get(entry.labelId) : undefined;
  const outside = scope !== 'ok';
  return (
    <div
      role="gridcell"
      aria-colindex={item.index + 2}
      data-pos={posAttr(position)}
      data-scope={scope}
      tabIndex={active ? 0 : -1}
      aria-label={cellAriaLabel({ student: row.student, column, entry, scope, future, marks: dictionaries.marks, labels: dictionaries.labels })}
      onFocus={() => onFocus(position)}
      className={cn(
        'absolute top-0 bottom-0 flex items-center justify-center gap-1 border-b border-separator text-ui outline-none',
        'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
        item.dayStart && 'border-s',
        outside ? 'bg-sunken' : column.state === 'ORPHANED' ? 'hatch' : active ? 'bg-hover' : 'hover-fine:bg-hover',
      )}
      style={{ left: item.left, width: COLUMN_WIDTH }}
    >
      {!outside && entry ? (
        <>
          {entry.grade !== null ? <span className="font-[600] text-primary figures">{entry.grade}</span> : null}
          {mark ? <span className={cn('font-[700]', tokenText(mark.colorToken))}>{mark.code}</span> : null}
          {label ? <span aria-hidden="true" className={cn('absolute inset-x-3 bottom-1 h-0.5 rounded-full bg-current', tokenText(label.colorToken))} /> : null}
          {entry.comment ? <CommentCorner /> : null}
        </>
      ) : null}
    </div>
  );
}

interface ActiveCellLineProps {
  row: GradebookStudentDto | undefined;
  column: GradebookColumnDto | undefined;
  entries: ReadonlyMap<string, GradebookEntryDto>;
  dictionaries: Dictionaries;
}

/** Рядок під сіткою: вибрана клітинка словами — що стоїть, мітка, коментар, хто змінив. */
function ActiveCellLine({ row, column, entries, dictionaries }: ActiveCellLineProps) {
  if (!column) return null;
  if (!row) {
    return <p className="min-h-5 text-caption text-secondary">{columnTitle(column)}</p>;
  }
  const scope = cellScope(row, column);
  const entry = entries.get(entryKey(column.id, row.student.id));
  const parts: string[] = [];
  if (scope !== 'ok') parts.push(SCOPE_TEXT[scope]);
  else if (!entry) parts.push('порожньо');
  else {
    const text = cellText(entry, dictionaries.marks);
    const mark = entry.markId ? dictionaries.marks.get(entry.markId) : undefined;
    parts.push(mark ? `${text} (${mark.meaning.toLowerCase()})` : text);
    const label = entry.labelId ? dictionaries.labels.get(entry.labelId) : undefined;
    if (label) parts.push(`${label.name}: ${label.meaning.toLowerCase()}`);
    if (entry.comment) parts.push(`коментар: ${entry.comment}`);
    if (entry.updatedBy) parts.push(`змінив ${entry.updatedBy}`);
  }
  return (
    <p className="min-h-5 text-caption text-secondary">
      <span className="font-[650] text-primary">{row.student.shortName}</span> · {columnLabel(column)} — {parts.join(' · ')}
    </p>
  );
}
