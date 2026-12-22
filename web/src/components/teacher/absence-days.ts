import type { AbsenceDto, DayDto, IsoDate } from '@/api/types';
import { addDays, compareIsoDates, formatDateRange, formatWeekdayDate, isWeekend } from '@/lib/date';
import { countLabel } from '@/lib/labels';

/**
 * Обрані дні відсутності. `awaitingEnd` — обрано лише перший день, наступний клік на пізнішому дні його завершить.
 * Поки кінця немає, діапазон — один день: форму можна надіслати й так.
 */
export interface DaySelection {
  from: IsoDate;
  to: IsoDate;
  awaitingEnd: boolean;
}

/**
 * Що робить клік на день `day` (передбачувано, без «через раз»):
 * - кінця не чекаємо (нічого не обрано, обрано день чи діапазон) — це новий перший день;
 * - чекаємо кінця: пізніший день — кінець; той самий — лишається один день; раніший — новий перший день.
 */
export function nextDaySelection(current: DaySelection | null, day: IsoDate): DaySelection {
  if (!current?.awaitingEnd) return { from: day, to: day, awaitingEnd: true };
  const order = compareIsoDates(day, current.from);
  if (order < 0) return { from: day, to: day, awaitingEnd: true };
  return { from: current.from, to: day, awaitingEnd: false };
}

const STUDY_DAY_FORMS = ['навчальний день', 'навчальні дні', 'навчальних днів'] as const;

/**
 * Дні, про які з розкладу точно відомо, що вони не навчальні: свято чи інший вільний день коледжу. День поза
 * семестром (`parity` null) сюди не входить: наступний семестр могли ще не завести, і занять там ми не знаємо.
 */
export function knownDaysOff(days: readonly DayDto[] | undefined): ReadonlySet<IsoDate> {
  return new Set(days?.filter((day) => !day.studyDay && day.parity !== null && !day.practices?.length).map((day) => day.date));
}

const NO_DAYS_OFF: ReadonlySet<IsoDate> = new Set();

/** Скільки в діапазоні навчальних днів; `daysOff` — вільні дні коледжу, якщо календар уже відомий. */
export function studyDaysBetween(from: IsoDate, to: IsoDate, daysOff = NO_DAYS_OFF): number {
  let count = 0;
  for (let cursor = from; compareIsoDates(cursor, to) <= 0; cursor = addDays(cursor, 1)) if (!isWeekend(cursor) && !daysOff.has(cursor)) count += 1;
  return count;
}

/** «Пʼятниця, 20 листопада»; «20–24 листопада» + «3 навчальні дні»; вихідні так і називаємо. */
export function selectionSummary(from: IsoDate, to: IsoDate, daysOff = NO_DAYS_OFF): { when: string; note: string | null } {
  if (from === to) return { when: formatWeekdayDate(from), note: isWeekend(from) ? 'вихідний' : daysOff.has(from) ? 'не навчальний день' : null };
  const study = studyDaysBetween(from, to, daysOff);
  return { when: formatDateRange(from, to), note: study === 0 ? 'навчальних днів немає' : countLabel(study, STUDY_DAY_FORMS) };
}

/** «3», «3 і 4», «1, 2 і 5». */
export function joined(items: readonly (string | number)[]): string {
  return items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} і ${items[items.length - 1]}`;
}

/** «увесь день», «3 пара», «3 і 4 пари», «1, 2 і 5 пари». */
export function pairsText(pairs: readonly number[] | null | undefined): string {
  if (!pairs || pairs.length === 0) return 'увесь день';
  return `${joined(pairs)} ${pairs.length === 1 ? 'пара' : 'пари'}`;
}

/**
 * Що в обрані дні вже внесено (мною чи диспетчером): core не прийме другу відсутність на ті самі пари. Цілі дні —
 * одним реченням; окремі пари — з номерами, бо решту пар цього дня повідомити ще можна. Нічого не внесено — null.
 */
export function reportedNote(absences: readonly AbsenceDto[], from: IsoDate, to: IsoDate, wholeDay: boolean): string | null {
  const overlapping = absences
    .filter((absence) => compareIsoDates(absence.dateFrom, to) <= 0 && compareIsoDates(absence.dateTo, from) >= 0)
    .sort((a, b) => compareIsoDates(a.dateFrom, b.dateFrom));
  if (overlapping.length === 0) return null;
  // лише ті дні відсутності, що потрапили в обране
  const days = (absence: AbsenceDto) =>
    formatDateRange(
      compareIsoDates(absence.dateFrom, from) < 0 ? from : absence.dateFrom,
      compareIsoDates(absence.dateTo, to) > 0 ? to : absence.dateTo,
    );
  const whole = overlapping.filter((absence) => !absence.pairs?.length);
  if (whole.length > 0) return `На ${joined(whole.map(days))} відсутність уже внесено.`;
  const listed = overlapping.map((absence) => `${days(absence)}, ${pairsText(absence.pairs)}`).join('; ');
  return `Відсутність уже внесено: ${listed}.${wholeDay ? ' Щоб додати решту пар, оберіть «Окремі пари».' : ''}`;
}
