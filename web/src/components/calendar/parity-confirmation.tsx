import type { CalendarPeriod, CalendarWeek } from '@/api/calendar';
import type { IsoDate } from '@/api/types';
import { addDays, compareIsoDates, formatDateRange, isoWeekday, parseIsoDate } from '@/lib/date';
import { modCombo } from '@/lib/keys';
import { MONTHS_GENITIVE, PARITY_LABEL, WEEKDAY_SHORT } from '@/lib/labels';
import { weekOrdinal } from '@/lib/ordinal';
import type { ConfirmOptions } from '@/stores/confirm';
import { compactAudience, periodWhat, type GroupsByCourse } from './semester-gantt';

type ParityWeek = Pick<CalendarWeek, 'weekNumber' | 'weekStart' | 'weekEnd' | 'parity' | 'computedParity'> & { overridden?: boolean };

const weekdayWord = (iso: IsoDate) => (WEEKDAY_SHORT[isoWeekday(iso)] ?? '').toLocaleLowerCase('uk');
const monthOf = (iso: IsoDate) => MONTHS_GENITIVE[parseIsoDate(iso).month - 1] ?? '';

/** Нерозривний пробіл між числом і місяцем, як у `formatDayMonth`. */
const NBSP = String.fromCharCode(0xa0);

/** «пт 4 грудня», «чт 3 і пт 4 грудня», «ср 2 – пт 4 грудня», «ср 30 вересня – пт 2 жовтня». */
function daysPhrase(days: readonly IsoDate[]): string {
  const first = days[0] as IsoDate;
  const last = days.at(-1) as IsoDate;
  const day = (iso: IsoDate) => `${weekdayWord(iso)} ${parseIsoDate(iso).day}`;
  if (days.length === 1) return `${day(first)}${NBSP}${monthOf(first)}`;
  const joiner = days.length === 2 ? ' і ' : ' – ';
  return monthOf(first) === monthOf(last)
    ? `${day(first)}${joiner}${day(last)}${NBSP}${monthOf(last)}`
    : `${day(first)}${NBSP}${monthOf(first)}${joiner}${day(last)}${NBSP}${monthOf(last)}`;
}

function weekdaysBetween(from: IsoDate, to: IsoDate): IsoDate[] {
  const out: IsoDate[] = [];
  for (let day = from; compareIsoDates(day, to) <= 0; day = addDays(day, 1)) if (isoWeekday(day) <= 5) out.push(day);
  return out;
}

/**
 * Зміст підтвердження: «було → стане», які дні розклад перебудує, які періоди цього тижня (вони не зміняться)
 * і як повернути. Календар перебудовує розклад від сьогодні (DOMAIN, «Dated lessons keep following the
 * calendar»), тож дні, що минули, лишаються як були.
 */
export function parityConfirmationLines(
  week: ParityWeek,
  today: IsoDate,
  periods: readonly CalendarPeriod[] = [],
  groupsByCourse: GroupsByCourse = new Map(),
): { change: string; lines: string[] } {
  const next = week.parity === 'NUMERATOR' ? 'DENOMINATOR' : 'NUMERATOR';
  const back = next === week.computedParity;
  const now = `${PARITY_LABEL[week.parity]} (${week.overridden || week.parity !== week.computedParity ? 'вручну' : 'за чергуванням'})`;
  const change = `Зараз: ${now} → стане: ${PARITY_LABEL[next]} (${back ? 'за чергуванням' : 'вручну'})`;

  const swap = `пари «${PARITY_LABEL[week.parity]}» зникнуть, а «${PARITY_LABEL[next]}» зʼявляться`;
  let effect: string;
  if (compareIsoDates(today, week.weekEnd) > 0) {
    effect = 'Тиждень уже минув: розклад цих днів не зміниться, лише позначка тижня в календарі.';
  } else if (compareIsoDates(today, week.weekStart) <= 0) {
    effect = `Перебудується розклад усіх груп на ${formatDateRange(week.weekStart, week.weekEnd)}: ${swap}. Студенти й викладачі побачать це одразу.`;
  } else {
    const left = weekdaysBetween(today, week.weekEnd);
    const gone = weekdaysBetween(week.weekStart, addDays(today, -1));
    const goneText =
      gone.length === 0 ? '' : gone.length === 1 ? `; ${weekdayWord(gone[0] as IsoDate)} уже минув` : `; ${weekdayWord(gone[0] as IsoDate)}–${weekdayWord(gone.at(-1) as IsoDate)} уже минули`;
    effect = `Перебудується розклад усіх груп на ${daysPhrase(left)}${goneText}: ${swap}.`;
  }

  const during = periods.filter((p) => compareIsoDates(p.startsOn, week.weekEnd) <= 0 && compareIsoDates(p.endsOn, week.weekStart) >= 0);
  const items = during.map((p) => `${periodWhat(p)} (${compactAudience(p, groupsByCourse)})`);
  const shown = items.length > 3 ? `${items.slice(0, 3).join(', ')} та ще ${items.length - 3}` : items.join(', ');

  return {
    change,
    lines: [effect, ...(during.length > 0 ? [`Періоди цього тижня не зміняться: ${shown}.`] : []), `Повернути — ${modCombo('Z')} або з журналу дій.`],
  };
}

/** Підтвердження зміни парності тижня: що станеться з розкладом і як повернути. */
export function parityConfirmation(
  week: ParityWeek,
  today: IsoDate,
  periods: readonly CalendarPeriod[] = [],
  groupsByCourse: GroupsByCourse = new Map(),
): ConfirmOptions {
  const next = week.parity === 'NUMERATOR' ? 'DENOMINATOR' : 'NUMERATOR';
  const back = next === week.computedParity;
  const { change, lines } = parityConfirmationLines(week, today, periods, groupsByCourse);
  return {
    title: back ? `Повернути ${weekOrdinal(week.weekNumber)} до чергування?` : `Зробити ${weekOrdinal(week.weekNumber)} ${PARITY_LABEL[next]}ом?`,
    // опис діалогу — усередині <p>, тож лише фразовий вміст: рядки — блочні span
    description: (
      <span className="flex flex-col gap-2">
        <span className="font-[550] text-primary">{change}</span>
        {lines.map((line) => (
          <span key={line}>{line}</span>
        ))}
      </span>
    ),
    confirmLabel: back ? 'Повернути до чергування' : `Зробити ${PARITY_LABEL[next]}ом`,
    cancelLabel: 'Не змінювати',
  };
}

/** Назва дії меню: «Зробити знаменником…» або, для зміненого вручну, «Повернути до чергування (чисельник)…». */
export function parityActionLabel(week: Pick<CalendarWeek, 'parity' | 'computedParity'>): string {
  const next = week.parity === 'NUMERATOR' ? 'DENOMINATOR' : 'NUMERATOR';
  return next === week.computedParity ? `Повернути до чергування (${PARITY_LABEL[next]})…` : `Зробити ${PARITY_LABEL[next]}ом…`;
}
