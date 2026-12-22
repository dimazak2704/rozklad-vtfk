/**
 * Чиста логіка сторінок розкладу: підгрупи, перелік змін тижня, текст «Поділитися», зайнятість аудиторії.
 */
import { noLessonsReasons } from '@/components/schedule/practice';
import type { BellSlotDto, DayDto, IsoDate, LessonView, PublicRoomDto, RoomRef, ScheduleDto, SemesterRef } from '@/api/types';
import { compareIsoDates, diffDays, formatWeekdayDate, startOfWeek } from '@/lib/date';
import {
  capitalize,
  countLabel,
  isFinishedLesson,
  lessonStateLabel,
  PARITY_LABEL,
  REASON_CODE_HINT,
  reasonInWords,
  ROOM_TYPE_LABEL,
  SEAT_FORMS,
} from '@/lib/labels';
import { pairOrdinalGenitive, plainHyphens } from '@/lib/ordinal';
import { asSentence, isChangedLesson, lessonCounterpart, roomLabel, vacatedPairs, type Perspective } from '@/lib/schedule';
import { formatTeacherName, type TeacherNameOptions } from '@/lib/teacher-name';

/** «Компʼютерний клас · 30 місць · корпус 2», «Спортзал · до 3 груп одночасно»; невідоме не показуємо. */
export function roomDetails(room: PublicRoomDto): string {
  return [
    capitalize(ROOM_TYPE_LABEL[room.type]),
    room.capacity ? countLabel(room.capacity, SEAT_FORMS) : null,
    room.maxParallel > 1 ? `до ${room.maxParallel} груп одночасно` : null,
    room.building ? `корпус: ${room.building}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** Номери підгруп, що трапляються в розкладі (для перемикача «Уся група · 1 п/г · 2 п/г»). */
export function subgroupsIn(schedule: ScheduleDto | undefined): number[] {
  const numbers = new Set<number>();
  for (const day of schedule?.days ?? []) for (const lesson of day.lessons) if (lesson.subgroup > 0) numbers.add(lesson.subgroup);
  return [...numbers].sort((a, b) => a - b);
}

/** Лише пари всієї групи та обраної підгрупи. */
export function filterBySubgroup(schedule: ScheduleDto, subgroup: number | null): ScheduleDto {
  if (subgroup === null) return schedule;
  return {
    ...schedule,
    days: schedule.days.map((day) => ({
      ...day,
      lessons: day.lessons.filter((lesson) => lesson.subgroup === 0 || lesson.subgroup === subgroup),
    })),
  };
}

/**
 * Розклад аудиторії без самої аудиторії в кожній клітинці: «ауд. 301» тридцять разів на сторінці 301 — шум.
 * Лишаємо її лише там, де вона щось каже: пару перенесли сюди з іншої аудиторії (видно закреслену стару).
 */
export function withoutOwnRoom(schedule: ScheduleDto, roomId: string): ScheduleDto {
  return {
    ...schedule,
    days: schedule.days.map((day) => ({
      ...day,
      lessons: day.lessons.map((lesson) =>
        lesson.room?.id === roomId && lesson.kind !== 'ROOM_CHANGED' ? { ...lesson, room: null } : lesson,
      ),
    })),
  };
}

/** Сама аудиторія сторінки (з типом) з будь-якого її заняття; null — цього тижня занять у ній немає. */
export function ownRoomOf(schedule: ScheduleDto | undefined, roomId: string): RoomRef | null {
  for (const day of schedule?.days ?? []) {
    for (const lesson of day.lessons) {
      if (lesson.room?.id === roomId) return lesson.room;
    }
  }
  return null;
}

/**
 * Що викладач веде найчастіше: «СТП, ДК» — рядок контексту під прізвищем, щоб сторінка викладача не була
 * голим словом. Рахуються лише заняття за розкладом (і в іншій аудиторії): заміна, додаткова пара чи перенесення
 * не робить дисципліну «його» — одна заміна з ФВ не означає, що він веде ФВ. Лише коли інших занять немає
 * (тиждень самих замін), беруться вони. Скасовані пари не рахуються; не більше `limit` дисциплін; `full` — повні назви.
 */
export function mainDisciplines(schedule: ScheduleDto | undefined, limit = 3, form: 'short' | 'full' = 'short'): string[] {
  const lessons = (schedule?.days ?? []).flatMap((day) => day.lessons).filter((lesson) => lesson.kind !== 'CANCELLED');
  const own = lessons.filter((lesson) => lesson.kind === 'REGULAR' || lesson.kind === 'ROOM_CHANGED');
  const counts = new Map<string, number>();
  for (const lesson of own.length > 0 ? own : lessons) {
    const name = form === 'full' ? lesson.discipline.name || lesson.discipline.shortName : lesson.discipline.shortName || lesson.discipline.name;
    if (name) counts.set(name, (counts.get(name) ?? 0) + 1);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0], 'uk'))
    .slice(0, limit)
    .map(([name]) => name);
}

/** Стільки знаків підзаголовка вміщається в один рядок на 320 px, поруч із кнопкою «⋯». */
export const PHONE_LINE = 26;

/** «Веде Матем., Укр.мова» для телефона: стільки назв (найчастіші — перші), скільки вміщається в рядок, але не менше однієї. */
export function phoneLine(prefix: string, names: readonly string[]): string {
  let line = `${prefix} ${names[0] ?? ''}`.trim();
  for (const name of names.slice(1)) {
    if (`${line}, ${name}`.length > PHONE_LINE) break;
    line = `${line}, ${name}`;
  }
  return line;
}

/**
 * Рядок контексту аудиторії: «Цього тижня тут КМ, АСД» (на іншому тижні — «На тижні тут …», `currentWeek`), коли
 * це справді всі дисципліни тижня, і «Найчастіше тут: КМ, АСД, КБ», коли в сітці є й інші (заміни, рідші пари) — інакше
 * рядок читався б як повний список. `onPhone` — «Тут КМ, АСД» чи «Найчастіше: КМ, АСД», в один рядок.
 */
export function roomDisciplinesLine(schedule: ScheduleDto | undefined, currentWeek: boolean, onPhone = false): string | undefined {
  const top = mainDisciplines(schedule);
  if (top.length === 0) return undefined;
  const all = new Set(
    (schedule?.days ?? [])
      .flatMap((day) => day.lessons)
      .filter((lesson) => lesson.kind !== 'CANCELLED')
      .map((lesson) => lesson.discipline.shortName || lesson.discipline.name)
      .filter(Boolean),
  );
  const names = top.join(', ');
  if (onPhone) return all.size > top.length || `Тут ${names}`.length > PHONE_LINE ? phoneLine('Найчастіше:', top) : `Тут ${names}`;
  return all.size > top.length ? `Найчастіше тут: ${names}` : `${currentWeek ? 'Цього тижня' : 'На тижні'} тут ${names}`;
}

export interface ChangedLesson {
  day: DayDto;
  lesson: LessonView;
  /** Остання пара блоку («1–4»), коли одна зміна (блок пар) займає кілька пар поспіль. */
  pairTo?: number;
  /** Пара, яку звільнило перенесення `lesson` («Пари не буде» на старому місці); інакше немає. */
  vacatedPair?: number;
}

/**
 * Змінені заняття в порядку днів і пар; блок пар однієї зміни — одним рядком. Пара, звільнена перенесенням,
 * — окремим рядком, як і в розпорядженні («1 пара · Заміна» і «2 пара · Пари не буде»): сітка показує обидві
 * клітинки, тож і лічильник «N заміни» рахує обидві.
 */
export function changedLessons(schedule: ScheduleDto | undefined): ChangedLesson[] {
  const out: ChangedLesson[] = [];
  for (const day of schedule?.days ?? []) {
    const entries: Array<{ pair: number; lesson: LessonView; vacatedPair?: number }> = [
      ...day.lessons.filter(isChangedLesson).map((lesson) => ({ pair: lesson.pair, lesson })),
      ...[...vacatedPairs(day.lessons)].flatMap(([pair, moved]) => moved.map((lesson) => ({ pair, lesson, vacatedPair: pair }))),
    ].sort((a, b) => a.pair - b.pair || a.lesson.subgroup - b.lesson.subgroup);
    for (const { lesson, vacatedPair } of entries) {
      if (vacatedPair !== undefined) {
        out.push({ day, lesson, vacatedPair });
        continue;
      }
      const last = out.at(-1);
      if (
        lesson.kind === 'BLOCK' &&
        last &&
        last.day.date === day.date &&
        last.vacatedPair === undefined &&
        last.lesson.kind === 'BLOCK' &&
        last.lesson.changeId != null &&
        last.lesson.changeId === lesson.changeId &&
        last.lesson.subgroup === lesson.subgroup &&
        (last.pairTo ?? last.lesson.pair) + 1 === lesson.pair
      ) {
        last.pairTo = lesson.pair;
        continue;
      }
      out.push({ day, lesson });
    }
  }
  return out;
}

function who(discipline: string | undefined | null, teacher: string | undefined | null): string {
  return [discipline, teacher].filter(Boolean).join(', ');
}

/** Що стояло на місці заміни — лише те, що змінилося: «СТП, Кренцін М. Д.» або самий викладач. */
function replacedBy({ original, ...lesson }: LessonView, names: TeacherNameOptions): string {
  return who(
    original?.discipline && original.discipline.id !== lesson.discipline.id ? original.discipline.shortName : null,
    original?.teacher && original.teacher.id !== lesson.teacher?.id ? formatTeacherName(original.teacher, 'grid', names) : null,
  );
}

/** Що змінилося, одним рядком: «НДЕКСМ, Непийвода М. В. замість СТП, Кренцін М. Д.». */
export function changeSummary(lesson: LessonView, names: TeacherNameOptions = {}): string {
  const original = lesson.original;
  switch (lesson.kind) {
    case 'SUBSTITUTED': {
      const disciplineChanged = Boolean(original?.discipline && original.discipline.id !== lesson.discipline.id);
      const before = replacedBy(lesson, names);
      const after = who(disciplineChanged ? lesson.discipline.shortName : null, lesson.teacher ? formatTeacherName(lesson.teacher, 'grid', names) : null);
      return before ? `${after || lesson.discipline.shortName} замість ${before}` : `${lesson.discipline.shortName}: заміна`;
    }
    case 'CANCELLED':
      return `${lesson.discipline.shortName}: ${isFinishedLesson(lesson) ? 'вичитано' : 'пари не буде'}`;
    case 'ADDITIONAL':
      return `додаткова пара: ${who(lesson.discipline.shortName, lesson.teacher ? formatTeacherName(lesson.teacher, 'grid', names) : null)}`;
    case 'ROOM_CHANGED':
      return `${lesson.discipline.shortName}: ${roomLabel(original?.room?.name) ?? 'аудиторія'} → ${roomLabel(lesson.room?.name) ?? '?'}`;
    case 'MOVED':
      return original?.pair ? `${lesson.discipline.shortName}: перенесено з ${pairOrdinalGenitive(original.pair)} пари` : `${lesson.discipline.shortName}: перенесено`;
    case 'BLOCK':
      return `блок пар: ${lesson.discipline.shortName}`;
    case 'REGULAR':
      return lesson.discipline.shortName;
  }
}

/**
 * Що сталося з парою, для чату: «(взаємна заміна, було СТП, Кренцін М. Д.)». Хто веде тепер, рядок уже сказав, а
 * причина — словами: скорочень розпорядження («Зв.зам.») у чаті не розшифрує ніхто.
 */
function shareNote(lesson: LessonView, names: TeacherNameOptions): string {
  if (lesson.kind === 'REGULAR') return '';
  const finished = isFinishedLesson(lesson);
  // «(години дисципліни вичитано)» після «вичитано» лише повторило б те саме
  const reason = lesson.reasonText && !finished ? reasonInWords(lesson.reasonText) : null;
  if (lesson.kind === 'CANCELLED') return `${finished ? ' — вичитано, пари не буде' : ' — пари не буде'}${reason ? ` (${reason})` : ''}`;
  const from = lesson.kind === 'MOVED' ? lesson.original?.pair : null;
  const before = lesson.kind === 'SUBSTITUTED' ? replacedBy(lesson, names) : null;
  const mutual = lesson.kind === 'SUBSTITUTED' && reason === REASON_CODE_HINT.MUTUAL.toLocaleLowerCase('uk');
  const what = [
    mutual ? reason : `${lessonStateLabel(lesson).toLocaleLowerCase('uk')}${from ? ` з ${plainHyphens(pairOrdinalGenitive(from))} пари` : ''}`,
    before ? `було ${before}` : null,
  ];
  return ` (${what.filter(Boolean).join(', ')}${reason && !mutual ? `; ${reason}` : ''})`;
}

/** Рядок заняття для тексту «Поділитися»: «2 пара, 09:40 — СТП, Кренцін М. Д., ауд. 301». */
function lessonLine(lesson: LessonView, perspective: Perspective, names: TeacherNameOptions): string {
  const counterpart = lessonCounterpart(lesson, perspective, names);
  const parts = [lesson.discipline.shortName, counterpart, roomLabel(lesson.room?.name)].filter(Boolean).join(', ');
  const subgroup = lesson.subgroup > 0 ? ` (${lesson.subgroup} п/г)` : '';
  const online = lesson.online ? ', онлайн' : '';
  const at = lesson.startsAt ? `, ${lesson.startsAt}` : '';
  return `${lesson.pair} пара${at} — ${parts}${subgroup}${online}${shareNote(lesson, names)}`;
}

/**
 * Текст для Web Share: день, парність і всі пари з часом і змінами — щоб у чаті групи все було видно
 * навіть без переходу за посиланням. Немає пар — причина з календаря (практика, сесія, канікули), якщо він її знає:
 * «не навчальний день» у групи на національному спротиві звучало б як вихідний.
 */
export function dayShareText(label: string, day: DayDto | undefined, perspective: Perspective, names: TeacherNameOptions = {}): string {
  if (!day) return `Розклад: ${label}`;
  const date = formatWeekdayDate(day.date).toLocaleLowerCase('uk');
  // поза семестром парності немає — не вигадуємо її в тексті
  const header = day.parity ? `${label} — ${date} (${PARITY_LABEL[day.parity]})` : `${label} — ${date}`;
  const lessons = [...day.lessons].sort((a, b) => a.pair - b.pair || a.subgroup - b.subgroup);
  if (!day.studyDay || lessons.length === 0) {
    const reasons = noLessonsReasons([day], perspective);
    if (reasons.length > 0) return `${header}: пар немає. ${asSentence(reasons.join('; '))}`;
    return `${header}: ${day.studyDay ? 'пар немає' : 'не навчальний день'}.`;
  }
  return [header, ...lessons.map((lesson) => lessonLine(lesson, perspective, names))].join('\n');
}

export function dayOf(schedule: ScheduleDto | undefined, date: IsoDate): DayDto | undefined {
  return schedule?.days.find((day) => day.date === date);
}

/** Пари, які на дату справді відбудуться (скасовані не рахуємо) — для лінії «зараз». */
export function activePairs(day: DayDto | undefined): number[] {
  return [...new Set((day?.lessons ?? []).filter((lesson) => lesson.kind !== 'CANCELLED').map((lesson) => lesson.pair))].sort(
    (a, b) => a - b,
  );
}

export interface Occupancy {
  /** Зайняті пари тижня (з урахуванням змін). */
  busy: number;
  /** Усі пари тижня за дзвінками. */
  total: number;
  /** Зайнятість по днях: номер пари → чи зайнята. */
  days: Array<{ date: IsoDate; weekday: number; pairs: Array<{ pair: number; busy: boolean }> }>;
}

/**
 * Зайнятість аудиторії: скільки пар тижня в ній проходять заняття. Скасовані, ті, що переїхали
 * в іншу аудиторію, й онлайн-заняття не займають її (DOMAIN §5: онлайн-заняття лише памʼятає
 * аудиторію, як-от 3ОБ у 403, поки там сидить 1ОП2 за розпорядженням №35).
 */
export function roomOccupancy(schedule: ScheduleDto, roomId: string, pairsPerWeekday: (weekday: number) => number): Occupancy {
  let busy = 0;
  let total = 0;
  const days = schedule.days
    .filter((day) => day.studyDay)
    .map((day) => {
      const count = pairsPerWeekday(day.weekday);
      const occupied = new Set(
        day.lessons
          .filter((lesson) => lesson.kind !== 'CANCELLED' && !lesson.online && lesson.room?.id === roomId)
          .map((lesson) => lesson.pair),
      );
      const pairs = Array.from({ length: count }, (_, index) => ({ pair: index + 1, busy: occupied.has(index + 1) }));
      busy += pairs.filter((p) => p.busy).length;
      total += count;
      return { date: day.date, weekday: day.weekday, pairs };
    });
  return { busy, total, days };
}

/**
 * Номер навчального тижня семестру для дати (тиждень 1 містить дату початку, DOMAIN §2) або null поза семестром.
 */
export function semesterWeekOf(date: IsoDate, semester: Pick<SemesterRef, 'startsOn' | 'endsOn'> | undefined | null): number | null {
  if (!semester) return null;
  const first = startOfWeek(semester.startsOn);
  if (compareIsoDates(startOfWeek(date), first) < 0 || compareIsoDates(date, semester.endsOn) > 0) return null;
  return Math.floor(diffDays(first, startOfWeek(date)) / 7) + 1;
}

/** «Відп.» → «Викладач відсутній»: розшифровка скорочень розпорядження (DOMAIN §7) для підказок. */
const REASON_BY_SHORT: Readonly<Record<string, string>> = {
  'Відп.': REASON_CODE_HINT.ABSENT,
  'Зв.зам.': REASON_CODE_HINT.MUTUAL,
  'Вичит.': REASON_CODE_HINT.FINISHED,
  'Відр.': REASON_CODE_HINT.BUSINESS_TRIP,
};

export function reasonHint(reason: string | null | undefined): string | null {
  if (!reason) return null;
  return REASON_BY_SHORT[reason.trim()] ?? null;
}

/** Час пари за дзвінками дня: «09:40–10:40» або null. */
export function pairTime(bells: readonly BellSlotDto[] | undefined, pair: number): string | null {
  const slot = bells?.find((s) => s.pair === pair);
  return slot ? `${slot.startsAt}–${slot.endsAt}` : null;
}
