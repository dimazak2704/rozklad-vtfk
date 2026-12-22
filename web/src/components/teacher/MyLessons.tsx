import type { UseQueryResult } from '@tanstack/react-query';
import { WifiOff } from 'lucide-react';
import { useMemo, useRef } from 'react';
import { useBells } from '@/api/meta';
import { useBellProfiles } from '@/api/public';
import type { ScheduleDto, TeacherRef, WeekParity } from '@/api/types';
import { dayOf } from '@/components/public/schedule/schedule-utils';
import { homeWeekLabel, weekPhrase, type ScheduleParams, type ScheduleView } from '@/components/public/schedule/schedule-params';
import { PHONE_QUERY, PhoneWeekBar } from '@/components/public/schedule/ScheduleExplorer';
import { ScheduleSkeleton } from '@/components/public/schedule/ScheduleSkeleton';
import { WeekDayTabs } from '@/components/public/schedule/WeekDayTabs';
import { WeekNav } from '@/components/public/schedule/WeekNav';
import {
  DayList,
  GridNamesProvider,
  LessonLinksContext,
  lessonLinkSearch,
  useArrivedChanges,
  useNavTransition,
  WeekGrid,
  type LessonLinks,
} from '@/components/schedule';
import { Button, EmptyState, ErrorState, ParityBadge, SegmentedControl, StaleNote } from '@/components/ui';
import { useHotkeys } from '@/hooks/useHotkeys';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { bellsByWeekday } from '@/lib/bells';
import { cn } from '@/lib/cn';
import { kyivClock } from '@/lib/date';
import { useMyAbsences, useMyChanges } from '@/api/me';
import { awaitingDecisionNote, provisionalLessons } from './my-day';
import { useAssignedSchedule } from './useAssignedSchedule';

const VIEW_OPTIONS = [
  { value: 'day' as const, label: 'День' },
  { value: 'week' as const, label: 'Тиждень' },
];

interface MyLessonsProps {
  query: UseQueryResult<ScheduleDto>;
  params: ScheduleParams;
  /** Номер навчального тижня (для рядка парності). */
  weekNumber: number | null;
  /** Чий це розклад: у картці пари «Веде» — я сам, простим текстом, а не посилання на мою ж публічну сторінку. */
  teacher?: TeacherRef | null;
}

/**
 * «Мої пари»: день або тиждень викладача з урахуванням замін. Заміни видно в самих клітинках
 * (слово «Заміна», закреслене старе) — окремою смугою над сіткою їх не повторюємо.
 * Парність і номер тижня — один раз, біля перемикача тижня. Навігатор один на обидва подання — тиждень;
 * у поданні «День» день обирають вкладки Пн–Пт (сьогоднішня позначена в них самих).
 */
export function MyLessons({ query, params, weekNumber, teacher = null }: MyLessonsProps) {
  const { date, today, homeDate, view, week, setDate, setView } = params;
  const bells = useBells(date);
  // як на публічній сторінці: сітка (і роздрукований тиждень) називає пʼятничний час пари, коли він інший
  const profiles = useBellProfiles();
  const weekBells = useMemo(
    () => bellsByWeekday(bells.data?.profile.id, profiles.data?.profiles),
    [bells.data?.profile.id, profiles.data?.profiles],
  );
  const placeholder = query.isPlaceholderData;
  // разом із підтвердженими, ще не опублікованими замінами: що «зараз» називає моєю парою, те є й тут
  const schedule = useAssignedSchedule(query.data);
  // заміни, що ще не остаточні (запит без відповіді, неопубліковане розпорядження), — пунктиром, а не тлом
  const changes = useMyChanges();
  const provisional = useMemo(() => provisionalLessons(schedule?.days ?? [], changes.data ?? []), [schedule, changes.data]);
  // мої відсутності вже завантажив блок «зараз» угорі сторінки (той самий кеш)
  const absences = useMyAbsences();
  const absentNote = !placeholder && schedule && teacher ? awaitingDecisionNote(schedule.days, absences.data ?? [], teacher.id, today, kyivClock().minutes) : null;
  // без мережі запит цього тижня стоїть на паузі: дані на екрані (якщо є) — від іншого тижня, їх не показуємо
  const unavailableOffline = query.fetchStatus === 'paused' && (!schedule || placeholder);
  const day = placeholder ? undefined : dayOf(schedule, date);
  const parity: WeekParity | null = placeholder ? null : (schedule?.days.find((d) => d.parity)?.parity ?? null);
  const awayFromNow = homeDate < week.from || homeDate > week.to;
  // сітка або дні списком — що одне видно, те й рендеримо: «тік» часу не перемальовує прихований варіант
  const wide = useMediaQuery('(min-width: 768px)');
  // телефон: тиждень і подання — одним рядком, як на сторінці групи, а не двома поверхами над першою парою
  const phone = useMediaQuery(PHONE_QUERY);
  // заміна, що прийшла наживо (SSE оновив «мої пари»), проявляється один раз у своїй клітинці
  const arrived = useArrivedChanges(placeholder ? undefined : schedule);
  // день чи тиждень входить спокійно: ковзає на 8 px у бік навігації; після скелета — проявляється
  const enterRef = useNavTransition<HTMLDivElement>(
    view === 'day' ? (day ? { view, at: day.date } : null) : schedule ? { view, at: schedule.from } : null,
  );

  // картка пари, як на публічній сторінці: група й аудиторія відкриваються з тим самим поданням і днем
  // (у «День» — саме обраний день), а я сам — простим текстом
  const links = useMemo<LessonLinks>(
    () => ({
      self: teacher ? { kind: 'teacher', id: teacher.id, label: teacher.shortName } : null,
      search: lessonLinkSearch({ view, date }),
    }),
    [teacher, view, date],
  );

  useHotkeys([
    { keys: 'd', handler: () => setView('day'), description: 'Подання «День»', group: 'Розклад' },
    { keys: 'w', handler: () => setView('week'), description: 'Подання «Тиждень»', group: 'Розклад' },
  ]);

  // «До цього тижня» зникає, щойно тиждень стане поточним: фокус — на сам розклад, як на публічній сторінці
  const contentRef = useRef<HTMLDivElement>(null);
  const jumpTo = (next: string) => {
    setDate(next);
    contentRef.current?.focus({ preventScroll: true });
  };

  const back = awayFromNow ? (
    <Button variant="secondary" onClick={() => jumpTo(homeDate)}>
      {homeWeekLabel(today, homeDate, 'До поточного тижня')}
    </Button>
  ) : undefined;

  let content;
  if (unavailableOffline) {
    content = (
      <EmptyState
        icon={<WifiOff aria-hidden="true" className="size-5" />}
        title="Немає інтернету"
        description="Розклад завантажиться сам, щойно зʼявиться звʼязок."
        action={back}
      />
    );
  } else if (!schedule) {
    content = query.isError ? (
      <ErrorState error={query.error} onRetry={() => void query.refetch()} retrying={query.isFetching} />
    ) : (
      <ScheduleSkeleton view={view} />
    );
  } else if (!placeholder && schedule.days.every((d) => d.lessons.length === 0)) {
    const noStudy = schedule.days.every((d) => !d.studyDay);
    content = (
      <EmptyState
        title={`${weekPhrase(today, week)} ${noStudy ? 'занять немає' : 'у вас пар немає'}.`}
        description={noStudy ? 'Це канікули або дні поза семестром.' : undefined}
        action={back}
      />
    );
  } else if (view === 'day') {
    content = day ? (
      day.studyDay && day.lessons.length === 0 ? (
        <EmptyState title="Цього дня у вас пар немає." />
      ) : (
        <DayList day={day} bells={bells.data?.slots} perspective="teacher" today={today} showHeader={false} arrived={arrived} provisional={provisional} />
      )
    ) : (
      <ScheduleSkeleton view="day" />
    );
  } else {
    content = wide ? (
      <WeekGrid
        schedule={schedule}
        perspective="teacher"
        today={today}
        stickyTop="var(--header-height)"
        arrived={arrived}
        provisional={provisional}
        bells={weekBells}
      />
    ) : (
      <div className="flex flex-col gap-8">
        {schedule.days.map((d) => (
          <DayList
            key={d.date}
            day={d}
            bells={weekBells?.get(d.weekday)}
            perspective="teacher"
            today={today}
            arrived={arrived}
            provisional={provisional}
          />
        ))}
      </div>
    );
  }

  return (
    <section aria-labelledby="my-lessons-heading" className="flex flex-col gap-4">
      {/* від lg «До цього тижня» стоїть поза потоком, під датами: знизу — постійне місце для нього, щоб він не ліг
          на розклад, а розклад не стрибав, коли тиждень інший */}
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3 lg:pb-3">
        <div className="flex min-w-0 flex-col gap-0.5">
          <h2 id="my-lessons-heading" className="text-title text-primary">
            Мої пари
          </h2>
          {parity ? <ParityBadge parity={parity} weekNumber={weekNumber} size="sm" className="self-start text-secondary" /> : null}
        </div>
        {phone ? (
          <PhoneWeekBar params={params} onJump={jumpTo} hotkeys />
        ) : (
          <div className="flex max-w-full flex-wrap items-center gap-2">
            <SegmentedControl<ScheduleView> aria-label="Подання розкладу" value={view} onValueChange={setView} options={VIEW_OPTIONS} />
            {/* як на публічній сторінці: перемикач завжди гортає тиждень, а день обирають вкладки під ним */}
            <WeekNav value={date} onChange={setDate} today={today} hotkeys />
          </div>
        )}
      </div>

      {view === 'day' ? (
        <WeekDayTabs
          weekStart={week.from}
          days={placeholder ? undefined : schedule?.days}
          value={date}
          today={today}
          onChange={setDate}
          className="max-w-3xl"
        />
      ) : null}

      {/* заміни — частина мого розкладу: окремого рядка у «Моїх замінах» немає */}
      <StaleNote queries={[query, changes]} what="розклад" />

      {absentNote ? <p className="text-ui text-secondary">{absentNote}</p> : null}

      <div
        ref={contentRef}
        tabIndex={-1}
        aria-busy={(placeholder && !unavailableOffline) || undefined}
        className={cn(
          'rounded-panel transition-opacity duration-150 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus',
          view === 'day' && 'max-w-3xl',
          placeholder && !unavailableOffline && 'opacity-60',
        )}
      >
        <div ref={enterRef}>
          <LessonLinksContext value={links}>
            <GridNamesProvider days={schedule?.days}>{content}</GridNamesProvider>
          </LessonLinksContext>
        </div>
      </div>
    </section>
  );
}
