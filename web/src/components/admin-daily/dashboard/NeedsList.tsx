import { ChevronRight, CircleCheck, Clock } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useBells } from '@/api/meta';
import type { ChangeDto, DashboardAlert, IsoDate } from '@/api/types';
import { LoadingRegion, Skeleton } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { cn } from '@/lib/cn';
import { changeTimes } from '@/lib/change-pairs';
import { timeToMinutes } from '@/lib/date';
import { countLabel, durationLabel, plural } from '@/lib/labels';
import { useUnreachedTeachers } from '../changes/useTeacherReply';
import { changePlace } from '../format';
import { changeHref, distinctLessons, isWaiting, LESSON_STATE, lessonHref, lessonIsOver, overdueOutside, pendingInfo, pendingNeedsAttention, type LessonEntry } from '../model';
import { StateText } from '../StateBadge';
import { useTeacherLabel } from '../useTeacherLabel';

const MAX_PAIRS = 6;

/** Ці сповіщення сервера вже видно рядками пар нижче чи в `outside` (з посиланням на саму зміну) — двічі не кажемо. */
const COVERED_BY_PAIRS = new Set(['UNCOVERED_LESSONS', 'DECLINED', 'SUBSTITUTE_ABSENT']);

const CHANGE_FORMS = ['заміна', 'заміни', 'замін'] as const;

/**
 * Сповіщення PENDING_OVERDUE поруч із рядками пар. Core рахує всі прострочені прохання дати, а рядки показують
 * лише пари відсутніх (до шести, і ще не минулі). Тож: усі прострочені вже видно рядками — сповіщення зайве;
 * частину — коротко «Ще 1 заміна…» про решту; жодної чи зміни невідомі — речення сервера як є.
 */
function overdueAlert(alert: DashboardAlert, counts: { overdue: number; outside: number } | null): DashboardAlert | null {
  if (!counts || counts.overdue === 0) return alert;
  if (counts.outside === 0) return null;
  if (counts.outside === counts.overdue) return alert;
  const waits = plural(counts.outside, ['чекає', 'чекають', 'чекають']);
  return { ...alert, message: `Ще ${countLabel(counts.outside, CHANGE_FORMS)} понад строк ${waits} підтвердження` };
}

const SEVERITY_DOT: Record<DashboardAlert['severity'], string> = {
  ERROR: 'bg-[var(--fill-cancel)]',
  WARN: 'bg-[var(--fill-change)]',
  INFO: 'border-[1.5px] border-[var(--fill-muted)] bg-transparent',
};

// Extend the hover surface beyond the text without moving the row.
const ROW =
  'group/row grid min-h-16 items-center gap-x-2 rounded-control px-3 py-2.5 transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-focus sm:gap-x-3 sm:py-3';

// Only link rows react: hover tints the row, a press darkens it one step (no movement), like every list row.
const ROW_LINK = 'hover-fine:bg-hover active:bg-active';

/**
 * Стрілка «перейти»: на дотику видно завжди; мишею — проступає й підʼїжджає на 4 px лише під наведенням чи фокусом,
 * щоб у спокої список не був парканом із шевронів.
 */
const ARROW =
  'size-4 text-muted rtl:rotate-180 transition-[opacity,translate] duration-200 ease-out motion-reduce:transition-none pointer-fine:opacity-0 pointer-fine:-translate-x-1 pointer-fine:group-hover/row:translate-x-0 pointer-fine:group-hover/row:opacity-100 group-focus-visible/row:translate-x-0 group-focus-visible/row:opacity-100';

function Row({ to, children, className }: { to: string | null; children: ReactNode; className?: string }) {
  if (!to) return <div className={cn(ROW, className)}>{children}</div>;
  return (
    <Link to={to} className={cn(ROW, ROW_LINK, className)}>
      {children}
    </Link>
  );
}

interface NeedsListProps {
  confirmed?: number;
  entries: readonly LessonEntry[];
  alerts: readonly DashboardAlert[];
  date: IsoDate;
  /** Пари відомі (робочий простір завантажився): тоді сповіщення про них не дублюємо. Без них немає і спокійного речення. */
  pairsKnown: boolean;
  /** Зміни поза списком пар, що лишилися без викладача: замінник відсутній або відмовився. */
  outside?: readonly DashboardAlert[];
  /** Зміни поза списком пар, що чекають відповіді викладача (`waitingOutside`): рядок веде на саму зміну. */
  waiting?: readonly ChangeDto[];
  /** Речення, коли рішень не потрібно. */
  calm: ReactNode;
  /** Зламані сервіси (бот, генератор) — лише коли щось не так, рядками після сповіщень сервера. */
  serviceAlerts?: readonly DashboardAlert[];
  /**
   * Усі зміни дати (і окремі, без відсутності): чи прострочені прохання вже видно рядками. Без них (не
   * завантажились) сповіщення сервера про прострочені показуємо як є.
   */
  changes?: readonly ChangeDto[];
  /** Пари щойно доданого відсутнього ще в дорозі: показане лишається, а «нічого не потрібно» казати зарано. */
  pending?: boolean;
}

/**
 * Один рядок висотою спокійного речення (py-1 + рядок 24 px): здебільшого тут саме воно, тож три високі смуги не
 * схлопуються в один рядок, коли дані приїдуть.
 */
export function NeedsLoading() {
  return (
    <LoadingRegion label="Завантажуємо, що потребує рішення…" className="flex h-8 items-center">
      <Skeleton className="h-4 w-3/4 max-w-md" />
    </LoadingRegion>
  );
}

/** List time-sensitive lessons first. General alerts have their own section below the lesson shortcuts. */
export function NeedsList({ entries, alerts, date, pairsKnown, calm, confirmed, outside = [], waiting = [], serviceAlerts = [], changes, pending = false }: NeedsListProps) {
  const { clock, now } = useNow();
  const name = useTeacherLabel();
  const today = clock.date === date;
  const lessons = distinctLessons(entries);
  const asked = lessons.filter((entry) => entry.state === 'pending' && !lessonIsOver(entry.item.date, entry.item.lesson.endsAt, now));
  // кінець пари — як у «Замінах»: про минулу вже не дзвонять і відповіді не чекають
  const bells = useBells(waiting.length > 0 ? date : null);
  const isOver = (change: ChangeDto) => lessonIsOver(change.date, changeTimes(change, bells.data?.slots).endsAt, now);
  const isUnreached = useUnreachedTeachers(
    [...asked.map((entry) => entry.change), ...waiting.filter((change) => !isOver(change))].flatMap((change) => change?.new.teacher?.id ?? []),
  );
  // пара, що чекає відповіді, — теж сюди, коли строк близько: змовчить викладач — група без викладача.
  // Прохання не дійшло — одразу: відповіді не буде, скільки не чекай
  const open = lessons
    .filter(
      (entry) =>
        LESSON_STATE[entry.state].needsAction || pendingNeedsAttention(entry, now) || (asked.includes(entry) && isUnreached(entry.change?.new.teacher?.id)),
    )
    // без профілю дзвінків часу немає — тоді впорядковуємо за номером пари
    .sort((a, b) => a.item.lesson.pair - b.item.lesson.pair || a.item.lesson.group.code.localeCompare(b.item.lesson.group.code, 'uk'));
  const shown = open.slice(0, MAX_PAIRS);
  const shownChanges = new Set([...shown.flatMap((entry) => (entry.change ? [entry.change.id] : [])), ...waiting.map((change) => change.id)]);
  const overdue = pairsKnown && changes ? overdueOutside(changes, date, shownChanges, now) : null;
  /** Скільки ще чекати відповіді; прохання до викладача не дійшло — відповіді не буде, треба дзвонити. */
  const answerLabel = (change: ChangeDto) =>
    isUnreached(change.new.teacher?.id) ? 'потрібен дзвінок' : (pendingInfo(change.confirmDeadline, now.getTime())?.label ?? null);
  const waitingAlert = (change: ChangeDto): DashboardAlert => {
    // пари вже немає — строк відповіді нікого не підганяє
    const label = isOver(change) ? null : answerLabel(change);
    return {
      kind: 'PENDING_OVERDUE',
      severity: 'WARN',
      message: `Чекає відповіді: ${change.new.teacher ? `${name(change.new.teacher)}, ` : ''}${changePlace(change)}${label ? `\u00a0· ${label}` : ''}`,
      link: changeHref(change),
    };
  };
  const rest = [
    ...(pairsKnown ? [...outside, ...waiting.map(waitingAlert)] : []),
    ...alerts.flatMap((alert) => {
      if (pairsKnown && COVERED_BY_PAIRS.has(alert.kind)) return [];
      const shownAlert = alert.kind === 'PENDING_OVERDUE' ? overdueAlert(alert, overdue) : alert;
      return shownAlert ? [shownAlert] : [];
    }),
    ...serviceAlerts,
  ];

  if (open.length === 0 && rest.length === 0) {
    if (pending) return <NeedsLoading />;
    // що не завантажилось, каже рядок помилки сторінки; тут — лише що висновку про день немає
    if (!pairsKnown) {
      return <p className="py-1 text-body text-secondary">Поки невідомо, чи потрібні заміни: не всі дані завантажилися.</p>;
    }
    // рішення є, та викладач ще не відповів: не зелена галочка, а годинник і дорога до самої пари
    const unanswered = lessons.filter((entry) => isWaiting(entry.state));
    const [first] = unanswered;
    if (first) {
      return (
        <div className="-mx-3">
          <Row to={unanswered.length === 1 ? lessonHref(first) : `/admin/changes?date=${date}`} className="min-h-11 grid-cols-[minmax(0,1fr)_auto] py-2 sm:py-2">
            <span className="flex min-w-0 items-start gap-2 text-body font-[550] text-primary">
              <Clock aria-hidden="true" className="mt-1 size-4 shrink-0 text-change" />
              <span className="min-w-0">{calm}</span>
            </span>
            <ChevronRight aria-hidden="true" className={ARROW} />
          </Row>
        </div>
      );
    }
    // добра новина — повним реченням у кольорі тексту з галочкою, а не сірою приміткою
    return (
      <p className="flex items-start gap-2 py-1 text-body font-[550] text-primary">
        <CircleCheck aria-hidden="true" className="mt-1 size-4 shrink-0 text-add" />
        <span>{calm}</span>
      </p>
    );
  }

  return (
    <div className="-mx-3 flex flex-col gap-1">
      <ul className="flex flex-col gap-1 empty:hidden">
        {shown.map((entry) => {
          const { lesson } = entry.item;
          const minutes = lesson.startsAt ? timeToMinutes(lesson.startsAt) - clock.minutes : null;
          const started = today && minutes !== null && minutes <= 0;
          const over = started && lesson.endsAt !== null && timeToMinutes(lesson.endsAt) <= clock.minutes;
          // у пари, що чекає відповіді, головне — строк відповіді; час пари вже стоїть ліворуч, двох «за 50 хв» не треба
          const answer = entry.state === 'pending' && entry.change ? answerLabel(entry.change) : null;
          const timing =
            entry.state === 'pending' || !today || minutes === null ? null : over ? 'уже минула' : started ? 'вже йде' : `за ${durationLabel(minutes)}`;
          return (
            <li key={`${entry.item.date}-${lesson.id}`}>
              <Row to={lessonHref(entry)} className="grid-cols-[3rem_minmax(0,1fr)_auto] sm:grid-cols-[3.25rem_minmax(0,1fr)_auto]">
                <span className="flex flex-col">
                  {lesson.startsAt ? <span className="font-display text-body font-semibold text-primary figures">{lesson.startsAt}</span> : null}
                  <span className={lesson.startsAt ? 'text-caption text-secondary' : 'text-ui font-semibold text-primary'}>{lesson.pair} пара</span>
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  {/* головне в рядку — яка група й що в неї зависло: на крок більше й жирніше за решту */}
                  <span className="wrap-anywhere text-cell font-[650] text-primary">
                    <span className="font-display font-semibold tracking-[0.01em]">{lesson.group.code}</span> · {lesson.discipline.shortName}
                    <span className="text-ui font-[500] text-secondary"> · {name(entry.absence.teacher)}</span>
                  </span>
                  <StateText state={entry.state} className={entry.state === 'pending' ? 'text-change' : undefined}>
                    {entry.state === 'declined'
                      ? 'Відмова'
                      : entry.state === 'pending'
                        ? answer ? (
                            // строк переноситься цілим: «прострочено 1 дн 23 год», а не «…1 дн» / «23 год»
                            <>
                              Чекає відповіді · <span className="whitespace-nowrap">{answer}</span>
                            </>
                          ) : 'Чекає відповіді'
                        : entry.state === 'uncovered' ? 'Потрібне рішення' : LESSON_STATE[entry.state].label}
                    {/* коли — одразу після слова стану, а не в далекій правій колонці; на вузькому переноситься цілим */}
                    {timing ? (
                      <span className={cn('inline-block whitespace-nowrap', started && !over ? 'font-semibold text-cancel' : 'font-normal text-muted')}>
                        &nbsp;· {timing}
                      </span>
                    ) : null}
                  </StateText>
                </span>
                <ChevronRight aria-hidden="true" className={ARROW} />
              </Row>
            </li>
          );
        })}
      </ul>
      {open.length > MAX_PAIRS ? (
        <Link
          to={`/admin/changes?date=${date}`}
          className="self-start rounded-control px-3 py-2 text-ui font-semibold text-accent underline-offset-4 transition-colors duration-150 hover-fine:underline active:bg-active focus-visible:outline-2 focus-visible:outline-focus"
        >
          Ще {open.length - MAX_PAIRS} — до замін
        </Link>
      ) : null}
      {rest.length ? (
        <ul aria-label="Інші повідомлення" className={cn('mx-3', open.length > 0 && 'mt-2 border-t border-separator pt-2')}>
          {rest.map((alert, index) => (
            <li key={`${alert.kind}-${index}`} className="-mx-3">
              <Row to={alert.link} className="min-h-11 grid-cols-[minmax(0,1fr)_auto] py-2 sm:py-2">
                <span className="flex min-w-0 items-start gap-2.5 text-ui text-primary">
                  <span aria-hidden="true" className={cn('mt-[calc(0.5lh-4px)] size-2 shrink-0 rounded-full', SEVERITY_DOT[alert.severity])} />
                  <span className="min-w-0">{alert.kind === 'ORDER_NOT_PUBLISHED' && confirmed && confirmed > 0
                    ? `Не опубліковано ${countLabel(confirmed, ['підтверджену зміну', 'підтверджені зміни', 'підтверджених змін'])}`
                    : alert.message}</span>
                </span>
                {alert.link ? <ChevronRight aria-hidden="true" className={ARROW} /> : null}
              </Row>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
