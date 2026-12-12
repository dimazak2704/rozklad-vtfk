import { Calculator, ChevronLeft, ChevronRight } from 'lucide-react';
import { useEffect, useMemo, useRef } from 'react';
import type { GradebookColumnDto, GradebookDto, GradebookStudentDto, Uuid } from '@/api/types';
import { entryKey } from '@/api/gradebook';
import { Button, IconButton, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { KyivClock } from '@/lib/date';
import { ColumnDetails } from '../ColumnDetails';
import { controlCell, controlCellText, controlPeriodLabel, derivedByKey, periodText } from '../control-period';
import { cellScope, columnLabel, isFutureColumn, SCOPE_TEXT, studentLabelIds, tokenText, topicEditable } from '../grid-model';
import { ColumnChips } from './ColumnChips';
import { columnChip, OTHER_SUBGROUP_TEXT } from './phone-model';
import { cellSpoken, useSwipe } from './phone-hooks';
import { CellValueText, type CellShown } from './phone-shared';

export interface PhoneColumnViewProps {
  gradebook: GradebookDto;
  columns: readonly GradebookColumnDto[];
  students: readonly GradebookStudentDto[];
  clock: Pick<KyivClock, 'date' | 'minutes'>;
  index: number;
  onIndexChange: (index: number) => void;
  onEditTopic?: ((column: GradebookColumnDto) => void) | undefined;
  onControlPeriod?: ((column: GradebookColumnDto, studentId: Uuid | null) => void) | undefined;
  /** Що стоїть у клітинці й чи вона пишеться. */
  shown: (row: GradebookStudentDto, column: GradebookColumnDto) => CellShown;
  /** Чому в клітинку не пише цей телефон (null — можна, рядок відкриває шторку); undefined — журнал лише для перегляду. */
  blocker: ((row: GradebookStudentDto, column: GradebookColumnDto) => string | null) | undefined;
  onOpenCell: (row: GradebookStudentDto, column: GradebookColumnDto) => void;
  /** Клітинки, щойно записані: рядок один раз тонується. */
  landed: ReadonlySet<string>;
  /** `?student=`: рядок підсвічено й прокручено до нього. */
  highlightStudentId: Uuid | null;
}

const ROW_BUTTON = cn(
  'flex min-h-12 w-full items-center gap-3 border-b border-separator py-2 text-start outline-none transition-colors duration-150',
  'hover-fine:bg-hover active:bg-active focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
);

/**
 * Один стовпець за раз списком студентів (DESIGN §11.7, §13): угорі смуга стовпців (сьогоднішня пара посередині,
 * гортається пальцем) і стрілки зі списком усіх стовпців, нижче картка пари й студенти. Дотик до студента
 * відкриває шторку оцінки; свайп по списку вбік — сусідній стовпець.
 */
export function PhoneColumnView(props: PhoneColumnViewProps) {
  const { gradebook, columns, students, clock, index, onIndexChange, onEditTopic, onControlPeriod, shown, blocker, onOpenCell, landed, highlightStudentId } = props;
  const labels = useMemo(() => new Map(gradebook.labels.map((l) => [l.id, l])), [gradebook.labels]);
  const logs = useMemo(() => new Map(gradebook.log.map((log) => [log.columnId, log])), [gradebook.log]);
  const derived = useMemo(() => derivedByKey(gradebook.derived), [gradebook.derived]);
  const refs = useMemo(() => new Map((gradebook.controlPeriods ?? []).map((ref) => [ref.columnId, ref])), [gradebook.controlPeriods]);
  const chips = useMemo(() => columns.map((c) => columnChip(c, refs.get(c.id), clock)), [columns, refs, clock]);
  const list = useRef<HTMLUListElement>(null);
  const swipe = useSwipe((direction) => {
    const next = index + direction;
    if (next >= 0 && next < columns.length) onIndexChange(next);
  });

  // `?student=` (посилання з картки куратора чи з «Усі оцінки студента»): рядок видно одразу
  useEffect(() => {
    if (!highlightStudentId) return;
    const row = list.current?.querySelector<HTMLElement>(`[data-student="${highlightStudentId}"]`);
    if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center' });
  }, [highlightStudentId]);

  const column = columns[index];
  if (!column) return null;
  const future = isFutureColumn(column, clock);
  const kp = column.kind === 'CONTROL_PERIOD';
  const ref = refs.get(column.id);
  const title = kp ? controlPeriodLabel(column, ref) : columnLabel(column);
  const options = columns.map((c, i) => ({
    value: String(i),
    label:
      c.kind === 'CONTROL_PERIOD'
        ? `${controlPeriodLabel(c, refs.get(c.id))} · до ${c.date.slice(8, 10)}.${c.date.slice(5, 7)}`
        : `${columnLabel(c)}${c.state === 'ORPHANED' ? ' · пари немає' : isFutureColumn(c, clock) ? ' · попереду' : ''}`,
  }));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <IconButton
          label="Попередній стовпець"
          icon={<ChevronLeft aria-hidden="true" className="size-5" />}
          variant="secondary"
          disabled={index === 0}
          onClick={() => onIndexChange(index - 1)}
        />
        <Select aria-label="Стовпець журналу" value={String(index)} onValueChange={(value) => onIndexChange(Number(value))} options={options} className="min-w-0 flex-1" />
        <IconButton
          label="Наступний стовпець"
          icon={<ChevronRight aria-hidden="true" className="size-5" />}
          variant="secondary"
          disabled={index === columns.length - 1}
          onClick={() => onIndexChange(index + 1)}
        />
      </div>

      <ColumnChips chips={chips} index={index} onIndexChange={onIndexChange} />
      <p aria-live="polite" className="sr-only">
        {chips[index]?.label}
      </p>

      {kp ? (
        <div className="flex flex-col gap-1.5 rounded-popover bg-sunken px-3 py-2.5 text-caption">
          <p className="text-ui font-[650] text-primary">
            {controlPeriodLabel(column, ref)}
            {ref ? `: ${ref.periodTitle}` : ''}
          </p>
          <p className="text-secondary">
            {ref ? `${periodText(ref.startsOn, ref.endsOn)}, ` : ''}середнє оцінок періоду. Торкніться студента, щоб побачити, як вийшло.
          </p>
          {onControlPeriod ? (
            <div className="mt-1">
              <Button size="sm" variant="secondary" onClick={() => onControlPeriod(column, null)}>
                <Calculator aria-hidden="true" className="size-4" />
                Як рахується
              </Button>
            </div>
          ) : null}
        </div>
      ) : (
        <ColumnDetails
          column={column}
          future={future}
          log={logs.get(column.id)}
          labels={labels}
          onEditTopic={onEditTopic && topicEditable(column) ? () => onEditTopic(column) : undefined}
          className={cn('rounded-popover px-3 py-2.5', column.state === 'ORPHANED' ? 'hatch border border-separator' : 'bg-sunken')}
        />
      )}

      <ul ref={list} aria-label={`Студенти: ${title}`} data-column={column.id} className="mt-1 flex flex-col" {...swipe}>
        {students.map((row) => {
          const scope = cellScope(row, column);
          const key = entryKey(column.id, row.student.id);
          const highlighted = row.student.id === highlightStudentId;
          if (kp) {
            const value = controlCell(shown(row, column).entry, derived.get(key));
            const text = controlCellText(value);
            return (
              <li key={row.student.id} data-scope={scope} data-student={row.student.id}>
                <button
                  type="button"
                  disabled={!onControlPeriod || scope !== 'ok'}
                  onClick={() => onControlPeriod?.(column, row.student.id)}
                  aria-label={`${row.student.shortName}: ${value.overridden ? `своє значення ${text}` : value.tooFew ? 'н/а, замало оцінок' : text || 'оцінок немає'}. Як вийшло`}
                  className={cn(ROW_BUTTON, highlighted && 'bg-selected')}
                >
                  <span className="w-5 shrink-0 text-end text-caption text-muted figures">{row.position}</span>
                  <span className="min-w-0 flex-1 truncate text-ui text-primary">{row.student.shortName}</span>
                  {value.overridden ? <span className="shrink-0 text-caption text-change">своє</span> : null}
                  <span className={cn('w-10 shrink-0 text-end text-cell figures', value.tooFew ? 'text-muted' : 'text-primary')}>
                    {scope !== 'ok' ? '' : text || '—'}
                  </span>
                </button>
              </li>
            );
          }
          const cell = shown(row, column);
          const studentLabels = studentLabelIds(gradebook, row.student.id, clock.date)
            .map((id: Uuid) => labels.get(id))
            .filter((l) => l !== undefined);
          const reason = blocker?.(row, column);
          const tappable = reason === null;
          const body = (
            <>
              <span className="w-5 shrink-0 text-end text-caption text-muted figures">{row.position}</span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="flex items-center gap-1.5 text-ui text-primary">
                  <span className="truncate">{row.student.shortName}</span>
                  {studentLabels.map((l) => (
                    <span key={l.id} className={cn('size-2 shrink-0 rounded-full bg-current', tokenText(l.colorToken))}>
                      <span className="sr-only">{l.name}</span>
                    </span>
                  ))}
                </span>
                {scope === 'ok' && (cell.entry?.comment || cell.label) ? (
                  <span className="text-caption text-secondary [overflow-wrap:anywhere]">
                    {cell.label ? (
                      <span className="inline-flex items-center gap-1">
                        <span aria-hidden="true" className={cn('size-2 rounded-full bg-current', tokenText(cell.label.colorToken))} />
                        {cell.label.name}
                      </span>
                    ) : null}
                    {cell.label && cell.entry?.comment ? ' · ' : null}
                    {cell.entry?.comment}
                  </span>
                ) : null}
              </span>
              {scope !== 'ok' ? (
                <span className="shrink-0 text-caption text-muted">{SCOPE_TEXT[scope]}</span>
              ) : reason === OTHER_SUBGROUP_TEXT && !cell.entry ? (
                // D-F2: студент поза моєю підгрупою — кажемо словами, чому рядок не відкривається
                <span className="shrink-0 text-caption text-muted">інша підгрупа</span>
              ) : (
                <CellValueText {...cell} />
              )}
            </>
          );
          return (
            <li
              key={row.student.id}
              data-scope={scope}
              data-student={row.student.id}
              className={cn('relative isolate', landed.has(key) && 'anim-arrive')}
            >
              {tappable ? (
                <button
                  type="button"
                  aria-label={`${row.position} ${row.student.shortName}: ${cellSpoken(cell)}. Змінити`}
                  onClick={() => onOpenCell(row, column)}
                  className={cn(ROW_BUTTON, highlighted && 'bg-selected')}
                >
                  {body}
                </button>
              ) : (
                <div className={cn('flex min-h-12 items-center gap-3 border-b border-separator py-2', highlighted && 'bg-selected')}>{body}</div>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
