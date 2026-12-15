/**
 * Смужка «Розклад дня» біля варіанта заміни: пари 1–8 однієї дати з публічного розкладу викладача чи групи
 * з накладеними рішеннями дня, що ще не стали парами (відкриті зміни). Чисті функції, щоб їх легко тестувати.
 */
import type { ChangeDto, ChangeStatus, DisciplineRef, GroupRef, LessonView, RoomRef, ScheduleDto, Uuid } from '@/api/types';
import { changeSideRoom, changeSides } from '@/lib/change-sides';

/** Пар у смужці: 1–8, як у дзвінках коледжу; пізніша пара (рідко) розширює смужку. */
export const DAY_PAIRS = 8;

/**
 * Відкриті рішення: ще не в розкладі (парою зміна стає, лише коли розпорядження опубліковано), але пару вже
 * забрали чи віддали — так само їх рахує й сервер у «Інший викладач…» (DOMAIN §7).
 */
const OPEN: readonly ChangeStatus[] = ['DRAFT', 'PENDING_CONFIRMATION', 'CONFIRMED'];

export interface DayCell {
  pair: number;
  /** Коротко для клітинки: група (у викладача) чи дисципліна (у групи); null — пари немає. */
  text: string | null;
  /** Повністю для читача екрана й підказки миші. */
  full: string | null;
  /** Пари розкладу в клітинці (id занять); рішення дня id заняття не мають. */
  lessonIds: Uuid[];
  /** У клітинці є рішення дня, ще не опубліковане в розпорядженні. */
  decided: boolean;
}

/** Що стоїть на парі: заняття розкладу або рішення дня. */
interface DayEntry {
  lessonId: Uuid | null;
  pair: number;
  group: GroupRef;
  subgroup: number;
  discipline: DisciplineRef;
  room: RoomRef | null;
  teacherId: Uuid | null;
}

export interface DayOwner {
  owner: 'teacher' | 'group';
  /** Викладач чи група смужки: рішення дня інших не потрапляють у рядок. */
  ownerId?: Uuid;
  /** Пара підгрупи: показуємо пари всієї групи й цієї підгрупи. 0 — уся група. */
  subgroup?: number;
  /** Зміни дати будь-якого стану; беруться лише відкриті. */
  changes?: readonly ChangeDto[];
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

/** Підгрупа пари словами: «1 п/г»; уся група — нічого. */
function subgroupNote(entry: Pick<DayEntry, 'subgroup'>): string | null {
  return entry.subgroup > 0 ? `${entry.subgroup} п/г` : null;
}

/**
 * Рішення дня поверх розкладу: пара, яку відкрита зміна забрала (`originalLessonId`, `swapLessonId`), зникає, а
 * те, що зміна ставить (новий викладач, дисципліна; обʼєднані підгрупи — уся група), зʼявляється на її парах.
 * Заміна аудиторії пари не звільняє й не додає.
 */
function withOpenChanges(lessons: readonly LessonView[], changes: readonly ChangeDto[]): DayEntry[] {
  const open = changes.filter((change) => OPEN.includes(change.status) && change.kind !== 'ROOM_CHANGE');
  const freed = new Set(open.flatMap((change) => [change.originalLessonId, change.swapLessonId]).filter((id): id is Uuid => Boolean(id)));
  const kept: DayEntry[] = lessons
    .filter((lesson) => !freed.has(lesson.id))
    .map((lesson) => ({
      lessonId: lesson.id,
      pair: lesson.pair,
      group: lesson.group,
      subgroup: lesson.subgroup,
      discipline: lesson.discipline,
      room: lesson.room,
      teacherId: lesson.teacher?.id ?? null,
    }));
  const placed = open
    .filter((change) => change.kind !== 'CANCEL')
    .flatMap((change) => {
      const discipline = change.new.discipline ?? change.original.discipline;
      // «вичитано» без нової дисципліни лише знімає пару
      if (!discipline || (change.kind === 'DISCIPLINE_FINISHED' && !change.new.discipline)) return [];
      // пару всієї групи, поділену на підгрупи, ставимо двома: кожна підгрупа — зі своїм викладачем і аудиторією
      return changeSides(change).flatMap((side) =>
        Array.from({ length: change.pairTo - change.pairFrom + 1 }, (_, index) => ({
          lessonId: null,
          pair: change.pairFrom + index,
          group: change.group,
          subgroup: change.kind === 'MERGE_SUBGROUPS' ? 0 : side.subgroup,
          discipline: side.parties.discipline ?? discipline,
          room: changeSideRoom(change, side),
          teacherId: side.parties.teacher?.id ?? change.original.teacher?.id ?? null,
        })),
      );
    });
  return [...kept, ...placed];
}

/**
 * Клітинки дня: для викладача — коди груп його пар, для групи — дисципліни. Скасовані пари не займають клітинку.
 * Для пари підгрупи група показує пари всієї групи і цієї підгрупи (іншої підгрупи ця пара не стосується).
 * Рішення дня (відкриті зміни) накладено: забрана пара зникає, поставлена — зʼявляється.
 */
export function dayCells(schedule: ScheduleDto | undefined, owner: 'teacher' | 'group', { ownerId, subgroup = 0, changes = [] }: Omit<DayOwner, 'owner'> = {}): DayCell[] {
  const lessons = (schedule?.days ?? []).flatMap((day) => day.lessons).filter((lesson) => lesson.kind !== 'CANCELLED');
  const entries = withOpenChanges(lessons, changes)
    // пари розкладу вже чиїсь; рішення дня — лише цього викладача чи групи
    .filter((entry) => entry.lessonId !== null || ownerId === undefined || (owner === 'teacher' ? entry.teacherId : entry.group.id) === ownerId)
    .filter((entry) => owner === 'teacher' || subgroup === 0 || entry.subgroup === 0 || entry.subgroup === subgroup);
  const last = Math.max(DAY_PAIRS, ...entries.map((entry) => entry.pair));
  return Array.from({ length: last }, (_, index) => {
    const pair = index + 1;
    const at = entries.filter((entry) => entry.pair === pair);
    const lessonIds = at.flatMap((entry) => (entry.lessonId ? [entry.lessonId] : []));
    const decided = at.some((entry) => entry.lessonId === null);
    if (at.length === 0) return { pair, text: null, full: null, lessonIds, decided };
    const text = unique(at.map((entry) => (owner === 'teacher' ? entry.group.code : entry.discipline.shortName))).join('/');
    const full = at
      .map((entry) =>
        [
          owner === 'teacher' ? entry.group.code : null,
          subgroupNote(entry),
          entry.discipline.shortName,
          entry.room ? `ауд. ${entry.room.name}` : null,
          entry.lessonId === null ? 'рішення дня, ще не в розпорядженні' : null,
        ]
          .filter(Boolean)
          .join(' · '),
      )
      .join('; ');
    return { pair, text, full, lessonIds, decided };
  });
}

/**
 * Чи зайнятий кандидат на парі, яку заміняють: у клітинці є щось, крім пари, з якою варіант і так працює
 * (обʼєднання підгруп: кандидат уже веде іншу підгрупу саме на цій парі — це не збіг).
 */
export function isClash(cell: DayCell, ignoreLessonId: Uuid | null | undefined): boolean {
  if (cell.text === null) return false;
  return cell.decided || cell.lessonIds.some((id) => id !== ignoreLessonId);
}
