/** Тексти для карток запитів на заміну: що саме треба провести і замість кого. */
import type { ChangeDto, IsoDate, RoomRef, Uuid } from '@/api/types';
import type { BadgeTone } from '@/components/ui';
import { changePairs } from '@/lib/change-pairs';
import { compareIsoDates, formatDayMonth, formatInstantTime, formatWeekdayDate, isoWeekday, relativeDayLabel, timeToMinutes, todayInKyiv } from '@/lib/date';
import { weekdayShort } from '@/lib/labels';
import { changeSideOf, changeSideRoom, changeSides, isJoinChange, joinedText, originalSides } from '@/lib/change-sides';
import { roomLabel } from '@/lib/schedule';

/** Повна назва, поки вона коротка («Фізичне виховання»); довгу заміняє скорочення («СТП»). */
const TITLE_MAX = 32;

/** Яку дисципліну проводить новий викладач: нову (взаємна заміна) або ту саму. */
export function changeDiscipline(change: ChangeDto): string {
  return (change.new.discipline ?? change.original.discipline)?.shortName ?? 'Пара';
}

export function changeDisciplineName(change: ChangeDto): string | null {
  const discipline = change.new.discipline ?? change.original.discipline;
  return discipline && discipline.name !== discipline.shortName ? discipline.name : null;
}

/**
 * Аудиторія, куди пару перенесло виправлення вже опублікованого розпорядження, або null: не переносило (чи повернуло
 * туди, де вона була за рішенням). `new.room` лишається аудиторією самого рішення, а йти треба в цю.
 */
export function correctedRoom(change: ChangeDto, teacherId?: Uuid | null): RoomRef | null {
  const current = change.currentRoom ?? null;
  return current && current.id !== changeSideRoom(change, changeSideOf(change, teacherId))?.id ? current : null;
}

/**
 * Аудиторія пари, яку я веду, — чинна, після виправлень розпорядження. Пару всієї групи, поділену на підгрупи, кожна підгрупа має свою: беремо мою
 * (за `teacherId`). 1 підгрупа без вказаної лишається в аудиторії пари, 2-й без вказаної аудиторію ще не призначено.
 */
export function changeRoom(change: ChangeDto, teacherId?: Uuid | null): string | null {
  return roomLabel((correctedRoom(change, teacherId) ?? changeSideRoom(change, changeSideOf(change, teacherId)))?.name);
}

/** Моя підгрупа: для пари підгрупи — її номер, для поділеної на підгрупи — та, яку веду я; 0 — уся група. */
export function changeSubgroup(change: ChangeDto, teacherId?: Uuid | null): number {
  return change.secondSubgroup ? changeSideOf(change, teacherId).subgroup : change.subgroup;
}

/**
 * Хто веде другу підгрупу поділеної пари: «2 підгрупа — Прокопчук М. О.». null — пару не ділили.
 * Викладачу корисно знати колегу, з яким вони ділять групу.
 */
export function changePartner(change: ChangeDto, teacherId?: Uuid | null): string | null {
  if (!change.secondSubgroup) return null;
  const mine = changeSideOf(change, teacherId);
  const other = changeSides(change).find((side) => side.subgroup !== mine.subgroup);
  if (!other?.parties.teacher) return null;
  return `${other.subgroup} підгрупа — ${other.parties.teacher.displayName}`;
}

/** Назва для рядка заміни: повна, якщо вміщається, інакше скорочення. */
export function changeDisciplineTitle(change: ChangeDto): string {
  const discipline = change.new.discipline ?? change.original.discipline;
  if (!discipline) return 'Пара';
  return discipline.name && discipline.name.length <= TITLE_MAX ? discipline.name : discipline.shortName;
}

/**
 * Кого (і що) я заміняю: «Паламарчук» або «КБ, Непийвода», коли дисципліна теж інша. Обʼєднання підгруп — обидві
 * пари підгруп: «Ін.мова, Крисак Л. / Харченко О.» (однакова дисципліна — один раз).
 */
export function changeReplaced(change: ChangeDto): string | null {
  const sides = originalSides(change);
  const swapped = change.kind === 'REPLACE_DISCIPLINE' ? joinedText(sides.map((side) => side.discipline?.shortName)) : null;
  return [swapped, joinedText(sides.map((side) => side.teacher?.displayName))].filter(Boolean).join(', ') || null;
}

/** Обʼєднання підгруп: веду пару для всієї групи замість двох пар підгруп — «уся група» поруч із кодом групи. */
export function changeJoinNote(change: ChangeDto): string | null {
  return isJoinChange(change) ? 'уся група' : null;
}

/** «Сьогодні», «Завтра» або «Пт, 13 листопада» — коротко для колонки часу. */
export function changeWhen(change: ChangeDto, today: string = todayInKyiv()): string {
  return relativeDayLabel(change.date, today) ?? `${weekdayShort(isoWeekday(change.date))}, ${formatDayMonth(change.date)}`;
}

/**
 * Строк відповіді: «сьогодні до 13:12», «завтра до 07:30» або «до 07:30, 12 листопада». День названо завжди: поруч
 * стоїть дата самої пари, і голу годину читали б як годину того дня.
 */
export function deadlineText(deadline: Date, today: string): string {
  const day = todayInKyiv(deadline);
  const time = `до ${formatInstantTime(deadline.toISOString())}`;
  const relative = relativeDayLabel(day, today);
  return relative ? `${relative.toLocaleLowerCase('uk')} ${time}` : `${time}, ${formatDayMonth(day)}`;
}

/** «Завтра, 10 листопада» або «Середа, 11 листопада». */
export function changeDay(change: ChangeDto, today: string = todayInKyiv()): string {
  const relative = relativeDayLabel(change.date, today);
  const full = formatWeekdayDate(change.date);
  return relative ? `${relative}, ${full.split(', ')[1] ?? full}` : full;
}

/** Підпис для aria/тосту: «4КІ2, завтра, 2 пара», «4КІ2, завтра, 3–4 пари». */
export function changeTitle(change: ChangeDto, today?: string): string {
  return `${change.group.code}, ${changeDay(change, today).toLocaleLowerCase('uk')}, ${changePairs(change)}`;
}

const STATUS: Partial<Record<ChangeDto['status'], { label: string; tone: BadgeTone }>> = {
  CONFIRMED: { label: 'Підтверджено', tone: 'success' },
  APPLIED: { label: 'У розпорядженні', tone: 'accent' },
};

/**
 * Стан заміни для викладача. Застосовану заміну могло пізніше скасувати чи передати іншому виправлення розпорядження:
 * тоді вона лишається APPLIED (історія), але пари в мене вже немає — так само каже й розклад дня.
 */
export function changeStatusBadge(change: ChangeDto): { label: string; tone: BadgeTone } | undefined {
  const successor = change.supersededBy;
  if (change.status === 'APPLIED' && successor) {
    if (successor.kind === 'CANCEL') return { label: 'Скасовано виправленням', tone: 'cancel' };
    if (successor.kind === 'REPLACE_TEACHER' || successor.kind === 'REPLACE_DISCIPLINE' || successor.kind === 'MERGE_SUBGROUPS') {
      return { label: 'Передано іншому', tone: 'cancel' };
    }
    return { label: 'Змінено виправленням', tone: 'change' };
  }
  // NOTIFY: «Не можу» після публікації — заміна ще в розпорядженні, доки диспетчер його не виправить
  if (change.status === 'APPLIED' && change.teacherAnswer === 'DECLINE' && change.approvalMode === 'NOTIFY') {
    return { label: 'Ви повідомили, що не можете', tone: 'cancel' };
  }
  if (change.status === 'APPLIED' && correctedRoom(change)) return { label: 'Виправлено: інша аудиторія', tone: 'change' };
  return STATUS[change.status];
}

function byDateAndPair(a: ChangeDto, b: ChangeDto): number {
  return compareIsoDates(a.date, b.date) || a.pairFrom - b.pairFrom;
}

/**
 * Повідомлення NOTIFY, на яке ще не відповіли: заміна вже діє, викладач може відповісти «Підтверджую» чи «Не можу».
 * Заміну, яку вже змінило виправлення розпорядження (скасувало, передало іншому), не питаємо: цієї пари в мене
 * вже немає, і «Не можу» лише сповістило б диспетчера про пару, яку вже передано.
 */
export function isUnansweredNotice(change: ChangeDto, today: IsoDate): boolean {
  return (
    change.approvalMode === 'NOTIFY' &&
    !change.teacherAnswer &&
    !change.supersededBy &&
    (change.status === 'CONFIRMED' || change.status === 'APPLIED') &&
    compareIsoDates(change.date, today) >= 0
  );
}

/** Що чекає моєї відповіді: прохання (CONFIRM) і нові заміни, про які мені повідомили (NOTIFY). */
export function awaitingAnswer(changes: readonly ChangeDto[], today: IsoDate): ChangeDto[] {
  return changes
    .filter((c) => (c.status === 'PENDING_CONFIRMATION' && !c.supersededBy) || isUnansweredNotice(c, today))
    .sort(byDateAndPair);
}

/** «Мої заміни»: майбутні підтверджені й ті, що вже в розпорядженні, крім тих, що ще чекають моєї відповіді. */
export function upcomingChanges(changes: readonly ChangeDto[], today: IsoDate): ChangeDto[] {
  const waiting = new Set(awaitingAnswer(changes, today).map((c) => c.id));
  return changes
    .filter((c) => (c.status === 'CONFIRMED' || c.status === 'APPLIED') && compareIsoDates(c.date, today) >= 0 && !waiting.has(c.id))
    .sort(byDateAndPair);
}

/** Скільки часу є, щоб передумати: стільки ж живе сповіщення з «Скасувати». */
export const REPLY_UNDO_MS = 8_000;

/**
 * Пара заміни вже скінчилася: дата в минулому або сьогодні після дзвінка з останньої пари заміни.
 * Без дзвінків на сьогодні не знаємо — тоді ні. Відмовитися від такої заміни вже нічого не змінить.
 */
export function changePassed(
  change: Pick<ChangeDto, 'date' | 'pairTo'>,
  today: IsoDate,
  clock?: { bells: readonly { pair: number; endsAt: string }[]; minutes: number } | null,
): boolean {
  if (compareIsoDates(change.date, today) < 0) return true;
  if (change.date !== today || !clock) return false;
  const slot = clock.bells.find((s) => s.pair === change.pairTo);
  return slot ? clock.minutes >= timeToMinutes(slot.endsAt) : false;
}

/**
 * Найтерміновіший рядок — єдиний із заповненою кнопкою: прохання з найближчим строком відповіді (строк
 * стоїть першим рядком і пояснює, чому саме воно). Немає відкритих строків — немає й заповненої кнопки:
 * без пояснення вона лише вносила б нерівність між однаковими рядками. Прохання про пару, що вже минула,
 * не найтерміновіше: у його рядку лише «Підтверджую» без «Не можу», і заповнена кнопка там збивала б ієрархію.
 */
export function mostUrgent(waiting: readonly ChangeDto[], now: Date, passed: (change: ChangeDto) => boolean = () => false): Uuid | null {
  const open = waiting
    .filter((c) => c.status === 'PENDING_CONFIRMATION' && c.confirmDeadline && new Date(c.confirmDeadline).getTime() > now.getTime() && !passed(c))
    .sort((a, b) => new Date(a.confirmDeadline ?? 0).getTime() - new Date(b.confirmDeadline ?? 0).getTime());
  return open[0]?.id ?? null;
}

/** «о 09:40», але «об 11:00»: перед «одинадцятій» — «об», як кажуть уголос. */
export function atClock(time: string): string {
  return `${time.startsWith('11:') ? 'об' : 'о'} ${time}`;
}

/**
 * Найближча сьогоднішня пара серед схованих рядків — про неї скаже кнопка «Ще …»: строк відповіді на завтра
 * може стояти першим, а пара за годину не має губитися за згортанням. Минулі пари не беремо (на них уже
 * не встигнути), а опрацьовані сюди не потрапляють: список уже без них.
 */
export function nearestTodayHidden(hidden: readonly ChangeDto[], today: IsoDate, passed: (change: ChangeDto) => boolean = () => false): ChangeDto | null {
  return hidden.filter((change) => change.date === today && !passed(change)).sort(byDateAndPair)[0] ?? null;
}
