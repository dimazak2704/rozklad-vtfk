import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useMemo } from 'react';
import type { GradebookColumnDto, GradebookDto, GradebookStudentDto, Uuid } from '@/api/types';
import { entryKey } from '@/api/gradebook';
import { IconButton, Select } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatShortWeekdayDate, type KyivClock } from '@/lib/date';
import { controlCell, controlCellText, controlPeriodLabel, derivedByKey } from '../control-period';
import { averageText, COLUMN_KIND_LABEL, type GradeScaleRange, UNSATISFACTORY_MAX } from '../grid-model';
import { gradesText, pairsText, studentAbsences, studentSummary, studentTimeline } from './phone-model';
import { cellSpoken, useSwipe } from './phone-hooks';
import { CellValueText, type CellShown } from './phone-shared';

export interface PhoneStudentViewProps {
  gradebook: GradebookDto;
  columns: readonly GradebookColumnDto[];
  students: readonly GradebookStudentDto[];
  clock: Pick<KyivClock, 'date' | 'minutes'>;
  scale: GradeScaleRange | null;
  /** Вибраний студент. */
  student: GradebookStudentDto;
  onStudentChange: (studentId: Uuid) => void;
  shown: (row: GradebookStudentDto, column: GradebookColumnDto) => CellShown;
  blocker: ((row: GradebookStudentDto, column: GradebookColumnDto) => string | null) | undefined;
  onOpenCell: (row: GradebookStudentDto, column: GradebookColumnDto) => void;
  onControlPeriod?: ((column: GradebookColumnDto, studentId: Uuid | null) => void) | undefined;
  landed: ReadonlySet<string>;
}

const ROW = 'flex min-h-12 w-full items-center gap-3 border-b border-separator py-2 text-start';
const ROW_BUTTON = cn(
  ROW,
  'outline-none transition-colors duration-150 hover-fine:bg-hover active:bg-active focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-focus',
);

/** «Чт, 19.11» і «3 пара» / «Модуль 1» — ліва частина рядка хронології. */
function columnCaption(column: GradebookColumnDto, kpTitle: string | null): { day: string; what: string } {
  const day = formatShortWeekdayDate(column.date);
  if (column.kind === 'LESSON') return { day, what: `${column.pair ?? ''} пара${column.subgroupNumber > 0 ? `, ${column.subgroupNumber} підгрупа` : ''}` };
  if (column.kind === 'CONTROL_PERIOD') return { day, what: kpTitle ?? 'КП' };
  return { day, what: column.title ?? COLUMN_KIND_LABEL[column.kind] };
}

/**
 * Усі стовпці одного студента (`?view=student&student=`): підсумок реченням (середній бал, пропуски в годинах)
 * і хронологія, новіші зверху. Дотик до рядка — та сама шторка оцінки, до КП — розрахунок. Свайп вбік —
 * сусідній студент за списком.
 */
export function PhoneStudentView(props: PhoneStudentViewProps) {
  const { gradebook, columns, students, clock, scale, student, onStudentChange, shown, blocker, onOpenCell, onControlPeriod, landed } = props;
  const derived = useMemo(() => derivedByKey(gradebook.derived), [gradebook.derived]);
  const refs = useMemo(() => new Map((gradebook.controlPeriods ?? []).map((ref) => [ref.columnId, ref])), [gradebook.controlPeriods]);
  const position = students.findIndex((row) => row.student.id === student.student.id);
  const go = (offset: -1 | 1) => {
    const next = students[position + offset];
    if (next) onStudentChange(next.student.id);
  };
  const swipe = useSwipe(go);
  const timeline = useMemo(() => studentTimeline(gradebook, columns, student, clock), [gradebook, columns, student, clock]);
  const summary = useMemo(
    () => studentSummary(gradebook, columns, student.student.id, scale ? UNSATISFACTORY_MAX[scale.scale] : undefined),
    [gradebook, columns, student, scale],
  );
  const absences = useMemo(() => studentAbsences(gradebook, columns, student.student.id), [gradebook, columns, student]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <IconButton label="Попередній студент" icon={<ChevronLeft aria-hidden="true" className="size-5" />} variant="secondary" disabled={position <= 0} onClick={() => go(-1)} />
        <Select
          aria-label="Студент"
          value={student.student.id}
          onValueChange={onStudentChange}
          options={students.map((row) => ({ value: row.student.id, label: `${row.position}. ${row.student.shortName}` }))}
          className="min-w-0 flex-1"
        />
        <IconButton
          label="Наступний студент"
          icon={<ChevronRight aria-hidden="true" className="size-5" />}
          variant="secondary"
          disabled={position < 0 || position >= students.length - 1}
          onClick={() => go(1)}
        />
      </div>

      <div className="flex flex-col gap-1 rounded-popover bg-sunken px-3 py-2.5" aria-live="polite">
        <p className="text-ui font-[650] text-primary">{student.student.fullName}</p>
        <p className="text-caption text-secondary">
          {summary.average !== null ? (
            <>
              Середній бал <span className="figures text-primary">{averageText(summary.average)}</span> з {gradesText(summary.gradedCount)}.
            </>
          ) : (
            'Оцінок ще немає.'
          )}{' '}
          {absences.pairs > 0 ? (
            <>
              Пропуски: {pairsText(absences.pairs)}, <span className="figures">{absences.hours}</span> год.
            </>
          ) : (
            'Пропусків немає.'
          )}
        </p>
      </div>

      {timeline.length === 0 ? (
        <p className="py-2 text-body text-secondary">Пар із цим студентом ще не було.</p>
      ) : (
        <ul aria-label={`Оцінки: ${student.student.shortName}, новіші зверху`} className="flex flex-col" {...swipe}>
          {timeline.map(({ column }) => {
            const key = entryKey(column.id, student.student.id);
            const kpTitle = column.kind === 'CONTROL_PERIOD' ? controlPeriodLabel(column, refs.get(column.id)) : null;
            const { day, what } = columnCaption(column, kpTitle);
            const left = (
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="text-ui text-primary">
                  <span className="figures">{day}</span>
                  <span className="text-secondary"> · {what}</span>
                </span>
                {column.kind !== 'CONTROL_PERIOD' && shown(student, column).entry?.comment ? (
                  <span className="text-caption text-secondary [overflow-wrap:anywhere]">{shown(student, column).entry?.comment}</span>
                ) : null}
              </span>
            );
            if (column.kind === 'CONTROL_PERIOD') {
              const value = controlCell(shown(student, column).entry, derived.get(key));
              const text = controlCellText(value);
              return (
                <li key={column.id}>
                  <button
                    type="button"
                    disabled={!onControlPeriod}
                    onClick={() => onControlPeriod?.(column, student.student.id)}
                    aria-label={`${day}, ${what}: ${value.overridden ? `своє значення ${text}` : value.tooFew ? 'н/а, замало оцінок' : text || 'оцінок немає'}. Як вийшло`}
                    className={ROW_BUTTON}
                  >
                    {left}
                    {value.overridden ? <span className="shrink-0 text-caption text-change">своє</span> : null}
                    <span className={cn('shrink-0 text-end text-cell font-[650] figures', value.tooFew ? 'text-muted' : 'text-primary')}>{text || '—'}</span>
                  </button>
                </li>
              );
            }
            const cell = shown(student, column);
            const tappable = blocker?.(student, column) === null;
            return (
              <li key={column.id} className={cn('relative isolate', landed.has(key) && 'anim-arrive')}>
                {tappable ? (
                  <button type="button" aria-label={`${day}, ${what}: ${cellSpoken(cell)}. Змінити`} onClick={() => onOpenCell(student, column)} className={ROW_BUTTON}>
                    {left}
                    <CellValueText {...cell} />
                  </button>
                ) : (
                  <div className={ROW}>
                    {left}
                    <CellValueText {...cell} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
