import { Calculator, ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo } from 'react';
import type { GradebookColumnDto, GradebookDto, GradebookStudentDto, Uuid } from '@/api/types';
import { entriesByKey, entryKey } from '@/api/gradebook';
import { Button, IconButton, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { KyivClock } from '@/lib/date';
import { ColumnDetails } from './ColumnDetails';
import { controlCell, controlCellText, controlPeriodLabel, derivedByKey, periodText } from './control-period';
import { cellScope, columnLabel, isFutureColumn, SCOPE_TEXT, studentLabelIds, tokenText, topicEditable } from './grid-model';

export interface GradebookColumnListProps {
  gradebook: GradebookDto;
  columns: readonly GradebookColumnDto[];
  students: readonly GradebookStudentDto[];
  clock: Pick<KyivClock, 'date' | 'minutes'>;
  /** Індекс вибраного стовпця в `columns`. */
  index: number;
  onIndexChange: (index: number) => void;
  /** Тема пари з телефона (D-F3): є — під деталями пари кнопка «Вказати тему»; немає — тему лише видно. */
  onEditTopic?: ((column: GradebookColumnDto) => void) | undefined;
  /** Розрахунок КП: зі стовпця — studentId null, з рядка студента — його розклад (шторка знизу). */
  onControlPeriod?: ((column: GradebookColumnDto, studentId: Uuid | null) => void) | undefined;
}

/**
 * Журнал на телефоні (< 768 px): один стовпець за раз списком студентів, без горизонтальної прокрутки
 * стиснутої таблиці (DESIGN §11.7, §13). Стовпець — зі списку або стрілками «попередня / наступна».
 */
export function GradebookColumnList({ gradebook, columns, students, clock, index, onIndexChange, onEditTopic, onControlPeriod }: GradebookColumnListProps) {
  const entries = useMemo(() => entriesByKey(gradebook.entries), [gradebook.entries]);
  const marks = useMemo(() => new Map(gradebook.marks.map((m) => [m.id, m])), [gradebook.marks]);
  const labels = useMemo(() => new Map(gradebook.labels.map((l) => [l.id, l])), [gradebook.labels]);
  const logs = useMemo(() => new Map(gradebook.log.map((log) => [log.columnId, log])), [gradebook.log]);
  const derived = useMemo(() => derivedByKey(gradebook.derived), [gradebook.derived]);
  const refs = useMemo(() => new Map((gradebook.controlPeriods ?? []).map((ref) => [ref.columnId, ref])), [gradebook.controlPeriods]);
  const column = columns[index];
  if (!column) return null;
  const future = isFutureColumn(column, clock);
  const kp = column.kind === 'CONTROL_PERIOD';
  const ref = refs.get(column.id);
  const options = columns.map((c, i) => ({
    value: String(i),
    label:
      c.kind === 'CONTROL_PERIOD'
        ? `${controlPeriodLabel(c, refs.get(c.id))} · до ${c.date.slice(8, 10)}.${c.date.slice(5, 7)}`
        : `${columnLabel(c)}${c.state === 'ORPHANED' ? ' · пари немає' : isFutureColumn(c, clock) ? ' · попереду' : ''}`,
  }));

  return (
    <div className="flex flex-col gap-4">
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

      <ul aria-label={`Студенти: ${kp ? controlPeriodLabel(column, ref) : columnLabel(column)}`} className="flex flex-col">
        {students.map((row) => {
          const scope = cellScope(row, column);
          const entry = entries.get(entryKey(column.id, row.student.id));
          const mark = entry?.markId ? marks.get(entry.markId) : undefined;
          const label = entry?.labelId ? labels.get(entry.labelId) : undefined;
          if (kp) {
            const value = controlCell(entry, derived.get(entryKey(column.id, row.student.id)));
            const text = controlCellText(value);
            return (
              <li key={row.student.id} data-scope={scope}>
                <button
                  type="button"
                  disabled={!onControlPeriod || scope !== 'ok'}
                  onClick={() => onControlPeriod?.(column, row.student.id)}
                  aria-label={`${row.student.shortName}: ${value.overridden ? `своє значення ${text}` : value.tooFew ? 'н/а, замало оцінок' : text || 'оцінок немає'}. Як вийшло`}
                  className="flex min-h-12 w-full items-center gap-3 border-b border-separator py-2 text-start outline-none focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus"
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
          const studentLabels = studentLabelIds(gradebook, row.student.id, clock.date)
            .map((id: Uuid) => labels.get(id))
            .filter((l) => l !== undefined);
          return (
            <li key={row.student.id} className="flex min-h-12 items-center gap-3 border-b border-separator py-2" data-scope={scope}>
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
                {scope === 'ok' && (entry?.comment || label) ? (
                  <span className="text-caption text-secondary">
                    {label ? (
                      <span className="inline-flex items-center gap-1">
                        <span aria-hidden="true" className={cn('size-2 rounded-full bg-current', tokenText(label.colorToken))} />
                        {label.name}
                      </span>
                    ) : null}
                    {label && entry?.comment ? ' · ' : null}
                    {entry?.comment}
                  </span>
                ) : null}
              </span>
              {scope !== 'ok' ? (
                <span className="shrink-0 text-caption text-muted">{SCOPE_TEXT[scope]}</span>
              ) : entry ? (
                <span className="flex shrink-0 items-baseline gap-1.5 text-cell">
                  {entry.grade !== null ? <span className="text-primary figures">{entry.grade}</span> : null}
                  {mark ? <span className={tokenText(mark.colorToken)}>{mark.code}</span> : null}
                </span>
              ) : (
                <span className="shrink-0 text-ui text-muted">—</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
