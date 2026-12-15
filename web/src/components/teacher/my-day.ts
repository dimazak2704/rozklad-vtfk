/** Мій день як речення: що я веду і коли наступна пара. Чиста логіка без React — для тестів. */
import type { AbsenceDto, BellSlotDto, ChangeDto, DayDto, IsoDate, LessonView, Uuid } from '@/api/types';
import { changeSideOf, changeSideRoom } from '@/lib/change-sides';
import type { ProvisionalState } from '@/lib/schedule';
import {
  addDays,
  compareIsoDates,
  formatDayMonth,
  formatWeekdayDateAfterNa,
  isoWeekday,
  isWeekend,
  relativeDayLabel,
  timeToMinutes,
} from '@/lib/date';
import { WEEKDAY_ACCUSATIVE } from '@/lib/labels';
import { roomLabel } from '@/lib/schedule';
import { changeJoinNote, changeRoom, changeSubgroup } from './change-text';

/** «СТП, 4КІ2, ауд. 304» — що саме веде викладач. */
export function lessonPhrase(lesson: Pick<LessonView, 'discipline' | 'group' | 'room'>): string {
  return [lesson.discipline.shortName, lesson.group.code, roomLabel(lesson.room?.name)].filter(Boolean).join(', ');
}

export function ownLessons(day: DayDto | undefined, teacherId: string): LessonView[] {
  return (day?.lessons ?? []).filter((lesson) => lesson.teacher?.id === teacherId && lesson.kind !== 'CANCELLED').sort((a, b) => a.pair - b.pair);
}

type AbsenceSpan = Pick<AbsenceDto, 'dateFrom' | 'dateTo' | 'pairs'>;

/** Чи покриває моя чинна відсутність цю пару цього дня (`pairs` null — увесь день). */
export function isAbsentAt(absences: readonly AbsenceSpan[], date: IsoDate, pair: number): boolean {
  return absences.some(
    (absence) =>
      compareIsoDates(absence.dateFrom, date) <= 0 &&
      compareIsoDates(date, absence.dateTo) <= 0 &&
      (absence.pairs === null || absence.pairs.includes(pair)),
  );
}

/**
 * Дні без моїх пар, на які я повідомив відсутність: у розкладі вони ще стоять (розпорядження не опубліковане), але
 * вести їх буду не я — їх вирішує диспетчер. Тож «зараз» і «що далі» про них не кажуть. Чужі пари не чіпаємо.
 */
export function withoutAbsentLessons(days: readonly DayDto[], absences: readonly AbsenceSpan[], teacherId: string): DayDto[] {
  if (absences.length === 0) return [...days];
  return days.map((day) => ({
    ...day,
    lessons: day.lessons.filter((lesson) => lesson.teacher?.id !== teacherId || !isAbsentAt(absences, day.date, lesson.pair)),
  }));
}

/** «На 3 парі ви відсутні — що з нею буде, вирішить диспетчер.» / «На 2 і 3 парах … що з ними буде, …» */
export function absentPairsSentence(pairs: readonly number[]): string {
  const sorted = [...new Set(pairs)].sort((a, b) => a - b);
  if (sorted.length === 1) return `На ${sorted[0]}\u00a0парі ви відсутні — що з нею буде, вирішить диспетчер.`;
  const list = `${sorted.slice(0, -1).join(', ')} і ${sorted.at(-1)}`;
  return `На ${list}\u00a0парах ви відсутні — що з ними буде, вирішить диспетчер.`;
}

/** Крапка в кінці речення, якщо його не закінчує скорочення («с.з.»). */
export function endSentence(text: string): string {
  return /[.!?…]$/.test(text) ? text : `${text}.`;
}

/** Наступний після сьогодні день, де я веду хоч одну пару, і перша з них. */
export function nextOwnDay(days: readonly DayDto[], today: IsoDate, teacherId: string): { day: DayDto; first: LessonView } | null {
  const later = days.filter((day) => compareIsoDates(day.date, today) > 0).sort((a, b) => compareIsoDates(a.date, b.date));
  for (const day of later) {
    const first = ownLessons(day, teacherId)[0];
    if (first) return { day, first };
  }
  return null;
}

/**
 * Наступний день з моїми парами реченням: «Завтра перша о 08:30 — ФВ, 4КІ2, с.з.»,
 * «Завтра пар немає. У пʼятницю, 13 листопада, перша о 08:30 — СТП, 4КІ2, ауд. 14.» або
 * «У понеділок, 16 листопада, перша о 08:30 — …» (після пʼятниці «завтра пар немає» нічого не каже).
 * Шукає в переданих днях (поточний і, якщо треба, наступний тиждень); не знайшло — null.
 */
export function nextDaySentence(days: readonly DayDto[], today: IsoDate, teacherId: string): string | null {
  const next = nextOwnDay(days, today, teacherId);
  if (!next) return null;
  // пара із заміни без дзвінків дня — номером пари, а не «о null»
  const fact = next.first.startsAt
    ? `перша о ${next.first.startsAt} — ${lessonPhrase(next.first)}`
    : `перша — ${next.first.pair}\u00a0пара, ${lessonPhrase(next.first)}`;
  if (relativeDayLabel(next.day.date, today) === 'Завтра') return endSentence(`Завтра ${fact}`);
  const when = `У ${WEEKDAY_ACCUSATIVE[isoWeekday(next.day.date)] ?? ''}, ${formatDayMonth(next.day.date)}, ${fact}`;
  const tomorrow = addDays(today, 1);
  return endSentence(isWeekend(tomorrow) ? when : `Завтра пар немає. ${when}`);
}

/** Що показує годинник сьогодні: дзвінки дня і хвилини від півночі. */
export interface DayClock {
  bells: readonly BellSlotDto[];
  minutes: number;
}

/** Чи пара з `pair` уже скінчилася за дзвінками; без дзвінка на цю пару — ні (не знаємо). */
function pairOver(pair: number, clock: DayClock): boolean {
  const slot = clock.bells.find((s) => s.pair === pair);
  return slot ? timeToMinutes(slot.endsAt) <= clock.minutes : false;
}

/**
 * Найближчий запит на заміну (прохання CONFIRM), що ще чекає моєї відповіді: сьогодні чи пізніше.
 * Сьогоднішній запит на пару, що вже скінчилася, не рахуємо: відповідати на нього пізно, і «що далі»
 * не має вказувати на пару, яка минула.
 */
export function nextRequest(changes: readonly ChangeDto[], today: IsoDate, clock?: DayClock): ChangeDto | null {
  const open = changes.filter((c) => isOpenRequest(c, today, clock) && compareIsoDates(c.date, today) >= 0);
  return open.sort((a, b) => compareIsoDates(a.date, b.date) || a.pairFrom - b.pairFrom)[0] ?? null;
}

/** Запит (CONFIRM), що ще чекає моєї відповіді й не про пару, яка сьогодні вже скінчилася. */
function isOpenRequest(change: ChangeDto, today: IsoDate, clock?: DayClock): boolean {
  return (
    change.status === 'PENDING_CONFIRMATION' &&
    !change.supersededBy &&
    !(clock && change.date === today && pairOver(change.pairTo, clock))
  );
}

/**
 * Сьогоднішні запити на заміну, що ще чекають моєї відповіді, на пари, які ще не скінчилися. Такої пари ще немає
 * в моєму розкладі, але вести її, можливо, мені: «зараз» не каже «Це остання пара» чи «На сьогодні все», доки вона попереду.
 */
export function pendingRequests(changes: readonly ChangeDto[], today: IsoDate, clock?: DayClock): ChangeDto[] {
  return changes.filter((c) => c.date === today && isOpenRequest(c, today, clock)).sort((a, b) => a.pairFrom - b.pairFrom);
}

/**
 * Мої заміни на день, яких ще немає в опублікованому розкладі: я погодився (або мене повідомили, NOTIFY), але
 * розпорядження на цей день ще не опубліковане. Вести пару все одно мені, тож «зараз» має її знати.
 * Опубліковані (APPLIED) уже стоять серед моїх пар; відхилені й передані доповненням — не мої.
 */
export function confirmedAssignments(changes: readonly ChangeDto[], date: IsoDate): ChangeDto[] {
  return changes
    .filter((c) => c.date === date && c.status === 'CONFIRMED' && !c.supersededBy && c.teacherAnswer !== 'DECLINE' && !keepsOwnPair(c))
    .sort((a, b) => a.pairFrom - b.pairFrom);
}

/**
 * Зміна моєї ж пари, а не нова пара: інша аудиторія, інша дисципліна чи перестановка, де викладач лишається тим самим
 * (або нового не вказано), і скасування. Така пара вже стоїть у моєму розкладі — другою клітинкою «Заміна» вона не стає.
 */
function keepsOwnPair(change: ChangeDto): boolean {
  if (change.kind === 'CANCEL' || change.kind === 'DISCIPLINE_FINISHED') return true;
  const was = change.original.teacher;
  return was !== null && (change.new.teacher === null || change.new.teacher.id === was.id);
}

/** Пари, які займають заміни (BLOCK/ADDITIONAL — кілька поспіль). */
export function assignmentPairs(assignments: readonly ChangeDto[]): number[] {
  return assignments.flatMap((c) => Array.from({ length: Math.max(c.pairTo - c.pairFrom + 1, 1) }, (_, i) => c.pairFrom + i));
}

/** «заміна: СТП, 4КІ1, ауд. 14» — пара із заміни так само, як власна пара в реченні «зараз». */
export function assignmentPhrase(change: ChangeDto, teacherId?: Uuid | null): string {
  return `заміна: ${changeParts(change, teacherId)}`;
}

/** «СТП, 4КІ1, ауд. 14» — що саме вестиму за заміною: нова дисципліна й аудиторія, а якщо їх не міняли — давні. */
function changeParts(change: ChangeDto, teacherId?: Uuid | null): string {
  const discipline = (change.new.discipline ?? change.original.discipline)?.shortName;
  const subgroup = changeSubgroup(change, teacherId);
  const join = changeJoinNote(change);
  const group =
    change.secondSubgroup && subgroup > 0 ? `${change.group.code} (${subgroup}\u00a0п/г)` : join ? `${change.group.code} (${join})` : change.group.code;
  return [discipline, group, changeRoom(change, teacherId)].filter(Boolean).join(', ');
}

/** «запит на заміну: СТП, 4КІ2 — чекає вашої відповіді» — пара з запиту, коли «зараз» саме про неї. */
export function requestPhrase(change: ChangeDto, teacherId?: Uuid | null): string {
  return `запит на заміну: ${changeParts(change, teacherId)}\u00a0— чекає вашої відповіді`;
}

/** «Ще чекає вашої відповіді запит на заміну — 3 пара: СТП, 4КІ2.» — запит на пізнішу пару сьогодні. */
export function laterRequestSentence(change: ChangeDto): string {
  return `Ще чекає вашої відповіді запит на заміну\u00a0— ${change.pairFrom}\u00a0пара: ${changeParts(change)}.`;
}

/**
 * Речення «що далі» в кінці дня разом із запитом на заміну, що чекає відповіді. Пари з запиту ще немає в моєму
 * розкладі, тож «Завтра пар немає» поруч із проханням на завтра звучало б як суперечність:
 * «Завтра пар немає, але є запит на заміну — 1 пара о 08:30. У понеділок, 16 листопада, перша о 09:40 — …».
 * Запит пізніше за мою наступну пару не згадуємо: до нього ще дійде черга, а список запитів стоїть одразу нижче.
 * `ownDate` — день моєї наступної пари (null — пар попереду немає), `startsAt` — початок пари з запиту.
 */
export function withRequest(
  next: string | null,
  request: ChangeDto | null,
  today: IsoDate,
  ownDate: IsoDate | null,
  startsAt?: string,
): string | null {
  if (!request) return next;
  const pair = `${request.pairFrom}\u00a0пара${startsAt ? ` о\u00a0${startsAt}` : ''}`;
  const relative = relativeDayLabel(request.date, today);
  const noneTomorrow = 'Завтра пар немає.';
  if (relative === 'Сьогодні') return [`Сьогодні ще є запит на заміну\u00a0— ${pair}.`, next].filter(Boolean).join(' ');
  if (relative === 'Завтра') {
    if (next?.startsWith(noneTomorrow)) return `Завтра пар немає, але є запит на заміну\u00a0— ${pair}.${next.slice(noneTomorrow.length)}`;
    if (next?.startsWith('Завтра ')) return `${next} Ще є запит на заміну\u00a0— ${pair}.`;
    return [`Завтра є запит на заміну\u00a0— ${pair}.`, next].filter(Boolean).join(' ');
  }
  if (ownDate && compareIsoDates(request.date, ownDate) > 0) return next;
  return [next, `Є запит на заміну на ${formatWeekdayDateAfterNa(request.date)}\u00a0— ${pair}.`].filter(Boolean).join(' ');
}

/** Префікс id заняття, яке `assignmentLessons` будує з ще не опублікованої заміни. */
const ASSIGNED_PREFIX = 'assigned-';

/** Вид заняття, яким заміна стоятиме в розкладі після публікації. */
function assignedKind(change: ChangeDto): LessonView['kind'] {
  if (change.kind === 'ADDITIONAL') return 'ADDITIONAL';
  if (change.kind === 'BLOCK') return 'BLOCK';
  return 'SUBSTITUTED';
}

/**
 * Заняття з підтвердженої, але ще не опублікованої заміни — так, як його покаже розклад після публікації:
 * «Заміна», закреслене «замість кого», група й аудиторія. BLOCK — одне заняття на кілька пар, решта — по одному на пару.
 * Час — з дзвінків дня; без них — null (клітинка покаже пару без часу).
 */
export function assignmentLessons(change: ChangeDto, bells?: readonly BellSlotDto[], teacherId?: Uuid | null): LessonView[] {
  const discipline = change.new.discipline ?? change.original.discipline;
  // пара всієї групи, поділена на підгрупи: у моєму розкладі — лише моя підгрупа з моєю аудиторією
  const mine = changeSideOf(change, teacherId);
  if (!discipline) return [];
  const block = change.kind === 'BLOCK';
  const pairs = block ? [change.pairFrom] : assignmentPairs([change]);
  return pairs.map((pair) => {
    const last = block ? change.pairTo : pair;
    return {
      id: `${ASSIGNED_PREFIX}${change.id}-${pair}`,
      pair,
      startsAt: bells?.find((slot) => slot.pair === pair)?.startsAt ?? null,
      endsAt: bells?.find((slot) => slot.pair === last)?.endsAt ?? null,
      discipline,
      teacher: mine.parties.teacher,
      room: changeSideRoom(change, mine),
      group: change.group,
      subgroup: change.secondSubgroup ? mine.subgroup : change.subgroup,
      kind: assignedKind(change),
      online: false,
      original: { discipline: change.original.discipline, teacher: change.original.teacher, room: change.original.room, pair: null },
      reasonText: change.printedReason,
      changeId: change.id,
    };
  });
}

/**
 * Мій розклад разом із підтвердженими замінами, яких ще немає в опублікованому розпорядженні (`confirmedAssignments`).
 * Одне правило для всього кабінету: що «зараз» називає моєю парою, те стоїть і в сітці, і в денному списку, і в
 * переліку пар, які зачепить відсутність (DOMAIN §7: «lessons the teacher was to take over by a not yet published
 * change»). Заміна, що вже є серед занять дня (той самий `changeId`), не дублюється.
 */
export function withAssignments<T extends { days: DayDto[] }>(
  schedule: T,
  changes: readonly ChangeDto[],
  bellsByDate: ReadonlyMap<IsoDate, readonly BellSlotDto[]> = new Map(),
  teacherId: Uuid | null = null,
): T {
  let touched = false;
  const days = schedule.days.map((day) => {
    const known = new Set(day.lessons.map((lesson) => lesson.changeId).filter(Boolean));
    const assigned = confirmedAssignments(changes, day.date).filter((change) => !known.has(change.id));
    const extra = assigned.flatMap((change) => assignmentLessons(change, bellsByDate.get(day.date), teacherId));
    if (extra.length === 0) return day;
    touched = true;
    // обʼєднання підгруп, де пару всієї групи веду я, викладач іншої підгрупи: моєї пари підгрупи вже не буде
    const joined = new Set(assigned.map((change) => change.joinLessonId).filter(Boolean));
    const own = day.lessons.filter((lesson) => !joined.has(lesson.id));
    return { ...day, lessons: [...own, ...extra].sort((a, b) => a.pair - b.pair || a.subgroup - b.subgroup) };
  });
  return touched ? { ...schedule, days } : schedule;
}

/**
 * Пари моєї сітки, що ще не остаточні: заміна, яку я погодив, але розпорядження з нею ще не опубліковане
 * (`withAssignments` додає її як `assigned-…`), і пара із запиту, що ще чекає моєї відповіді. Клітинка
 * показує їх пунктиром, а не тлом опублікованої заміни. Ключ — id заняття.
 */
export function provisionalLessons(days: readonly DayDto[], changes: readonly ChangeDto[]): ReadonlyMap<string, ProvisionalState> {
  const waiting = new Set(changes.filter((c) => c.status === 'PENDING_CONFIRMATION' && !c.supersededBy).map((c) => c.id));
  const result = new Map<string, ProvisionalState>();
  for (const day of days) {
    for (const lesson of day.lessons) {
      if (lesson.changeId && waiting.has(lesson.changeId)) result.set(lesson.id, 'pending');
      else if (lesson.id.startsWith(ASSIGNED_PREFIX)) result.set(lesson.id, 'unpublished');
    }
  }
  return result;
}
