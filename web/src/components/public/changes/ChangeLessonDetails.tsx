import { useMemo, type ReactNode } from 'react';
import { Link } from 'react-router';
import { usePublicSchedule } from '@/api/public';
import type { ChangeView, IsoDate, Uuid } from '@/api/types';
import { paths } from '@/app/routes';
import { LessonDetails } from '@/components/schedule/LessonDetails';
import { Skeleton } from '@/components/ui/Skeleton';
import { cn } from '@/lib/cn';
import { studyWeek } from '../schedule/schedule-params';
import { changeLessons, lessonsOn } from './change-lesson';

/** Підказка замість картки: коротке речення й шлях до розкладу групи на цей день. */
function Fallback({ text, groupCode, date, onNavigate }: { text: string; groupCode: string; date: IsoDate; onNavigate?: (() => void) | undefined }) {
  return (
    <div className="flex w-full max-w-full flex-col gap-2 sm:w-80">
      <p className="text-ui text-secondary">{text}</p>
      <Link
        to={{ pathname: paths.group(groupCode), search: `?view=day&date=${date}` }}
        onClick={onNavigate}
        className="press-text w-fit rounded-tag text-ui font-[650] text-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus"
      >
        <span className="u-line">Розклад {groupCode} на цей день</span>
      </Link>
    </div>
  );
}

/** Силует картки, поки розклад групи вантажиться. */
function Loading() {
  return (
    <div className="flex w-full max-w-full flex-col gap-3 sm:w-80">
      <span className="sr-only">Завантажуємо деталі пари…</span>
      <Skeleton className="h-3 w-16" />
      <Skeleton className="h-5 w-3/4" />
      <span className="flex flex-col gap-2">
        <Skeleton className="h-3.5 w-11/12" />
        <Skeleton className="h-3.5 w-2/3" />
        <Skeleton className="h-3.5 w-4/5" />
        <Skeleton className="h-3.5 w-1/3" />
      </span>
    </div>
  );
}

/**
 * Картка деталей рядка замін — та сама `LessonDetails`, що в клітинці розкладу. Заняття береться з розкладу групи
 * на тиждень цієї дати (той самий запит, що й сторінка групи, тож перехід «Група» потім відкривається одразу).
 * Рядок обʼєднаних підгруп — картка кожної підгрупи, одна під одною. Поки розклад вантажиться — силует картки;
 * не вдалося чи пари в розкладі немає — пояснення й посилання на день групи. Усі стани — в одній живій області:
 * хто відкрив картку з клавіатури ще до даних, почує, коли вони зʼявляться.
 */
export function ChangeLessonDetails({
  item,
  groupId,
  groupCode,
  date,
  onNavigate,
}: {
  item: ChangeView;
  groupId: Uuid;
  groupCode: string;
  date: IsoDate;
  onNavigate?: (() => void) | undefined;
}) {
  const week = studyWeek(date);
  const query = usePublicSchedule('GROUP', groupId, week.from, week.to);
  // заглушка іншого тижня тієї самої групи (`placeholderData`) — не ці дані
  const schedule = query.isPlaceholderData ? undefined : query.data;
  const lessons = useMemo(() => (schedule ? changeLessons(item, lessonsOn(schedule, date)) : []), [schedule, item, date]);

  let body: ReactNode;
  if (lessons.length > 0) {
    body = (
      <div className="flex flex-col gap-3">
        {lessons.map((lesson, index) => (
          <div key={lesson.id} className={cn(index > 0 && 'border-t border-separator pt-3')}>
            <LessonDetails lesson={lesson} date={date} onNavigate={onNavigate} />
          </div>
        ))}
      </div>
    );
  } else if (!schedule && query.fetchStatus === 'paused') {
    body = <Fallback text="Без інтернету деталі пари недоступні." groupCode={groupCode} date={date} onNavigate={onNavigate} />;
  } else if (!schedule && query.isError) {
    body = <Fallback text="Не вдалося завантажити деталі пари." groupCode={groupCode} date={date} onNavigate={onNavigate} />;
  } else if (!schedule) {
    body = <Loading />;
  } else {
    body = <Fallback text="У розкладі групи цієї пари не знайдено." groupCode={groupCode} date={date} onNavigate={onNavigate} />;
  }
  return <div aria-live="polite">{body}</div>;
}
