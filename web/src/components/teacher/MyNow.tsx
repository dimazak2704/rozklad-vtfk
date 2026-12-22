import { useMemo } from 'react';
import { useBells } from '@/api/meta';
import { useMyAbsences, useMyChanges, useMySchedule } from '@/api/me';
import type { AbsenceDto, BellSlotDto, DayDto, IsoDate } from '@/api/types';
import { studyWeek } from '@/components/public/schedule/schedule-params';
import { activePairs } from '@/components/public/schedule/schedule-utils';
import { NowIndicator } from '@/components/schedule';
import { Skeleton } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { changeTimeText } from '@/lib/change-pairs';
import { cn } from '@/lib/cn';
import { addDays, formatWeekdayDate, isWeekend } from '@/lib/date';
import {
  absentPairsSentence,
  assignmentPairs,
  assignmentPhrase,
  confirmedAssignments,
  isAbsentAt,
  laterRequestSentence,
  lessonPhrase,
  nextDaySentence,
  nextOwnDay,
  nextRequest,
  ownLessons,
  pendingRequests,
  requestPhrase,
  withRequest,
  withoutAbsentLessons,
  withoutTakenLessons,
} from './my-day';
import { useAssignedScheduleState } from './useAssignedSchedule';

const NO_ABSENCES: readonly AbsenceDto[] = [];

/**
 * Висота «зараз» до lg, де запити стоять під ним: заготовка рівно така, а готова картка — не нижча, хоч би який
 * стан дня (пара, перед парами, після пар, вихідний). Інакше картка, що зʼявилася, підтягувала запити на заміну
 * вгору на 40–120 px просто під пальцем. Від lg запити праворуч, і висота нічого не зсуває.
 */
const NOW_HEIGHT = 'max-lg:min-h-[18.5rem]';
/** Зайва висота йде небу над картиною, а не порожній смузі під доріжкою дня. */
const NOW_FILL = '[&>.day-summary]:grow';

/**
 * Місце під «зараз», поки воно вантажиться: тієї ж висоти, що й готовий блок, щоб запити на заміну під ним
 * не зсувалися під пальцем. teacher-clock — щоб на широкому екрані сітка кабінету одразу мала дві колонки.
 */
export function MyNowPlaceholder() {
  return <Skeleton className="teacher-clock h-[18.5rem] w-full rounded-hero lg:h-[23rem]" />;
}

interface MyNowProps {
  teacherId: string;
  today: IsoDate;
  /** Дні поточного тижня викладача з опублікованого розкладу; підтверджені заміни MyNow додає сам. */
  days: readonly DayDto[];
  /** Дзвінки на сьогодні; у вихідний — порожньо. */
  bells: readonly BellSlotDto[];
}

/**
 * Коли пар сьогодні вже (чи зовсім) немає: та сама картка з фасадом коледжу, що й під час пар, — заголовок
 * і наступний факт, без порожньої доріжки з сірих смуг. Сторінка не «стрибає» між станами.
 */
function DayDone({ title, dateLine, next }: { title: string; dateLine: string; next: string | null }) {
  return (
    <section aria-label="Стан навчального дня" className={cn('campus teacher-clock flex min-w-0 flex-col', NOW_HEIGHT, NOW_FILL)}>
      <div className="day-summary flex flex-col gap-2">
        <p className="text-secondary">{dateLine}</p>
        <div className="day-status flex min-w-0 flex-col gap-1.5">
          <p className="day-title font-display font-semibold tracking-[-0.025em] text-balance text-primary">{title}</p>
          {next ? <p className="text-ui text-secondary md:text-body">{next}</p> : null}
        </div>
      </div>
    </section>
  );
}

/** Початок речення «що я веду» за станом дня. */
function focusLead(kind: 'in-pair' | 'break' | 'before-day'): string {
  if (kind === 'in-pair') return 'Зараз у вас ';
  if (kind === 'break') return 'Далі у вас ';
  return 'У вас ';
}

/**
 * «Зараз» для викладача: відлік до дзвінка, доріжка його власних пар (разом із підтвердженими замінами, яких
 * ще немає в опублікованому розкладі) і одне речення про те, що він веде зараз або далі. Єдине, що рухається на сторінці. Після останньої пари й у дні без пар — що буде далі:
 * перша пара наступного дня з парами (за потреби дивимося й наступний тиждень) і запит на заміну, якщо він
 * чекає відповіді раніше: його пари ще немає в розкладі, а «Завтра пар немає» поруч із ним заплутує.
 * Пари, на які я повідомив відсутність, — не мої: відлік до них не веде, а речення каже, що їх вирішує диспетчер.
 */
export function MyNow({ teacherId, today, days: published, bells }: MyNowProps) {
  // мої чинні відсутності (той самий кеш, що й на сторінці відсутностей)
  const absences = useMyAbsences();
  const absent = absences.data ?? NO_ABSENCES;
  const days = useMemo(() => withoutAbsentLessons(published, absent, teacherId), [published, absent, teacherId]);
  // мої пари сьогодні, які за мене вирішує диспетчер
  const absentPairs = useMemo(
    () => ownLessons(published.find((d) => d.date === today), teacherId).filter((lesson) => isAbsentAt(absent, today, lesson.pair)).map((lesson) => lesson.pair),
    [published, absent, today, teacherId],
  );
  const day = days.find((d) => d.date === today);
  // той самий кеш, що й у списку запитів нижче: окремого запиту до сервера немає
  const changes = useMyChanges();
  // підтверджена заміна сьогодні — теж моя пара, хоч розпорядження ще не опубліковане
  const assignments = useMemo(() => confirmedAssignments(changes.data ?? [], today), [changes.data, today]);
  // пара, яку вже забрала підтверджена заміна (блок у тієї ж групи), — не моя, як і в сітці нижче
  const lessons = useMemo(() => withoutTakenLessons(ownLessons(day, teacherId), assignments), [day, teacherId, assignments]);
  // запит на пізнішу пару сьогодні, що чекає відповіді, — теж пара, яку я, можливо, вестиму: поки вона попереду,
  // день не «скінчився». Пару, що вже минула, не рахуємо — годинник без дзвінків, щоб не залежати від `pairs`.
  const { clock: wall } = useNow();
  const requests = useMemo(
    () => pendingRequests(changes.data ?? [], today, { bells, minutes: wall.minutes }),
    [changes.data, today, bells, wall.minutes],
  );
  const pairs = useMemo(
    () =>
      [...new Set([...activePairs(day ? { ...day, lessons } : undefined), ...assignmentPairs(assignments), ...assignmentPairs(requests)])].sort(
        (a, b) => a - b,
      ),
    [day, lessons, assignments, requests],
  );
  const onlyPairs = useMemo(() => new Set(pairs), [pairs]);
  const { status, clock } = useNow(bells, { date: today, onlyPairs });

  const done = status === null || status.kind === 'after-day' || status.kind === 'no-classes';
  // «що далі» — за тим самим розкладом, що й сітка нижче: разом із підтвердженими, ще не опублікованими замінами.
  // Сьогоднішній день беремо з опублікованого розкладу вище: заміни сьогодні фраза «зараз» називає окремо, без повтору.
  const week = useMemo(() => ({ days: [...days] }), [days]);
  const merged = useAssignedScheduleState(week);
  const weekDays = merged.data?.days ?? days;
  const thisWeek = done ? nextDaySentence(weekDays, today, teacherId) : null;
  // у цьому тижні моїх пар більше немає — перша пара наступного тижня
  const nextWeek = studyWeek(addDays(studyWeek(today).from, 7));
  const later = useMySchedule(nextWeek.from, nextWeek.to, { enabled: done && !merged.pending && thisWeek === null });
  const laterMerged = useAssignedScheduleState(later.data && !later.isPlaceholderData ? later.data : undefined);
  const request = done && changes.data ? nextRequest(changes.data, today, { bells, minutes: clock.minutes }) : null;
  const requestBells = useBells(request?.date);
  const requestTime = request ? changeTimeText(request, requestBells.data?.slots) : null;

  // доки не знаємо моїх відсутностей, нічого не кажемо: відлік до пари, якої я не веду, потім зник би
  if (absences.isPending) return <MyNowPlaceholder />;
  // доки не знаємо моїх замін (і дзвінків до них), не кажемо «пар немає»: підтверджена заміна це речення спростувала б
  if (done && (changes.isPending || merged.pending)) return <MyNowPlaceholder />;
  const absentNote = absentPairs.length > 0 ? absentPairsSentence(absentPairs) : null;

  if (done) {
    // відсутність може тривати й наступного тижня: його пари теж без тих, що за мене вирішує диспетчер
    const laterDays = laterMerged.data && !laterMerged.pending ? withoutAbsentLessons(laterMerged.data.days, absent, teacherId) : null;
    const own =
      thisWeek ?? (laterDays ? (nextDaySentence(laterDays, today, teacherId) ?? 'Наступного тижня пар у вас немає.') : null);
    const ownDay = nextOwnDay(weekDays, today, teacherId) ?? (laterDays ? nextOwnDay(laterDays, today, teacherId) : null);
    // поки наступний тиждень вантажиться, речення немає зовсім: запит до нього не чіпляємо, щоб текст не «стрибав»
    const next = own === null ? null : withRequest(own, request, today, ownDay?.day.date ?? null, requestTime);
    if (absentNote && status?.kind !== 'after-day') {
      // усі мої сьогоднішні пари припали на відсутність
      const covered = absentPairs.length === 1 ? 'Що буде з вашою парою, вирішить диспетчер.' : 'Що буде з вашими парами, вирішить диспетчер.';
      return <DayDone title="Сьогодні ви відсутні" dateLine={formatWeekdayDate(today)} next={next ? `${covered} ${next}` : covered} />;
    }
    const title = status?.kind === 'after-day' ? 'На сьогодні все' : isWeekend(today) ? 'Сьогодні вихідний' : 'Сьогодні пар немає';
    return <DayDone title={title} dateLine={formatWeekdayDate(today)} next={absentNote && next ? `${absentNote} ${next}` : (absentNote ?? next)} />;
  }

  // що саме веду зараз або веду наступним: без цього відлік не каже, куди йти
  const focusPair = status.kind === 'in-pair' ? status.current.pair : status.next.pair;
  const focus = [
    ...lessons.filter((lesson) => lesson.pair === focusPair).map(lessonPhrase),
    ...assignments.filter((c) => c.pairFrom <= focusPair && focusPair <= c.pairTo).map((c) => assignmentPhrase(c, teacherId)),
    ...requests.filter((c) => c.pairFrom <= focusPair && focusPair <= c.pairTo).map((c) => requestPhrase(c, teacherId)),
  ];
  // запит на пару після тієї, про яку речення: відлік уже веде до неї, тож кажемо, що це за пара
  const laterRequest = requests.find((c) => c.pairFrom > focusPair);
  const lead = focusLead(status.kind);
  const aside =
    focus.length > 0 || laterRequest || absentNote ? (
      <>
        {focus.length > 0 ? (
          <>
            {lead}
            <span className="font-[650] text-primary">{focus.join('; ')}</span>
            {laterRequest || absentNote ? '. ' : null}
          </>
        ) : null}
        {laterRequest ? laterRequestSentence(laterRequest) : null}
        {laterRequest && absentNote ? ' ' : null}
        {absentNote}
      </>
    ) : null;

  return (
    <NowIndicator
      variant="hero"
      // герой з фасадом коледжу, як на головній: картина збоку (широко) чи знизу (телефон, поруч із запитами)
      className={cn('campus teacher-clock min-w-0', NOW_HEIGHT, NOW_FILL)}
      bells={bells}
      lessonPairs={pairs}
      date={today}
      dateLine={formatWeekdayDate(today)}
      aside={aside}
    />
  );
}
