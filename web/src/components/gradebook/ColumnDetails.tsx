import type { GradebookColumnDto, GradebookLabelDto, GradebookLessonLogDto, Uuid } from '@/api/types';
import { lessonKindShown } from '@/lib/labels';
import { formatTeacherName } from '@/lib/teacher-name';
import { cn } from '@/lib/cn';
import { columnTitle, COLUMN_KIND_LABEL, fromOrder, originText, READ_ONLY_REASON_TEXT, shortDate, tokenText } from './grid-model';

interface ColumnDetailsProps {
  column: GradebookColumnDto;
  future: boolean;
  log?: GradebookLessonLogDto | undefined;
  labels: ReadonlyMap<Uuid, GradebookLabelDto>;
  className?: string;
}

/**
 * Що це за стовпець: дата й час пари, звідки вона (розклад чи розпорядження), хто веде, онлайн, підгрупа,
 * перенесення, тема, мітка стовпця, і чому в нього не можна писати. Картка шапки й рядок над списком на телефоні.
 */
export function ColumnDetails({ column, future, log, labels, className }: ColumnDetailsProps) {
  const lesson = column.lesson;
  const label = column.labelId ? labels.get(column.labelId) : undefined;
  const facts: string[] = [];
  if (column.kind === 'LESSON') {
    if (column.startsAt && column.endsAt) facts.push(`${column.startsAt}–${column.endsAt}`);
    const kind = lessonKindShown(lesson?.lessonKind);
    if (kind) facts.push(kind);
    if (lesson?.online) facts.push('онлайн');
  } else {
    facts.push(`${COLUMN_KIND_LABEL[column.kind]}, біля ${shortDate(column.date)}`);
  }
  if (column.subgroupNumber > 0) facts.push(`${column.subgroupNumber} підгрупа`);
  const origin = originText(column);
  const reason = column.readOnlyReason ? READ_ONLY_REASON_TEXT[column.readOnlyReason] : undefined;

  return (
    <div className={cn('flex flex-col gap-1.5 text-caption', className)}>
      <p className="text-ui font-[650] text-primary">{columnTitle(column)}</p>
      {facts.length > 0 ? <p className="text-secondary">{facts.join(' · ')}</p> : null}
      {origin || lesson?.teacher ? (
        <p className="text-secondary">
          {origin ? <span className={cn(fromOrder(column) && 'font-[650] text-change')}>{origin}</span> : null}
          {origin && lesson?.teacher ? ' · ' : null}
          {lesson?.teacher ? formatTeacherName(lesson.teacher, 'grid') : null}
        </p>
      ) : null}
      {column.movedFrom ? (
        <p className="text-secondary">
          Перенесено з {shortDate(column.movedFrom.date)}, {column.movedFrom.pair} пара — оцінки переїхали разом зі стовпцем.
        </p>
      ) : null}
      {log?.topicShort ? <p className="text-primary">Тема: {log.topicShort}</p> : null}
      {label ? (
        <p className="flex items-baseline gap-1.5 text-secondary">
          <span aria-hidden="true" className={cn('size-2 shrink-0 translate-y-[-1px] rounded-full bg-current', tokenText(label.colorToken))} />
          <span>
            <span className="font-[650] text-primary">{label.name}</span> — {label.meaning}
          </span>
        </p>
      ) : null}
      {column.state === 'ORPHANED' ? (
        <p className="text-primary">Пари вже немає в розкладі, а оцінки лишилися, тому стовпець не видалено. Його можна лише переглядати.</p>
      ) : future ? (
        <p className="text-secondary">Пара ще попереду.</p>
      ) : reason && column.readOnlyReason !== 'COLUMN_ORPHANED' && column.readOnlyReason !== 'PAIR_NOT_STARTED' ? (
        <p className="text-secondary">{reason}</p>
      ) : null}
    </div>
  );
}
