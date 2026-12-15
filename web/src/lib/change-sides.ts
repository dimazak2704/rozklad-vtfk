/**
 * Що ставить зміна, по підгрупах. Звичайна зміна має одну сторону (`new`) для своєї когорти; зміна, що поділила пару
 * всієї групи на підгрупи (Зв.зам. дисципліною, що йде підгрупами), — дві: `new` для 1 підгрупи і `secondSubgroup`
 * для 2-ї. Решта коду питає звідси, а не з `change.new`, щоб не загубити другу підгрупу.
 */
import type { ChangeDto, ChangeParties, RoomRef, TeacherRef, Uuid } from '@/api/types';

export interface ChangeSide {
  /** 0 — уся група; 1, 2 — підгрупа. */
  subgroup: number;
  parties: ChangeParties;
}

type SidesSource = Pick<ChangeDto, 'subgroup' | 'new' | 'secondSubgroup'>;

/** Пару всієї групи поділено на підгрупи. */
export function isSplitChange(change: Pick<ChangeDto, 'secondSubgroup'>): boolean {
  return Boolean(change.secondSubgroup);
}

export function changeSides(change: SidesSource): ChangeSide[] {
  if (!change.secondSubgroup) return [{ subgroup: change.subgroup, parties: change.new }];
  return [
    { subgroup: 1, parties: change.new },
    { subgroup: 2, parties: change.secondSubgroup },
  ];
}

/** Сторона, яку веде викладач (кабінет: моя підгрупа); не знайшли чи не знаємо викладача — перша. */
export function changeSideOf(change: SidesSource, teacherId?: Uuid | null): ChangeSide {
  const sides = changeSides(change);
  return (teacherId ? sides.find((side) => side.parties.teacher?.id === teacherId) : undefined) ?? (sides[0] as ChangeSide);
}

type RoomSource = Pick<ChangeDto, 'new' | 'original' | 'secondSubgroup'>;

/**
 * Аудиторія сторони зміни — як ChangeEffectPlanner у core (DOMAIN §7). Звичайна зміна й 1 підгрупа поділеної пари:
 * вказана аудиторія, а без неї — аудиторія пари (скасована пара всієї групи її звільняє). 2 підгрупа — лише вказана:
 * одна аудиторія двох занять не вміщує, тож без неї аудиторію ще не призначено (null).
 */
export function changeSideRoom(change: RoomSource, side: Pick<ChangeSide, 'subgroup' | 'parties'>): RoomRef | null {
  if (isSplitChange(change) && side.subgroup === 2) return side.parties.room ?? null;
  return side.parties.room ?? change.original.room ?? null;
}

/**
 * Значення обох підгруп поділеної пари одним рядком розпорядження — як ChangeRows.bySubgroup у core:
 * «Гарболінська/Прокопчук», «6/12», без значення — порожня сторона («6/»), однакові — один раз, обох немає — null.
 */
export function bySubgroupText(first: string | null | undefined, second: string | null | undefined): string | null {
  const a = first ?? null;
  const b = second ?? null;
  if (a === null && b === null) return null;
  if (a === b) return a;
  return `${a ?? ''}/${b ?? ''}`;
}

/** Нові викладачі зміни: один, а для поділу на підгрупи — обидва (без повторів). */
export function changeTeachers(change: SidesSource): TeacherRef[] {
  const out: TeacherRef[] = [];
  for (const side of changeSides(change)) {
    const teacher = side.parties.teacher;
    if (teacher && !out.some((t) => t.id === teacher.id)) out.push(teacher);
  }
  return out;
}

/** Чи веде викладач пару зміни (будь-яку з підгруп). */
export function changeHasTeacher(change: SidesSource, teacherId: Uuid | null | undefined): boolean {
  return Boolean(teacherId) && changeTeachers(change).some((t) => t.id === teacherId);
}

type JoinSource = Pick<ChangeDto, 'joinLessonId' | 'joinedOriginal'>;

/**
 * Пари обох підгруп обʼєднано в одну пару всієї групи іншої дисципліни (Ін.мова «Крисак Л./Харченко О.» → ТМС):
 * `original` — обрана пара підгрупи, `joinedOriginal` — пара іншої підгрупи, `new` — пара всієї групи.
 */
export function isJoinChange(change: JoinSource): boolean {
  return Boolean(change.joinLessonId ?? change.joinedOriginal);
}

/** Що було на парі: одна сторона, а для обʼєднання підгруп — обидві пари підгруп (обрана перша). */
export function originalSides(change: Pick<ChangeDto, 'original' | 'joinedOriginal'>): ChangeParties[] {
  return change.joinedOriginal ? [change.original, change.joinedOriginal] : [change.original];
}

/** Викладачі, що втрачають пару через зміну: її викладач, а при обʼєднанні підгруп — обидва (без повторів). */
export function originalTeachers(change: Pick<ChangeDto, 'original' | 'joinedOriginal'>): TeacherRef[] {
  const out: TeacherRef[] = [];
  for (const side of originalSides(change)) {
    const teacher = side.teacher;
    if (teacher && !out.some((t) => t.id === teacher.id)) out.push(teacher);
  }
  return out;
}

/**
 * Обидві пари підгруп одним текстом: однакові значення — один раз («Ін.мова»), різні — через « / »
 * («Крисак Л. / Харченко О.»); порожні випадають. null — нічого немає.
 */
export function joinedText(values: ReadonlyArray<string | null | undefined>, separator = ' / '): string | null {
  const present = [...new Set(values.filter((value): value is string => Boolean(value)))];
  return present.length > 0 ? present.join(separator) : null;
}
