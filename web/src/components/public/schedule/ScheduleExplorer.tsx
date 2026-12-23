import type { UseQueryResult } from '@tanstack/react-query';
import { Archive, WifiOff } from 'lucide-react';
import { useMemo, useRef, type RefObject } from 'react';
import { buildUrl } from '@/api/client';
import { isApiError } from '@/api/errors';
import { useBells, usePublicHistoryFrom } from '@/api/meta';
import { publicSchedulePath, useBellProfiles, usePublicSchedule } from '@/api/public';
import { savedCopyTimeLabel, useSavedCopy } from '@/api/saved-copy';
import type { IsoDate, PracticeDto, ScheduleDto } from '@/api/types';
import {
  dayPractices,
  DayList,
  GridNamesProvider,
  noLessonsReasons,
  NowIndicator,
  useArrivedChanges,
  useNavTransition,
  WeekGrid,
} from '@/components/schedule';
import { Button, EmptyState, ErrorState, SegmentedControl, StaleNote } from '@/components/ui';
import { useHotkeys } from '@/hooks/useHotkeys';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { bellsByWeekday } from '@/lib/bells';
import { cn } from '@/lib/cn';
import { addDays, compareIsoDates, formatDateRange, formatDayMonth, shiftStudyDay, startOfWeek } from '@/lib/date';
import { asSentence, type Perspective } from '@/lib/schedule';
import { useEntrance } from '../entrance';
import { historyBound, isHistoryClosed, SCHEDULE_HISTORY_HINT } from '../history';
import { SavedCopyNote } from '../SavedCopyNote';
import { useOnline } from '../useOnline';
import { BellsCompact } from './BellsCompact';
import { ChangesNote } from './ChangesNote';
import { homeWeekLabel, isThisWeek, weekPhrase, type ScheduleParams, type ScheduleView } from './schedule-params';
import { activePairs, changedLessons, dayOf, filterBySubgroup } from './schedule-utils';
import { ScheduleSkeleton } from './ScheduleSkeleton';
import { WeekDayTabs } from './WeekDayTabs';
import { WeekNav } from './WeekNav';

interface ScheduleExplorerProps {
  query: UseQueryResult<ScheduleDto>;
  params: ScheduleParams;
  perspective: Perspective;
  /** Чий розклад — для повідомлень: «4КІ1», «Кренцін», «ауд. 301». */
  ownerLabel: string;
  /**
   * Власний рядок керувань над розкладом («День / Тиждень», тиждень, заміни тижня).
   * `false` — сторінка ставить `ScheduleControls` у свій заголовок (PageHeader), а фільтр підгрупи — у «⋯».
   */
  toolbar?: boolean;
  /** Перетворення розкладу лише для показу (аудиторія ховає саму себе з клітинок). */
  select?: (schedule: ScheduleDto) => ScheduleDto;
  /**
   * Обгортка розкладу на екрані (сітка тижня чи список дня), коли рядок «2 заміни цього тижня» стоїть поза розкладом (у заголовку сторінки):
   * за нею він знаходить першу змінену клітинку. Без неї розклад тримає власну.
   */
  weekRegion?: RefObject<HTMLDivElement | null>;
}

/** Телефон: тиждень і подання живуть в одному рядку над днями, а не трьома рядками керувань. */
export const PHONE_QUERY = '(max-width: 639.98px)';
/** Від 1024 px тиждень — сітка, вужче — дні списком. */
const WIDE_QUERY = '(min-width: 1024px)';
const DAY_PANEL = 'rounded-panel border border-separator bg-surface px-3 py-2 sm:px-5 sm:py-4';

/**
 * «День / Тиждень» і перемикач тижня — два керування для заголовка сторінки (§7: не більше двох).
 * Підгрупа — не тут, а в «⋯» сторінки: її обирають раз, і вона запамʼятовується.
 */
export function ScheduleControls({
  params,
  hotkeys = true,
  phone = false,
}: {
  params: ScheduleParams;
  hotkeys?: boolean;
  /** На телефоні в заголовку керувань немає: тиждень і подання — одним рядком над днями (`PhoneWeekBar`). */
  phone?: boolean;
}) {
  const { date, today, homeDate, view, setView, setDate } = params;
  // гість гортає лише до тижня `publicHistoryFrom`; персоналу межі немає
  const historyFrom = usePublicHistoryFrom();
  useHotkeys([
    { keys: 'd', handler: () => setView('day'), description: 'Подання «День»', group: 'Розклад', enabled: hotkeys && !phone },
    { keys: 'w', handler: () => setView('week'), description: 'Подання «Тиждень»', group: 'Розклад', enabled: hotkeys && !phone },
  ]);
  if (phone) return null;
  return (
    <>
      <SegmentedControl<ScheduleView> aria-label="Подання розкладу" value={view} onValueChange={setView} options={VIEW_OPTIONS} />
      <WeekNav value={date} onChange={setDate} today={today} home={homeDate} hotkeys={hotkeys} minDate={historyFrom} />
    </>
  );
}

/**
 * Телефон: «‹ 9–13 лист. ›» і «День / Тиждень» в одному рядку, під ним — дні тижня. Обидва слова видно:
 * людина бачить, що це перемикач, а не підпис. Інший тиждень — тихе «До цього тижня» під рядком.
 * Той самий рядок — у кабінеті викладача («Мої пари»).
 */
export function PhoneWeekBar({
  params,
  onJump,
  hotkeys = false,
}: {
  params: ScheduleParams;
  /** Перехід, після якого фокус стає на розклад: сама кнопка зникає. */
  onJump: (date: string) => void;
  hotkeys?: boolean;
}) {
  const { date, today, homeDate, view, week, setDate, setView } = params;
  const offWeek = homeDate < week.from || homeDate > week.to;
  const historyFrom = usePublicHistoryFrom();
  return (
    <div className="flex w-full flex-col items-start gap-0.5">
      {/* на 360 px обидва керування вміщаються в рядок за будь-яких дат (тому й gap-x-1); на найвужчих телефонах (320 px,
          збільшений шрифт) «День / Тиждень» переходить на свій рядок, а не лягає поверх «›»: обидва керування мають
          лишатися видимими й натискатися */}
      <div className="flex w-full flex-wrap items-center justify-between gap-x-1 gap-y-1">
        <WeekNav value={date} onChange={setDate} today={today} home={homeDate} hotkeys={hotkeys} returnLink="none" compact minDate={historyFrom} className="-ms-2" />
        <SegmentedControl<ScheduleView>
          size="sm"
          aria-label="Подання розкладу"
          value={view}
          onValueChange={setView}
          options={VIEW_OPTIONS}
          className="shrink-0 [&>button]:px-2.5"
        />
      </div>
      {offWeek ? (
        // кнопка зникає, щойно тиждень стане поточним, — фокус переходить на розклад (onJump)
        <Button variant="link" size="sm" onClick={() => onJump(homeDate)} className="pointer-coarse:min-h-11">
          {homeWeekLabel(today, homeDate)}
        </Button>
      ) : null}
    </div>
  );
}

const VIEW_OPTIONS = [
  { value: 'day' as const, label: 'День' },
  { value: 'week' as const, label: 'Тиждень' },
];

/** Причини порожнього тижня з календаря (практика, НС, збори): кожен період раз, скільки б днів він не займав. */
function weekBlocks(schedule: ScheduleDto, perspective: Perspective): PracticeDto[] {
  const blocks = new Map<string, PracticeDto>();
  for (const day of schedule.days) for (const block of dayPractices(day, perspective)) blocks.set(block.periodId, block);
  return [...blocks.values()];
}

const withoutLessons = (schedule: ScheduleDto) => schedule.days.every((day) => day.lessons.length === 0);

/**
 * День, коли в групи знову пари після блоку, що зайняв увесь тиждень на екрані. Після блоку можуть бути канікули чи
 * інший період, тож дату бере з розкладу наступного тижня, а не з календаря. `null` — блоку немає (тоді й запиту
 * немає), розклад ще вантажиться чи не завантажився або пар того тижня немає: обіцяти нічого.
 */
function useBackToLessons(schedule: ScheduleDto | undefined, perspective: Perspective, weekEnd: IsoDate, subgroup: number | null): IsoDate | null {
  // лише для групи: керівник блоку має й інші пари
  const blocks = schedule && perspective === 'group' && withoutLessons(schedule) ? weekBlocks(schedule, perspective) : [];
  const lastDay = blocks.map((block) => block.endsOn).sort(compareIsoDates).at(-1);
  // блок закінчився посеред тижня, а пар до пʼятниці немає — шукаємо вже з понеділка
  const from = lastDay ? startOfWeek(shiftStudyDay(lastDay < weekEnd ? weekEnd : lastDay, 1)) : '';
  const next = usePublicSchedule('GROUP', lastDay ? schedule?.owner.id : undefined, from, from && addDays(from, 4));
  if (!lastDay || !next.data || next.isPlaceholderData) return null;
  return filterBySubgroup(next.data, subgroup).days.find((day) => day.studyDay && activePairs(day).length > 0)?.date ?? null;
}

/**
 * Розклад групи, викладача чи аудиторії: «День / Тиждень», навігація датами, фільтр підгрупи,
 * «зараз», зміни тижня. Стан — в адресі (useScheduleParams), дані — з переданого запиту.
 */
export function ScheduleExplorer({ query, params, perspective, ownerLabel, toolbar = true, select, weekRegion: outerRegion }: ScheduleExplorerProps) {
  const { date, today, homeDate, view, subgroup, week, setDate, setView } = params;
  // обгортка розкладу на екрані (сітка тижня чи список дня): за нею «2 заміни цього тижня» знаходить першу змінену клітинку
  const ownRegion = useRef<HTMLDivElement>(null);
  const weekRegion = outerRegion ?? ownRegion;
  const online = useOnline();
  const phone = useMediaQuery(PHONE_QUERY);
  const historyFrom = usePublicHistoryFrom();
  // сітка або дні списком — що одне видно, те й рендеримо: «тік» часу не перемальовує прихований варіант
  const wide = useMediaQuery(WIDE_QUERY);
  const bells = useBells(date);
  // дзвінки профілю, що діє, за днями тижня: тиждень показує пʼятничний час пʼятниці (4 пара о 12:20, а не 12:10)
  const profiles = useBellProfiles();
  const weekBells = useMemo(
    () => bellsByWeekday(bells.data?.profile.id, profiles.data?.profiles),
    [bells.data?.profile.id, profiles.data?.profiles],
  );
  const schedule = useMemo(() => {
    if (!query.data) return undefined;
    const filtered = filterBySubgroup(query.data, subgroup);
    return select ? select(filtered) : filtered;
  }, [query.data, subgroup, select]);
  const placeholder = query.isPlaceholderData;
  const changes = useMemo(() => (placeholder ? [] : changedLessons(schedule)), [schedule, placeholder]);
  const backOn = useBackToLessons(placeholder ? undefined : schedule, perspective, week.to, subgroup);
  const day = placeholder ? undefined : dayOf(schedule, date);
  const slots = bells.data?.slots;
  // тиждень, у якому є сьогодні: стан дня — той самий тихий рядок, що й у поданні «День», і на тому самому
  // місці (під навігацією), тож заголовок не міняє висоту між поданнями. Аудиторія має свій рядок стану
  const todayDay = placeholder || view !== 'week' || perspective === 'room' ? undefined : dayOf(schedule, today);
  const liveDate = todayDay?.studyDay ? todayDay.date : null;
  const todayBells = useBells(liveDate);
  const todayPairs = useMemo(() => activePairs(todayDay), [todayDay]);
  const weekLiveSlots = liveDate && todayBells.data && todayBells.data.slots.length > 0 ? todayBells.data.slots : null;
  // зміни, що прийшли, поки людина дивиться на цей тиждень (без підгрупового фільтра й placeholder)
  const arrived = useArrivedChanges(placeholder ? undefined : query.data);
  // день чи тиждень входить спокійно: ковзає на 8 px у бік навігації; після скелета — проявляється
  const navKey = view === 'day' ? (day ? { view, at: day.date } : null) : schedule ? { view, at: schedule.from } : null;
  const enterRef = useNavTransition<HTMLDivElement>(navKey);
  // перший показ (і кожна інша група, бо сторінка групи монтується наново): стовпці тижня чи рядки дня проявляються по черзі
  useEntrance(enterRef, navKey !== null && !placeholder);

  // кнопка порожнього стану («До 30 листопада», «До поточного тижня») зникає разом з ним: фокус переходить
  // на сам розклад, щоб клавіатура не опинялася на початку сторінки, а наступний Tab ішов парами нового дня
  const contentRef = useRef<HTMLDivElement>(null);
  const jumpTo = (next: string) => {
    setDate(next);
    contentRef.current?.focus({ preventScroll: true });
  };

  const openDay = (next: string) => {
    setDate(next);
    if (view !== 'day') setView('day');
  };

  // без мережі запит цього тижня стоїть на паузі: дані на екрані (якщо є) — від іншого тижня, їх не показуємо
  const unavailableOffline = query.fetchStatus === 'paused' && (!schedule || placeholder);
  // сервер не відповів за 5 с чи недоступний, а Service Worker віддав збережену копію: кажемо про це й онлайн
  const owner = placeholder ? undefined : query.data?.owner;
  const savedCopy = useSavedCopy(
    owner ? buildUrl(publicSchedulePath(owner.type, owner.id), { from: week.from, to: week.to }) : undefined,
  );
  const showSavedNote = !unavailableOffline && Boolean(schedule) && (!online || savedCopy.fromCache);
  const savedWhat =
    savedCopy.fromCache && savedCopy.savedAt !== null
      ? `розклад, збережений ${savedCopyTimeLabel(savedCopy.savedAt)}`
      : 'збережений розклад';

  let content;
  if (unavailableOffline) {
    content = (
      <EmptyState
        icon={<WifiOff aria-hidden="true" className="size-5" />}
        title={view === 'day' ? 'Цей день не збережено на пристрої' : 'Цей тиждень не збережено на пристрої'}
        description="Без інтернету відкриваються лише ті тижні, які ви вже переглядали. Підключіться до мережі — розклад завантажиться сам."
        action={
          homeDate < week.from || homeDate > week.to ? (
            <Button variant="secondary" onClick={() => jumpTo(homeDate)}>
              {homeWeekLabel(today, homeDate, 'До поточного тижня')}
            </Button>
          ) : undefined
        }
      />
    );
  } else if (!schedule) {
    if (isHistoryClosed(query.error)) {
      // не збій: гостю давній розклад не показують — пояснюємо й ведемо до найранішого відкритого тижня
      const bound = historyBound(query.error, historyFrom);
      const firstWeek = bound ? startOfWeek(bound) : null;
      content = (
        <EmptyState
          icon={<Archive aria-hidden="true" className="size-5" />}
          title={view === 'day' ? 'Цей день уже в архіві' : 'Цей тиждень уже в архіві'}
          description={
            firstWeek
              ? `Без входу на сайті видно розклад з тижня ${formatDateRange(firstWeek, addDays(firstWeek, 4))} і на всі наступні. ${SCHEDULE_HISTORY_HINT}`
              : `Без входу на сайті видно розклад лише за останні тижні й на майбутнє. ${SCHEDULE_HISTORY_HINT}`
          }
          // «До цього тижня» вже є під перемикачем тижня: тут — лише шлях до найранішого відкритого
          action={
            <Button variant="secondary" onClick={() => jumpTo(firstWeek ?? homeDate)}>
              {firstWeek ? 'Найраніший доступний тиждень' : homeWeekLabel(today, homeDate, 'До поточного тижня')}
            </Button>
          }
        />
      );
    } else if (query.isError) {
      const missing = isApiError(query.error) && query.error.isNotFound;
      content = (
        <ErrorState
          error={query.error}
          title={missing ? 'Розклад не знайдено' : undefined}
          description={missing ? `Сервер не знає розкладу «${ownerLabel}». Можливо, посилання застаріло.` : undefined}
          onRetry={() => void query.refetch()}
          retrying={query.isFetching}
        />
      );
    } else {
      content = <ScheduleSkeleton view={view} />;
    }
  } else if (withoutLessons(schedule) && !placeholder) {
    const noStudy = schedule.days.every((d) => !d.studyDay);
    // причина з календаря важливіша за загальну здогадку: спершу блоки (практика, НС — «{Вид}: назва, ауд.» з
    // керівниками), далі решта приміток дня без їхніх назв (канікули)
    const blocks = weekBlocks(schedule, perspective);
    const notes = noLessonsReasons(schedule.days, perspective, { supervisors: true });
    // у поданні «День» — про день, а не про тиждень
    const when = view === 'day' ? (date === today ? 'Сьогодні' : 'Цього дня') : weekPhrase(today, week);
    content = (
      <EmptyState
        title={noStudy ? `${when} занять немає` : `У ${ownerLabel} ${when.charAt(0).toLocaleLowerCase('uk')}${when.slice(1)} пар немає`}
        description={
          notes.length > 0
            ? `${asSentence(notes.join('; '))}${backOn ? ` Заняття з ${formatDayMonth(backOn)}.` : ''} Розклад на інші ${view === 'day' ? 'дні' : 'тижні'} відкривається стрілками або календарем.`
            : noStudy
              ? 'Це канікули або дні поза семестром. Розклад на інші тижні відкривається стрілками або календарем.'
              : 'Можливо, практика чи зміни в розкладі. Перевірте інший тиждень або сторінку замін.'
        }
        action={
          // блок закінчиться — один дотик до дня, коли пари повернуться (стрілками це кілька тижнів гортання);
          // «До цього тижня» вже стоїть під перемикачем тижня, тож другої такої кнопки тут не треба — і доки день
          // повернення невідомий, теж: інакше кнопка міняла б призначення під пальцем
          backOn ? (
            <Button variant="secondary" onClick={() => jumpTo(backOn)}>
              {`До ${formatDayMonth(backOn)}`}
            </Button>
          ) : (perspective !== 'group' || blocks.length === 0) && (homeDate < week.from || homeDate > week.to) ? (
            <Button variant="secondary" onClick={() => jumpTo(homeDate)}>
              {homeWeekLabel(today, homeDate, 'До поточного тижня')}
            </Button>
          ) : undefined
        }
      />
    );
  } else if (view === 'day') {
    // пар цього дня немає — про це вже каже список («Цього дня пар немає.»), тож рядок стану не повторює його
    const live = Boolean(day && day.studyDay && day.date === today && slots && slots.length > 0 && activePairs(day).length > 0);
    // на сторінці розкладу головне — код групи, тож стан дня — один тихий рядок на всіх ширинах;
    // великий відлік лишається для головної та «Дзвінків»
    content = (
      <div className="grid items-start gap-x-6 gap-y-5 lg:grid-cols-[minmax(0,1fr)_17rem]">
        <div ref={weekRegion} className="flex min-w-0 flex-col gap-3">
          {live && day && slots ? <NowIndicator variant="inline" bells={slots} lessonPairs={activePairs(day)} date={day.date} /> : null}
          {day ? (
            <DayList className={DAY_PANEL} day={day} bells={slots} perspective={perspective} today={today} showHeader={false} arrived={arrived} />
          ) : (
            <ScheduleSkeleton view="day" />
          )}
        </div>
        {slots && slots.length > 0 ? (
          <section aria-labelledby="day-bells-heading" className="hidden flex-col gap-3 rounded-panel bg-sunken p-5 lg:flex">
            <h2 id="day-bells-heading" className="font-display text-body font-semibold text-primary">
              Дзвінки цього дня
            </h2>
            <BellsCompact slots={slots} live={date === today} showBreaks={false} />
          </section>
        ) : null}
      </div>
    );
  } else {
    content = (
      <div className="flex flex-col gap-3">
        {liveDate && weekLiveSlots ? <NowIndicator variant="inline" bells={weekLiveSlots} lessonPairs={todayPairs} date={liveDate} /> : null}
        <div ref={weekRegion}>
          {wide ? (
            <WeekGrid
              className="[&_tr>*+*]:border-s [&_tr>*+*]:border-separator"
              schedule={schedule}
              perspective={perspective}
              today={today}
              stickyTop="var(--header-height)"
              arrived={arrived}
              bells={weekBells}
            />
          ) : (
            <div className="flex flex-col gap-4">
              {schedule.days.map((d) => (
                <DayList
                  className={DAY_PANEL}
                  key={d.date}
                  day={d}
                  bells={weekBells?.get(d.weekday)}
                  perspective={perspective}
                  today={today}
                  arrived={arrived}
                />
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  return (
    <section aria-label={`Розклад: ${ownerLabel}`} className="flex flex-col gap-4">
      {toolbar ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <ScheduleControls params={params} />
          <ChangesNote items={changes} view={view} today={today} date={date} weekRegion={weekRegion} onOpenDay={openDay} currentWeek={isThisWeek(today, week)} className="lg:ms-auto" />
        </div>
      ) : null}

      {phone && !toolbar ? <PhoneWeekBar params={params} onJump={jumpTo} /> : null}

      {view === 'day' ? (
        <WeekDayTabs
          weekStart={week.from}
          days={placeholder ? undefined : schedule?.days}
          value={date}
          today={today}
          onChange={setDate}
        />
      ) : null}

      {showSavedNote ? (
        <SavedCopyNote online={online} onRefresh={() => void query.refetch()}>
          Показано {savedWhat} — заміни могли змінитися.
        </SavedCopyNote>
      ) : null}

      {showSavedNote ? null : <StaleNote queries={[query]} what="розклад" />}

      <div
        ref={contentRef}
        tabIndex={-1}
        aria-busy={(placeholder && !unavailableOffline) || undefined}
        className={cn(
          'rounded-panel transition-opacity duration-150 focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-focus',
          placeholder && !unavailableOffline && 'opacity-60',
        )}
      >
        <div ref={enterRef}>
          <GridNamesProvider days={schedule?.days}>{content}</GridNamesProvider>
        </div>
      </div>
    </section>
  );
}
