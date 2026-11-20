import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo } from 'react';
import type { GradebookColumnDto, GradebookDto, GradebookStudentDto, Uuid } from '@/api/types';
import { entriesByKey, entryKey } from '@/api/gradebook';
import { IconButton, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import type { KyivClock } from '@/lib/date';
import { ColumnDetails } from './ColumnDetails';
import { cellScope, columnLabel, isFutureColumn, SCOPE_TEXT, studentLabelIds, tokenText } from './grid-model';

export interface GradebookColumnListProps {
  gradebook: GradebookDto;
  columns: readonly GradebookColumnDto[];
  students: readonly GradebookStudentDto[];
  clock: Pick<KyivClock, 'date' | 'minutes'>;
  /** Індекс вибраного стовпця в `columns`. */
  index: number;
  onIndexChange: (index: number) => void;
}

/**
 * Журнал на телефоні (< 768 px): один стовпець за раз списком студентів, без горизонтальної прокрутки
 * стиснутої таблиці (DESIGN §11.7, §13). Стовпець — зі списку або стрілками «попередня / наступна».
 */
export function GradebookColumnList({ gradebook, columns, students, clock, index, onIndexChange }: GradebookColumnListProps) {
  const entries = useMemo(() => entriesByKey(gradebook.entries), [gradebook.entries]);
  const marks = useMemo(() => new Map(gradebook.marks.map((m) => [m.id, m])), [gradebook.marks]);
  const labels = useMemo(() => new Map(gradebook.labels.map((l) => [l.id, l])), [gradebook.labels]);
  const logs = useMemo(() => new Map(gradebook.log.map((log) => [log.columnId, log])), [gradebook.log]);
  const column = columns[index];
  if (!column) return null;
  const future = isFutureColumn(column, clock);
  const options = columns.map((c, i) => ({
    value: String(i),
    label: `${columnLabel(c)}${c.state === 'ORPHANED' ? ' · пари немає' : isFutureColumn(c, clock) ? ' · попереду' : ''}`,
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

      <ColumnDetails
        column={column}
        future={future}
        log={logs.get(column.id)}
        labels={labels}
        className={cn('rounded-popover px-3 py-2.5', column.state === 'ORPHANED' ? 'hatch border border-separator' : 'bg-sunken')}
      />

      <ul aria-label={`Студенти: ${columnLabel(column)}`} className="flex flex-col">
        {students.map((row) => {
          const scope = cellScope(row, column);
          const entry = entries.get(entryKey(column.id, row.student.id));
          const mark = entry?.markId ? marks.get(entry.markId) : undefined;
          const label = entry?.labelId ? labels.get(entry.labelId) : undefined;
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
