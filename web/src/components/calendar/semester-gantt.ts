/**
 * Модель графіка семестру (діаграма Ганта): навчальні дні пн–пт як колонки, рядки «Увесь коледж», курси й
 * групи, смуги періодів, розкладені по доріжках так, щоб не перекривались. Чиста логіка без React —
 * її перевіряє semester-gantt.test.ts.
 */
import type { CalendarPeriod, CalendarWeek } from '@/api/calendar';
import type { GroupRef, IsoDate, Uuid } from '@/api/types';
import { addDays, compareIsoDates, diffDays, formatDateRange, formatDayMonth, isoWeekday, startOfWeek } from '@/lib/date';
import { countLabel, PARITY_LABEL } from '@/lib/labels';
import { weekOrdinal } from '@/lib/ordinal';
import { STUDY_MODE_LABEL } from './labels';
import { periodKindOf } from './periods';

export type GanttGroup = Pick<GroupRef, 'id' | 'code' | 'course'>;
/** Групи кожного курсу, відсортовані за кодом. */
export type GroupsByCourse = ReadonlyMap<number, readonly GanttGroup[]>;

export const GROUP_FORMS = ['група', 'групи', 'груп'] as const;
const WORKING_DAY_FORMS = ['навчальний день', 'навчальні дні', 'навчальних днів'] as const;
const DAY_FORMS = ['день', 'дні', 'днів'] as const;

const byCode = (a: GanttGroup, b: GanttGroup) => a.code.localeCompare(b.code, 'uk', { numeric: true });

// ───────────────────────── Тижні ─────────────────────────

/** Підказка на кнопці тижня: вона відкриває меню, а не міняє парність одразу. */
export const WEEK_MENU_HINT = 'Меню тижня: змінити парність';

/** «14 тиждень, 30 листопада – 4 грудня: знаменник (вручну).» — для підказки й назви кнопки. */
export function weekSummary(week: CalendarWeek): string {
  return `${week.weekNumber} тиждень, ${formatDateRange(week.weekStart, week.weekEnd)}: ${PARITY_LABEL[week.parity]}${week.overridden ? ' (змінено вручну)' : ''}.`;
}

// ───────────────────────── Дні й позиції ─────────────────────────

/** Навчальні дні семестру — пн–пт кожного тижня по порядку (18 тижнів → 90 колонок). */
export function semesterDays(weeks: readonly Pick<CalendarWeek, 'weekStart'>[]): IsoDate[] {
  return weeks.flatMap((week) => [0, 1, 2, 3, 4].map((offset) => addDays(week.weekStart, offset)));
}

/** Проміжок колонок, обидва краї включно. */
export interface DaySpan {
  start: number;
  end: number;
}

/**
 * Колонки періоду: від першого навчального дня, не раніше за початок, до останнього, не пізніше за кінець.
 * Вихідні «прилипають» до найближчого робочого дня всередині періоду; поза семестром — обрізано. null — період
 * не має жодного навчального дня в семестрі (наприклад, лише субота й неділя).
 */
export function barSpan(period: Pick<CalendarPeriod, 'startsOn' | 'endsOn'>, days: readonly IsoDate[]): DaySpan | null {
  const start = days.findIndex((day) => compareIsoDates(day, period.startsOn) >= 0);
  const end = days.findLastIndex((day) => compareIsoDates(day, period.endsOn) <= 0);
  if (start < 0 || end < 0 || end < start) return null;
  return { start, end };
}

/**
 * Де лінія «сьогодні»: у колонках, від лівого краю (середина колонки дня; у вихідні — на початку понеділка).
 * null — сьогодні поза тижнями семестру.
 */
export function todayPosition(days: readonly IsoDate[], today: IsoDate): number | null {
  const index = days.indexOf(today);
  if (index >= 0) return index + 0.5;
  const first = days[0];
  const last = days.at(-1);
  if (!first || !last || compareIsoDates(today, first) < 0 || compareIsoDates(today, last) > 0) return null;
  return days.findIndex((day) => compareIsoDates(day, today) > 0);
}

/** Скільки навчальних днів (пн–пт) між датами включно. */
export function workingDays(from: IsoDate, to: IsoDate): number {
  let count = 0;
  for (let day = from; compareIsoDates(day, to) <= 0; day = addDays(day, 1)) {
    if (isoWeekday(day) <= 5) count += 1;
  }
  return count;
}

export function workingDaysLabel(count: number): string {
  return countLabel(count, WORKING_DAY_FORMS);
}

// ───────────────────────── Доріжки ─────────────────────────

/**
 * Жадібне пакування: кожна смуга — на першу доріжку, де попередня вже скінчилась. Смуги, що не перетинаються,
 * ділять доріжку, тож курс із 15 періодами займає 2–3 рядки, а не 15.
 */
export function packLanes<T extends { span: DaySpan }>(bars: readonly T[]): { bars: Array<T & { lane: number }>; lanes: number } {
  const sorted = [...bars].sort((a, b) => a.span.start - b.span.start || b.span.end - a.span.end);
  const laneEnds: number[] = [];
  const placed = sorted.map((bar) => {
    let lane = laneEnds.findIndex((end) => end < bar.span.start);
    if (lane < 0) lane = laneEnds.length;
    laneEnds[lane] = bar.span.end;
    return { ...bar, lane };
  });
  return { bars: placed, lanes: Math.max(1, laneEnds.length) };
}

// ───────────────────────── Хто ─────────────────────────

/** Групи за курсами: з довідника, плюс групи з самих періодів (якщо довідник ще не завантажився чи групу вимкнено). */
export function groupsByCourseOf(catalog: readonly GanttGroup[] | undefined, periods: readonly Pick<CalendarPeriod, 'groups'>[]): GroupsByCourse {
  const all = new Map<Uuid, GanttGroup>();
  for (const group of catalog ?? []) all.set(group.id, { id: group.id, code: group.code, course: group.course });
  for (const period of periods) for (const group of period.groups) if (!all.has(group.id)) all.set(group.id, group);
  const out = new Map<number, GanttGroup[]>();
  for (const group of all.values()) out.set(group.course, [...(out.get(group.course) ?? []), group]);
  for (const list of out.values()) list.sort(byCode);
  return new Map([...out.entries()].sort(([a], [b]) => a - b));
}

const groupIdsOf = (period: Pick<CalendarPeriod, 'groupIds' | 'groups'>): readonly Uuid[] => period.groupIds ?? period.groups.map((g) => g.id);

/** Період охоплює весь курс: курсом, усім коледжем чи переліком, у якому всі групи курсу. */
export function coversWholeCourse(
  period: Pick<CalendarPeriod, 'scope' | 'courses' | 'groupIds' | 'groups'>,
  course: number,
  groupsByCourse: GroupsByCourse,
): boolean {
  if (period.scope === 'ALL') return true;
  if (period.scope === 'COURSES') return (period.courses ?? []).includes(course);
  const ofCourse = groupsByCourse.get(course) ?? [];
  const ids = new Set(groupIdsOf(period));
  return ofCourse.length > 0 && ofCourse.every((group) => ids.has(group.id));
}

/** Чи стосується період курсу (повністю чи якимись групами). */
export function touchesCourse(period: Pick<CalendarPeriod, 'scope' | 'courses' | 'groups'>, course: number): boolean {
  if (period.scope === 'COURSES') return (period.courses ?? []).includes(course);
  if (period.scope === 'GROUPS') return period.groups.some((group) => group.course === course);
  return false;
}

/** Чи стосується період групи (курсом або переліком; «увесь коледж» має свій рядок). */
export function touchesGroup(period: Pick<CalendarPeriod, 'scope' | 'courses' | 'groupIds' | 'groups'>, group: GanttGroup): boolean {
  if (period.scope === 'COURSES') return (period.courses ?? []).includes(group.course);
  if (period.scope === 'GROUPS') return groupIdsOf(period).includes(group.id);
  return false;
}

/** «4КІ1, 4КІ2 +3» — не більше двох кодів, решта числом. */
export function codesLabel(codes: readonly string[], max = 2): string {
  const sorted = [...codes].sort((a, b) => a.localeCompare(b, 'uk', { numeric: true }));
  return sorted.length > max ? `${sorted.slice(0, max).join(', ')} +${sorted.length - max}` : sorted.join(', ');
}

/**
 * Коротко, кого стосується, для речень: «3 курс», «4КІ2», «3 курс, 4КІ1», «усі групи». Перелік, що збирає
 * весь курс, називаємо курсом — так сесію 12 груп третього курсу видно як «3 курс».
 */
export function compactAudience(period: Pick<CalendarPeriod, 'scope' | 'courses' | 'groupIds' | 'groups'>, groupsByCourse: GroupsByCourse): string {
  if (period.scope === 'ALL') return 'усі групи';
  if (period.scope === 'COURSES') {
    const courses = [...(period.courses ?? [])].sort((a, b) => a - b);
    return courses.length === 1 ? `${courses[0]} курс` : `${courses.join(', ')} курси`;
  }
  const courses = [...new Set(period.groups.map((g) => g.course))].sort((a, b) => a - b);
  const parts: string[] = [];
  for (const course of courses) {
    if (coversWholeCourse(period, course, groupsByCourse)) parts.push(`${course} курс`);
    else parts.push(...period.groups.filter((g) => g.course === course).map((g) => g.code).sort((a, b) => a.localeCompare(b, 'uk', { numeric: true })));
  }
  return parts.length > 2 ? `${parts.slice(0, 2).join(', ')} +${parts.length - 2}` : parts.join(', ');
}

/** Що це словом: для форми навчання — сама форма («Дистанційно»), інакше назва виду. */
export function periodWhat(period: Pick<CalendarPeriod, 'kind' | 'periodKind' | 'studyMode'>): string {
  const kind = periodKindOf(period);
  return kind.effect === 'ONLINE' && period.studyMode ? STUDY_MODE_LABEL[period.studyMode] : kind.name;
}

// ───────────────────────── Рядки ─────────────────────────

export type RowKind = 'all' | 'course' | 'group';

export interface GanttBar {
  period: CalendarPeriod;
  span: DaySpan;
  lane: number;
  /** Підпис у смузі. */
  label: string;
  /** Підпис для середньої смуги: назва виду чи форма навчання, без груп. */
  medium: string;
  /** Підпис для вузької смуги (код виду). */
  short: string;
  /** «Очно» в періоді форми навчання нічого не змінює — смуга нейтральна. */
  neutral: boolean;
  /** Період уже минув — смуга «осідає». */
  past: boolean;
}

export interface GanttRow {
  id: string;
  kind: RowKind;
  label: string;
  caption: string | null;
  bars: GanttBar[];
  lanes: number;
}

export interface GanttCourse {
  row: GanttRow;
  course: number;
  groups: GanttRow[];
}

export interface GanttModel {
  days: IsoDate[];
  all: GanttRow;
  courses: GanttCourse[];
  /** Вихідні для всього коледжу (канікули, свята): штрихування через усі рядки. */
  dayOff: DaySpan[];
  /** Денні колонки знаменника: тихе тло на всю висоту, щоб парність читалась і під смугами. */
  denominator: DaySpan[];
  today: number | null;
}

/** Підпис смуги в рядку: у курсі — назва виду, якщо охоплено весь курс, інакше коди груп курсу й код виду. */
export function barLabel(
  period: CalendarPeriod,
  row: { kind: RowKind; course?: number },
  groupsByCourse: GroupsByCourse,
): { label: string; medium: string; short: string } {
  const kind = periodKindOf(period);
  const mode = kind.effect === 'ONLINE' && period.studyMode ? STUDY_MODE_LABEL[period.studyMode] : null;
  const medium = mode ?? kind.name;
  if (row.kind !== 'course' || row.course === undefined || coversWholeCourse(period, row.course, groupsByCourse)) {
    return { label: medium, medium, short: kind.code };
  }
  const codes = period.groups.filter((g) => g.course === row.course).map((g) => g.code);
  return { label: `${codesLabel(codes)} · ${mode ?? kind.code}`, medium, short: kind.code };
}

/**
 * Коди видів, що є в семестрі, — для легенди: вузька смуга показує лише код («І», «ЗУ»), і без легенди він нічого
 * не каже. Вид, у якого код збігається з назвою, не потрібен. Порядок — за абеткою коду.
 */
export function kindCodes(periods: readonly CalendarPeriod[]): Array<{ code: string; name: string }> {
  const byCode = new Map<string, string>();
  for (const period of periods) {
    const kind = periodKindOf(period);
    if (kind.code && kind.code !== kind.name && !byCode.has(kind.code)) byCode.set(kind.code, kind.name);
  }
  return [...byCode].map(([code, name]) => ({ code, name })).sort((a, b) => a.code.localeCompare(b.code, 'uk'));
}

function rowBars(
  periods: readonly CalendarPeriod[],
  days: readonly IsoDate[],
  row: { kind: RowKind; course?: number },
  groupsByCourse: GroupsByCourse,
  today: IsoDate,
): { bars: GanttBar[]; lanes: number } {
  const bars = periods.flatMap((period) => {
    const span = barSpan(period, days);
    if (!span) return [];
    const kind = periodKindOf(period);
    return [
      {
        period,
        span,
        ...barLabel(period, row, groupsByCourse),
        neutral: kind.effect === 'ONLINE' && period.studyMode === 'OFFLINE',
        past: compareIsoDates(period.endsOn, today) < 0,
      },
    ];
  });
  return packLanes(bars);
}

/**
 * Рядки графіка: «Увесь коледж» (періоди для всіх), далі курси, а в кожному курсі — групи. Період груп
 * потрапляє в кожен курс, групи якого він зачіпає, курсовий — у свої курси.
 */
export function buildGantt(input: {
  weeks: readonly CalendarWeek[];
  periods: readonly CalendarPeriod[];
  groupsByCourse: GroupsByCourse;
  today: IsoDate;
}): GanttModel {
  const { weeks, periods, groupsByCourse, today } = input;
  const days = semesterDays(weeks);
  const forAll = periods.filter((p) => p.scope === 'ALL');
  const all: GanttRow = { id: 'all', kind: 'all', label: 'Увесь коледж', caption: null, ...rowBars(forAll, days, { kind: 'all' }, groupsByCourse, today) };

  const courseNumbers = new Set<number>(groupsByCourse.keys());
  for (const period of periods) {
    for (const course of period.courses ?? []) courseNumbers.add(course);
    for (const group of period.groups) courseNumbers.add(group.course);
  }
  const courses = [...courseNumbers]
    .sort((a, b) => a - b)
    .map((course): GanttCourse => {
      const groups = groupsByCourse.get(course) ?? [];
      const row: GanttRow = {
        id: `course-${course}`,
        kind: 'course',
        label: `${course} курс`,
        caption: groups.length > 0 ? countLabel(groups.length, GROUP_FORMS) : null,
        ...rowBars(
          periods.filter((p) => touchesCourse(p, course)),
          days,
          { kind: 'course', course },
          groupsByCourse,
          today,
        ),
      };
      return {
        course,
        row,
        groups: groups.map((group) => ({
          id: `group-${group.id}`,
          kind: 'group',
          label: group.code,
          caption: null,
          ...rowBars(
            periods.filter((p) => touchesGroup(p, group)),
            days,
            { kind: 'group' },
            groupsByCourse,
            today,
          ),
        })),
      };
    });

  const dayOff = forAll
    .filter((p) => periodKindOf(p).effect === 'DAY_OFF')
    .map((p) => barSpan(p, days))
    .filter((span): span is DaySpan => span !== null);
  const denominator = weeks.flatMap((week, index) => (week.parity === 'DENOMINATOR' ? [{ start: index * 5, end: index * 5 + 4 }] : []));

  return { days, all, courses, dayOff, denominator, today: todayPosition(days, today) };
}

// ───────────────────────── Час ─────────────────────────

export type PeriodTiming = { state: 'past' } | { state: 'current'; daysLeft: number } | { state: 'future'; daysUntil: number };

/** Де період відносно сьогодні: минув, іде (ще N навчальних днів, з сьогоднішнім) чи почнеться за N днів. */
export function periodTiming(period: Pick<CalendarPeriod, 'startsOn' | 'endsOn'>, today: IsoDate): PeriodTiming {
  if (compareIsoDates(period.endsOn, today) < 0) return { state: 'past' };
  if (compareIsoDates(period.startsOn, today) <= 0) return { state: 'current', daysLeft: workingDays(today, period.endsOn) };
  return { state: 'future', daysUntil: diffDays(today, period.startsOn) };
}

export function timingLabel(timing: PeriodTiming): string {
  switch (timing.state) {
    case 'past':
      return 'Минув';
    case 'current':
      return timing.daysLeft > 0 ? `Іде зараз, ще ${workingDaysLabel(timing.daysLeft)}` : 'Іде зараз, навчальних днів більше немає';
    case 'future':
      return timing.daysUntil === 1 ? 'Почнеться завтра' : `Почнеться через ${countLabel(timing.daysUntil, DAY_FORMS)}`;
  }
}

function listWithRest(items: readonly string[], max = 2): string {
  return items.length > max ? `${items.slice(0, max).join(', ')} та ще ${items.length - max}` : items.join(', ');
}

/**
 * Одне речення про семестр зараз (DESIGN §2.4): «Зараз 14-й тиждень, знаменник. Триває: Національний спротив
 * (4КІ2) до 11 грудня. Далі з 14 грудня: Сесія (3 курс).»
 */
export function semesterNowSentence(input: {
  weeks: readonly CalendarWeek[];
  periods: readonly CalendarPeriod[];
  groupsByCourse: GroupsByCourse;
  today: IsoDate;
}): string {
  const { weeks, periods, groupsByCourse, today } = input;
  const first = weeks[0];
  const last = weeks.at(-1);
  if (!first || !last) return '';
  if (compareIsoDates(today, first.weekStart) < 0) return `Семестр почнеться ${formatDayMonth(first.weekStart)}.`;
  if (compareIsoDates(today, addDays(last.weekStart, 6)) > 0) return 'Семестр завершився.';

  const parts: string[] = [];
  const current = weeks.find((week) => week.weekStart === startOfWeek(today));
  if (current) parts.push(`Зараз ${weekOrdinal(current.weekNumber)}, ${PARITY_LABEL[current.parity]}${current.overridden ? ' (вручну)' : ''}.`);

  const item = (period: CalendarPeriod) => `${periodWhat(period)} (${compactAudience(period, groupsByCourse)})`;
  const ongoing = periods
    .filter((p) => compareIsoDates(p.startsOn, today) <= 0 && compareIsoDates(p.endsOn, today) >= 0)
    .sort((a, b) => compareIsoDates(a.endsOn, b.endsOn));
  if (ongoing.length > 0) parts.push(`Триває: ${listWithRest(ongoing.map((p) => `${item(p)} до ${formatDayMonth(p.endsOn)}`))}.`);

  const upcoming = periods.filter((p) => compareIsoDates(p.startsOn, today) > 0).sort((a, b) => compareIsoDates(a.startsOn, b.startsOn));
  const next = upcoming[0];
  if (next) {
    const sameDay = upcoming.filter((p) => p.startsOn === next.startsOn);
    parts.push(`Далі з ${formatDayMonth(next.startsOn)}: ${listWithRest(sameDay.map(item))}.`);
  }
  return parts.join(' ');
}
