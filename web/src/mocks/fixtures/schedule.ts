/**
 * Генератор ScheduleDto для мок-API: матеріалізує опублікований шаблон на дати (DOMAIN §6) —
 * парність тижня, практика групи прибирає її заняття, дистанційний режим позначає заняття online.
 * Детермінований: ті самі вхідні дані дають ті самі id і порядок.
 */
import type {
  CalendarPeriodDto,
  DayDto,
  EntityType,
  IsoDate,
  LessonView,
  PeriodEffect,
  PracticeDto,
  ScheduleDto,
  ScheduleOwner,
  TemplateLessonDto,
  Uuid,
  Weekday,
} from '@/api/types';
import { addDays, compareIsoDates, diffDays, isIsoDate, isoWeekday } from '@/lib/date';
import { weekdayName } from '@/lib/labels';
import { mockId } from '../ids';
import { bellSlots, CALENDAR_PERIODS, closesLessons, isStudyDay, parityOn, periodEffect, periodsOn } from './calendar';
import { findGroup, findRoom, findTeacher } from './catalog';
import { TEMPLATE_LESSONS } from './timetable';

/** Контракт: розклад не більше ніж на 31 день (CONTRACTS §1). */
export const MAX_SCHEDULE_DAYS = 31;

export interface ScheduleOptions {
  /**
   * Зміни поверх шаблону: отримує всі заняття дати (усіх груп) і повертає новий список, тож заміна
   * видна і групі, і обом викладачам. Області «Заміни» й «Розпорядження» підключають сюди свої сховища.
   */
  overlay?: (date: IsoDate, lessons: LessonView[]) => LessonView[];
  /** Інший шаблон (наприклад, чернетка версії) замість опублікованого. */
  template?: readonly TemplateLessonDto[];
  /** Календарні періоди з керівниками практики (сховище мок-API); без них — демо-періоди. */
  periods?: readonly CalendarPeriodDto[];
}

const UK = new Intl.Collator('uk');

/** «ПОНЕДІЛОК», «ПʼЯТНИЦЯ» — як у заголовку розпорядження. */
export function weekdayLabel(date: IsoDate): string {
  return weekdayName(isoWeekday(date)).toLocaleUpperCase('uk');
}

function compareLessons(a: LessonView, b: LessonView): number {
  return a.pair - b.pair || a.subgroup - b.subgroup || UK.compare(a.group.code, b.group.code);
}

/** Усі заняття дати (усіх груп): шаблон за днем тижня й парністю, без практики, з дистанційним режимом. */
export function lessonsOn(date: IsoDate, options: ScheduleOptions = {}): LessonView[] {
  if (!isStudyDay(date)) return [];
  const weekday = isoWeekday(date) as Weekday;
  const parity = parityOn(date);
  const bells = new Map(bellSlots(weekday).map((slot) => [slot.pair, slot]));
  const lessons: LessonView[] = [];
  for (const template of options.template ?? TEMPLATE_LESSONS) {
    if (template.weekday !== weekday || (template.parity !== 'BOTH' && template.parity !== parity)) continue;
    const group = findGroup(template.group.id);
    if (!group) throw new Error(`Мок-дані неузгоджені: невідома група ${template.group.code}`);
    const periods = periodsOn(date, group, options.periods ?? CALENDAR_PERIODS);
    // DOMAIN §2: вихідний чи період «група не на парах» (практика, НС) прибирає заняття групи
    if (periods.some(closesLessons)) continue;
    const bell = bells.get(template.pair);
    if (!bell) throw new Error(`Мок-дані неузгоджені: немає дзвінка на ${template.pair} пару (день ${weekday})`);
    lessons.push({
      id: mockId('lesson', `${template.id}@${date}`),
      pair: template.pair,
      startsAt: bell.startsAt,
      endsAt: bell.endsAt,
      discipline: template.discipline,
      teacher: template.teacher ?? null,
      room: template.room ?? null,
      group: template.group,
      subgroup: template.subgroup,
      // як core: парність рядка шаблону (BOTH — щотижня)
      parity: template.parity,
      kind: 'REGULAR',
      online: template.online || periods.some((p) => periodEffect(p) === 'ONLINE' && p.studyMode === 'ONLINE'),
      original: null,
      reasonText: null,
      changeId: null,
    });
  }
  const result = options.overlay ? options.overlay(date, lessons) : lessons;
  return [...result].sort(compareLessons);
}

/** Чий розклад: група за id, викладач, аудиторія. null — такого власника немає. */
export function scheduleOwner(type: EntityType, id: Uuid): ScheduleOwner | null {
  switch (type) {
    case 'GROUP': {
      const group = findGroup(id);
      return group ? { type, id, label: group.code } : null;
    }
    case 'TEACHER': {
      const teacher = findTeacher(id);
      return teacher ? { type, id, label: teacher.shortName } : null;
    }
    case 'ROOM': {
      const room = findRoom(id);
      return room ? { type, id, label: room.name } : null;
    }
  }
}

/** Заняття власника; заміщений викладач чи звільнена аудиторія теж бачать змінене заняття. */
function belongsTo(lesson: LessonView, owner: ScheduleOwner): boolean {
  switch (owner.type) {
    case 'GROUP':
      return lesson.group.id === owner.id;
    case 'TEACHER':
      return lesson.teacher?.id === owner.id || lesson.original?.teacher?.id === owner.id;
    case 'ROOM':
      return lesson.room?.id === owner.id || lesson.original?.room?.id === owner.id;
  }
}

/**
 * Як LessonViewAssembler у core: скасоване заняття, замість якого та сама зміна поставила інше в цьому ж розкладі,
 * не показуємо — нове вже називає його «замість» (обʼєднання підгруп: у групи лишається одна пара всієї групи,
 * а викладач іншої підгрупи, у чиєму розкладі нової пари немає, бачить свою скасовану). Так само не показуємо
 * скасовану пару, яку потім повернули: поруч стоїть та сама дисципліна для тих самих студентів. Пару всієї групи
 * повертає й пара кожної з підгруп (`all` — усі заняття дня: викладач має лише одну з них).
 */
function withoutReplaced(lessons: LessonView[], all: readonly LessonView[]): LessonView[] {
  const taught = lessons.filter((lesson) => lesson.kind !== 'CANCELLED');
  const placed = new Set(taught.map((lesson) => lesson.changeId).filter(Boolean));
  const cohorts = (lesson: LessonView, among: readonly LessonView[]) =>
    new Set(
      among
        .filter(
          (other) =>
            other.kind !== 'CANCELLED' &&
            other.pair === lesson.pair &&
            other.group.id === lesson.group.id &&
            other.discipline.id === lesson.discipline.id,
        )
        .map((other) => other.subgroup),
    );
  const givenBack = (lesson: LessonView) => {
    const own = cohorts(lesson, taught);
    if (own.has(0) || own.has(lesson.subgroup)) return true;
    const everyone = cohorts(lesson, all);
    return own.size > 0 && lesson.subgroup === 0 && everyone.has(1) && everyone.has(2);
  };
  return lessons.filter((lesson) => lesson.kind !== 'CANCELLED' || !(placed.has(lesson.changeId) || givenBack(lesson)));
}

/** Порядок назв у примітці дня, як `note()` у core: вихідні й «не на парах», потім онлайн, потім позначки. */
const NOTE_ORDER: Readonly<Record<PeriodEffect, number>> = { DAY_OFF: 0, SUSPEND: 0, ONLINE: 1, INFO: 2 };

/** Примітка дня групи з календарних періодів: практика й НС, дистанційний режим, позначки. */
function groupDayNote(date: IsoDate, groupId: Uuid, periods: readonly CalendarPeriodDto[]): string | null {
  const group = findGroup(groupId);
  const titles = [...periodsOn(date, group, periods)]
    .sort((a, b) => NOTE_ORDER[periodEffect(a)] - NOTE_ORDER[periodEffect(b)])
    .map((p) => p.title);
  return titles.length > 0 ? titles.join('; ') : null;
}

/**
 * Блоки дня — періоди SUSPEND (практика, НС): група бачить свої (жодного, якщо для неї день вихідний), викладач —
 * ті, якими керує (CONTRACTS §1, DayDto.practices).
 */
function dayPractices(date: IsoDate, owner: ScheduleOwner, periods: readonly CalendarPeriodDto[]): PracticeDto[] {
  if (owner.type === 'ROOM' || !isStudyDay(date)) return [];
  const group = owner.type === 'GROUP' ? findGroup(owner.id) : undefined;
  if (owner.type === 'GROUP' && !group) return [];
  // керівник бачить блок будь-якої групи, тож для викладача беремо всі періоди дати
  const covering = owner.type === 'GROUP' ? periodsOn(date, group, periods) : periods.filter((p) => p.startsOn <= date && date <= p.endsOn);
  if (owner.type === 'GROUP' && covering.some((p) => periodEffect(p) === 'DAY_OFF')) return [];
  return covering
    .filter((p) => periodEffect(p) === 'SUSPEND' && (owner.type === 'GROUP' || (p.supervisorIds ?? []).includes(owner.id)))
    .map((p) => ({
      periodId: p.id,
      title: p.title,
      startsOn: p.startsOn,
      endsOn: p.endsOn,
      supervisors: p.supervisors ?? [],
      groups: p.scope === 'GROUPS' ? (p.groupIds ?? []).map(findGroup).filter((g) => g !== undefined).map((g) => ({ id: g.id, code: g.code, course: g.course })) : [],
      courses: p.scope === 'COURSES' ? (p.courses ?? []) : [],
      kind: p.periodKind
        ? { code: p.periodKind.code, name: p.periodKind.name, color: p.periodKind.color, effect: p.periodKind.effect }
        : { code: 'НП', name: 'Практика', color: null, effect: 'SUSPEND' },
      room: p.room ?? null,
    }));
}

/** Помилка параметрів from/to для 400 (українською) або null, якщо все гаразд. */
export function scheduleRangeError(from: string | null, to: string | null): string | null {
  if (!from || !to) return 'Вкажіть дати from і to у форматі РРРР-ММ-ДД.';
  if (!isIsoDate(from) || !isIsoDate(to)) return 'Дати мають бути у форматі РРРР-ММ-ДД.';
  if (compareIsoDates(from, to) > 0) return 'Дата from не може бути пізніше за to.';
  if (diffDays(from, to) + 1 > MAX_SCHEDULE_DAYS) return `Розклад можна отримати не більше ніж на ${MAX_SCHEDULE_DAYS} день.`;
  return null;
}

/**
 * Розклад групи, викладача чи аудиторії на проміжок дат (лише пн–пт: DayDto.weekday 1..5).
 * Повертає null для невідомого власника; межі дат перевіряє scheduleRangeError.
 */
export function buildSchedule(
  type: EntityType,
  id: Uuid,
  from: IsoDate,
  to: IsoDate,
  options: ScheduleOptions = {},
): ScheduleDto | null {
  const owner = scheduleOwner(type, id);
  if (!owner) return null;
  const days: DayDto[] = [];
  for (let date = from; compareIsoDates(date, to) <= 0; date = addDays(date, 1)) {
    const weekday = isoWeekday(date);
    if (weekday > 5) continue;
    // як core: для групи день не навчальний і тоді, коли її пари знімає період (вихідний, практика, НС)
    const group = owner.type === 'GROUP' ? findGroup(owner.id) : undefined;
    const studyDay = isStudyDay(date) && !(group && periodsOn(date, group, options.periods ?? CALENDAR_PERIODS).some(closesLessons));
    const all = studyDay ? lessonsOn(date, options) : [];
    days.push({
      date,
      weekday: weekday as Weekday,
      weekdayLabel: weekdayLabel(date),
      parity: parityOn(date),
      studyDay,
      note: owner.type === 'GROUP' ? groupDayNote(date, owner.id, options.periods ?? CALENDAR_PERIODS) : null,
      lessons: studyDay ? withoutReplaced(all.filter((lesson) => belongsTo(lesson, owner)), all) : [],
      practices: dayPractices(date, owner, options.periods ?? CALENDAR_PERIODS),
    });
  }
  return { owner, from, to, days };
}
