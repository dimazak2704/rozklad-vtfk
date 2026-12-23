import { ChevronDown, Layers, MonitorSmartphone, Pin, TriangleExclamationPoint } from 'lucide-react';
import { useContext } from 'react';
import type { TimetableConflict } from '@/api/timetable';
import type { TemplateLessonDto } from '@/api/types';
import { ParityMark } from '@/components/ui';
import { useTeacherFullName } from '@/hooks/useTeacherNames';
import { cn } from '@/lib/cn';
import { lineAttr } from '@/lib/discipline-color';
import { countLabel, lessonKindShown, weekdayShort } from '@/lib/labels';
import { roomLabel } from '@/lib/schedule';
import { ConflictSummaries } from '../conflict-context';
import { CONFLICT_KIND_LABEL, PARITY_SHORT } from '../model/labels';

interface LessonDetailsCardProps {
  lesson: TemplateLessonDto;
  conflicts: readonly TimetableConflict[];
  inspector?: boolean;
}

/** The read-only hover preview stays small. The inspector exposes every server explanation. */
function LessonIssues({ conflicts, inspector }: { conflicts: readonly TimetableConflict[]; inspector: boolean }) {
  const summaries = useContext(ConflictSummaries);
  const hard = conflicts.filter((issue) => issue.severity === 'HARD');
  const soft = conflicts.filter((issue) => issue.severity === 'SOFT');
  const first = hard[0] ?? soft[0];
  if (!first) return null;
  const info = summaries.get(first);
  const title = info?.title ?? CONFLICT_KIND_LABEL[first.kind];
  const short = !info || info.detail === first.message
    ? first.message
    : first.severity === 'HARD' ? `${title} · ${info.detail}` : `${title} · ${info.when}`;
  const remaining = [
    hard.length > 1 ? countLabel(hard.length - 1, ['помилка', 'помилки', 'помилок']) : null,
    soft.length > (hard.length ? 0 : 1)
      ? countLabel(soft.length - (hard.length ? 0 : 1), ['попередження', 'попередження', 'попереджень'])
      : null,
  ].filter(Boolean).join(' і ');
  return (
    <div className="flex flex-col gap-1.5 border-t border-separator pt-3 text-caption">
      <p className={cn('flex items-start gap-2 font-semibold', hard.length ? 'text-danger' : 'text-change')}>
        <TriangleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="line-clamp-2 wrap-anywhere">{short}</span>
      </p>
      {remaining ? <p className="ps-6 text-secondary">Ще {remaining}</p> : null}
      {inspector ? (
        <details className="group/reasons">
          <summary className="flex min-h-9 cursor-pointer list-none items-center gap-1 rounded-control font-semibold text-accent focus-visible:outline-2 focus-visible:outline-focus pointer-coarse:min-h-11 [&::-webkit-details-marker]:hidden">
            Пояснення
            <ChevronDown aria-hidden="true" className="size-4 transition-transform group-open/reasons:rotate-180 motion-reduce:transition-none" />
          </summary>
          <ul className="flex flex-col gap-3">
            {[...hard, ...soft].map((issue, index) => (
              <li key={`${issue.kind}-${index}`} className="wrap-anywhere text-secondary">
                {conflicts.length > 1 ? (
                  <span className={cn('block font-semibold', issue.severity === 'HARD' ? 'text-danger' : 'text-change')}>
                    {CONFLICT_KIND_LABEL[issue.kind]}
                  </span>
                ) : null}
                {issue.message}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

export function LessonDetailsCard({ lesson, conflicts, inspector = false }: LessonDetailsCardProps) {
  const teacherName = useTeacherFullName('admin');
  const kind = lessonKindShown(lesson.lessonKind);
  return (
    <div className="flex w-72 max-w-full flex-col gap-3" {...lineAttr(lesson.discipline)}>
      <div className="flex flex-col gap-1.5">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-caption text-secondary">
          <span className="font-semibold text-primary">
            {lesson.group.code}{lesson.subgroup > 0 ? ` · ${lesson.subgroup} підгрупа` : ''}
          </span>
          <span>{weekdayShort(lesson.weekday)}, {lesson.pair} пара</span>
          <span className="inline-flex items-center gap-1">
            {lesson.parity !== 'BOTH' ? <ParityMark parity={lesson.parity} className="text-accent" /> : null}
            {PARITY_SHORT[lesson.parity]}
          </span>
        </p>
        <p className="flex items-start gap-2 text-heading leading-tight font-bold text-primary">
          <span aria-hidden="true" className="mt-1.5 size-2 shrink-0 rounded-full bg-[var(--line-dot)]" />
          <span className="min-w-0 wrap-anywhere">{lesson.discipline.name || lesson.discipline.shortName}</span>
        </p>
      </div>
      <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1.5 text-ui">
        <dt className="text-secondary">Викладач</dt>
        <dd className="wrap-anywhere text-primary">{lesson.teacher ? teacherName(lesson.teacher) : 'не призначено'}</dd>
        <dt className="text-secondary">Аудиторія</dt>
        <dd className="text-primary figures">{roomLabel(lesson.room?.name) ?? 'не призначено'}</dd>
        {kind ? (
          <>
            <dt className="text-secondary">Вид</dt>
            <dd className="text-primary">{kind}</dd>
          </>
        ) : null}
      </dl>
      {lesson.pinned || lesson.online || lesson.streamId ? (
        <ul className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-secondary">
          {lesson.pinned ? (
            <li className="inline-flex items-center gap-1">
              <Pin aria-hidden="true" className="size-3.5" />
              {inspector ? 'Генератор не переміщує цю пару' : 'Закріплена'}
            </li>
          ) : null}
          {lesson.online ? (
            <li className="inline-flex items-center gap-1">
              <MonitorSmartphone aria-hidden="true" className="size-3.5" />
              Онлайн
            </li>
          ) : null}
          {lesson.streamId ? (
            <li className="inline-flex items-center gap-1">
              <Layers aria-hidden="true" className="size-3.5" />
              {inspector ? 'Групи потоку переміщуються разом' : 'Потік'}
            </li>
          ) : null}
        </ul>
      ) : null}
      <LessonIssues conflicts={conflicts} inspector={inspector} />
    </div>
  );
}
