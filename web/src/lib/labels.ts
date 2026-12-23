import type {
  AbsenceReasonCategory,
  ChangeKind,
  ChangeStatus,
  EntityType,
  LessonKind,
  LessonViewKind,
  Parity,
  ReasonCode,
  RoomType,
  WeekParity,
} from '@/api/types';

/** Назви днів тижня, індекс 1 = понеділок (ISO). */
export const WEEKDAY_NAMES = [
  '',
  'понеділок',
  'вівторок',
  'середа',
  'четвер',
  'пʼятниця',
  'субота',
  'неділя',
] as const;

export const WEEKDAY_SHORT = ['', 'Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Нд'] as const;

/** Знахідний відмінок — після «на»: «на середу», «на пʼятницю». */
export const WEEKDAY_ACCUSATIVE = ['', 'понеділок', 'вівторок', 'середу', 'четвер', 'пʼятницю', 'суботу', 'неділю'] as const;

/** Родовий відмінок — після «до»: «до понеділка», «до середи». */
export const WEEKDAY_GENITIVE = ['', 'понеділка', 'вівторка', 'середи', 'четверга', 'пʼятниці', 'суботи', 'неділі'] as const;

/** Родовий відмінок: «19 жовтня». */
export const MONTHS_GENITIVE = [
  'січня',
  'лютого',
  'березня',
  'квітня',
  'травня',
  'червня',
  'липня',
  'серпня',
  'вересня',
  'жовтня',
  'листопада',
  'грудня',
] as const;

/** Скорочені назви місяців (родовий відмінок, як у CLDR для «uk»): «11 лист.». */
export const MONTHS_SHORT = ['січ.', 'лют.', 'бер.', 'квіт.', 'трав.', 'черв.', 'лип.', 'серп.', 'вер.', 'жовт.', 'лист.', 'груд.'] as const;

export const MONTHS_NOMINATIVE = [
  'січень',
  'лютий',
  'березень',
  'квітень',
  'травень',
  'червень',
  'липень',
  'серпень',
  'вересень',
  'жовтень',
  'листопад',
  'грудень',
] as const;

export function weekdayName(isoWeekday: number): string {
  return WEEKDAY_NAMES[isoWeekday] ?? '';
}

export function weekdayShort(isoWeekday: number): string {
  return WEEKDAY_SHORT[isoWeekday] ?? '';
}

export function capitalize(text: string): string {
  return text.length > 0 ? text.charAt(0).toLocaleUpperCase('uk') + text.slice(1) : text;
}

export const PARITY_LABEL: Record<Parity, string> = {
  BOTH: 'щотижня',
  NUMERATOR: 'чисельник',
  DENOMINATOR: 'знаменник',
};

/** Пояснення для підказки над бейджем парності. */
export const PARITY_HINT: Record<WeekParity, string> = {
  NUMERATOR:
    'Тижні семестру чергуються: чисельник і знаменник. У чисельник проходять пари з верхнього рядка друкованого розкладу.',
  DENOMINATOR:
    'Тижні семестру чергуються: чисельник і знаменник. У знаменник проходять пари з нижнього рядка друкованого розкладу.',
};

export const LESSON_KIND_LABEL: Record<LessonKind, string> = {
  LECTURE: 'лекція',
  PRACTICE: 'практичне',
  LAB: 'лабораторна',
  SEMINAR: 'семінар',
  MIXED: 'змішане',
};

/**
 * Вид заняття для картки пари або null, коли його краще не показувати: MIXED — це «вид не відомий або
 * кілька разом» (так приходить навантаження, виведене з розкладу), і «Вид: змішане» студенту нічого не каже.
 */
export function lessonKindShown(kind: LessonKind | null | undefined): string | null {
  if (!kind || kind === 'MIXED') return null;
  return LESSON_KIND_LABEL[kind] ?? null;
}

export const LESSON_VIEW_KIND_LABEL: Record<LessonViewKind, string> = {
  REGULAR: 'За розкладом',
  SUBSTITUTED: 'Заміна',
  CANCELLED: 'Пари не буде',
  ADDITIONAL: 'Додаткова пара',
  MOVED: 'Перенесено',
  ROOM_CHANGED: 'Інша аудиторія',
  BLOCK: 'Блок пар',
};

export const CHANGE_KIND_LABEL: Record<ChangeKind, string> = {
  REPLACE_TEACHER: 'Заміна викладача',
  REPLACE_DISCIPLINE: 'Заміна дисципліни',
  SWAP: 'Перестановка пар',
  CANCEL: 'Скасування пари',
  ADDITIONAL: 'Додаткова пара',
  ROOM_CHANGE: 'Зміна аудиторії',
  BLOCK: 'Блок пар',
  DISCIPLINE_FINISHED: 'Дисципліну вичитано',
  MERGE_SUBGROUPS: 'Обʼєднання підгруп',
};

export const CHANGE_STATUS_LABEL: Record<ChangeStatus, string> = {
  DRAFT: 'Чернетка',
  PENDING_CONFIRMATION: 'Чекає підтвердження',
  CONFIRMED: 'Підтверджено',
  DECLINED: 'Відхилено',
  CANCELLED: 'Скасовано',
  APPLIED: 'Внесено в розпорядження',
};

/** Скорочення причин так, як їх друкують у розпорядженні. */
export const REASON_CODE_LABEL: Record<ReasonCode, string> = {
  ABSENT: 'Відп.',
  MUTUAL: 'Зв.зам.',
  FINISHED: 'Вичит.',
  BUSINESS_TRIP: 'Відр.',
  OTHER: 'Інше',
};

export const REASON_CODE_HINT: Record<ReasonCode, string> = {
  ABSENT: 'Викладач відсутній',
  MUTUAL: 'Взаємна заміна',
  FINISHED: 'Години дисципліни вичитано',
  BUSINESS_TRIP: 'Відрядження',
  OTHER: 'Інша причина',
};

/**
 * Скорочення з розпорядження («Зв.зам.») — словами («взаємна заміна»): у публічній картці й у підписі для читача
 * екрана кодів не лишаємо. Невідомий текст — як є.
 */
export function reasonInWords(text: string): string {
  const code = (Object.keys(REASON_CODE_LABEL) as Array<keyof typeof REASON_CODE_LABEL>).find(
    (key) => REASON_CODE_LABEL[key].toLocaleLowerCase('uk') === text.trim().toLocaleLowerCase('uk'),
  );
  return code ? REASON_CODE_HINT[code].toLocaleLowerCase('uk') : text;
}

/**
 * Пару зняла вичитана дисципліна: після публікації «Вичит.» core скасовує всі пізніші пари цієї дисципліни групи в
 * семестрі (kind CANCELLED, reasonText «Вичит.»). Такої пари вже не буде ніколи, а не лише цього дня.
 */
export function isFinishedLesson(lesson: { kind: LessonViewKind; reasonText?: string | null }): boolean {
  return lesson.kind === 'CANCELLED' && lesson.reasonText?.trim().toLocaleLowerCase('uk') === REASON_CODE_LABEL.FINISHED.toLocaleLowerCase('uk');
}

/** Слово стану заняття: «Заміна», «Пари не буде», а для пари вичитаної дисципліни — «Вичитано». */
export function lessonStateLabel(lesson: { kind: LessonViewKind; reasonText?: string | null }): string {
  return isFinishedLesson(lesson) ? 'Вичитано' : LESSON_VIEW_KIND_LABEL[lesson.kind];
}

export const ABSENCE_REASON_LABEL: Record<AbsenceReasonCategory, string> = {
  SICK_LEAVE: 'Лікарняний',
  VACATION: 'Відпустка',
  BUSINESS_TRIP: 'Відрядження',
  PERSONAL: 'Особисті обставини',
  OTHER: 'Інше',
};

/** Куди веде посилання на групу, викладача чи аудиторію: «розклад групи». Читач екрана чує це після назви. */
export const ENTITY_SCHEDULE: Record<EntityType, string> = {
  GROUP: 'розклад групи',
  TEACHER: 'розклад викладача',
  ROOM: 'розклад аудиторії',
};

/**
 * Підказка до посилання на розклад — однакова скрізь (картка заняття, «Нещодавно», заміни, облік):
 * коротко й тихо, «Розклад викладача», з уточненням — «Розклад групи на цей день».
 */
export function openScheduleHint(type: EntityType, when?: string): string {
  const text = `${ENTITY_SCHEDULE[type]}${when ? ` ${when}` : ''}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export const ROOM_TYPE_LABEL: Record<RoomType, string> = {
  CLASSROOM: 'аудиторія',
  COMPUTER_LAB: 'компʼютерний клас',
  LAB: 'лабораторія',
  GYM: 'спортзал',
  SPORTS_GROUND: 'спортмайданчик',
  OTHER: 'приміщення',
};

const pluralRules = new Intl.PluralRules('uk');

/**
 * Українська множина: plural(3, ['пара', 'пари', 'пар']) → «пари».
 * Форми: [одна, кілька, багато].
 */
export function plural(count: number, forms: readonly [one: string, few: string, many: string]): string {
  const rule = pluralRules.select(count);
  if (rule === 'one') return forms[0];
  if (rule === 'few') return forms[1];
  return forms[2];
}

export function countLabel(count: number, forms: readonly [string, string, string]): string {
  return `${count}\u00a0${plural(count, forms)}`;
}

export const PAIR_FORMS = ['пара', 'пари', 'пар'] as const;
export const SEAT_FORMS = ['місце', 'місця', 'місць'] as const;
/** Знахідний після дієслова: «Зачепить 1 пару», «Показано 2 пари». */
export const PAIR_FORMS_ACC = ['пару', 'пари', 'пар'] as const;
/** Родовий після прийменника: «для 1 пари», «з 2 пар». */
export const PAIR_FORMS_GEN = ['пари', 'пар', 'пар'] as const;
export const MINUTE_FORMS = ['хвилина', 'хвилини', 'хвилин'] as const;

const MINUTES_PER_DAY = 24 * 60;

/**
 * «23 хв», «1 год 5 хв» — для зворотного відліку. Від доби — дні й години без хвилин: «6 дн 6 год»
 * читається одним поглядом, а «150 год 53 хв» — ні.
 */
export function durationLabel(totalMinutes: number): string {
  const minutes = Math.max(0, Math.round(totalMinutes));
  if (minutes < 60) return `${minutes}\u00a0хв`;
  if (minutes >= MINUTES_PER_DAY) {
    const days = Math.floor(minutes / MINUTES_PER_DAY);
    const hours = Math.floor((minutes % MINUTES_PER_DAY) / 60);
    return hours === 0 ? `${days}\u00a0дн` : `${days}\u00a0дн ${hours}\u00a0год`;
  }
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0 ? `${hours}\u00a0год` : `${hours}\u00a0год ${rest}\u00a0хв`;
}

/** «2 пара», «1–4 пари» (блок). */
export function pairLabel(from: number, to?: number | null): string {
  if (to != null && to !== from) return `${from}–${to} пари`;
  return `${from} пара`;
}

/** Підгрупа: 0 — уся група. */
export function subgroupLabel(subgroup: number): string | null {
  return subgroup > 0 ? `${subgroup} підгрупа` : null;
}
