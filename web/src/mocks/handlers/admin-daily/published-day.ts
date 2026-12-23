/**
 * День після публікації: заняття шаблону, на які накладено внесені в розпорядження зміни (рядки `lesson` у core).
 * Пара, яку поставила зміна, має власний id: рішення про неї — наступна зміна, а перша лишається в історії.
 */
import type { ChangeDto, IsoDate, LessonView, Uuid } from '@/api/types';
import { applyChanges } from './change-effects';
import { findTemplateLesson, templateLessons } from './lessons';
import { changesOn, type ChangeRecord, type World } from './world';

/** Опубліковані зміни дати в порядку, в якому їх створили: виправлення — після того, що воно виправляє. */
export function publishedChanges(world: World, date: IsoDate): ChangeRecord[] {
  return changesOn(world, date)
    .filter((change) => change.status === 'APPLIED')
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

interface PublishedDay {
  /** Розклад дати як є; скасовані й замінені — з `kind: CANCELLED`. */
  lessons: readonly LessonView[];
  /** Кожна пара, яку поставила внесена зміна, — і та, яку виправлення вже замінило. */
  placed: ReadonlyMap<Uuid, LessonView>;
}

function publishedDay(world: World, date: IsoDate): PublishedDay {
  const placed = new Map<Uuid, LessonView>();
  let lessons: readonly LessonView[] = templateLessons(date);
  for (const change of publishedChanges(world, date)) {
    lessons = applyChanges(date, [...lessons], [change]);
    for (const lesson of lessons) if (lesson.changeId === change.id && lesson.kind !== 'CANCELLED') placed.set(lesson.id, lesson);
  }
  return { lessons, placed };
}

/** Пари дати, які відбудуться: за шаблоном і за опублікованими змінами. */
export function lessonsOf(world: World, date: IsoDate): LessonView[] {
  return publishedDay(world, date).lessons.filter((lesson) => lesson.kind !== 'CANCELLED');
}

/** Пари вже не буде: опубліковане розпорядження її зняло чи поставило на її місце іншу (у core — статус CANCELLED). */
export function isCancelled(world: World, date: IsoDate, id: Uuid): boolean {
  return !lessonsOf(world, date).some((lesson) => lesson.id === id);
}

/** Пари, які поставили опубліковані зміни дати (зокрема вже замінені виправленням). */
export function placedLessons(world: World, date: IsoDate): LessonView[] {
  return [...publishedDay(world, date).placed.values()];
}

/** Заняття за id: шаблону або з опублікованої зміни. */
export function findLesson(world: World, id: Uuid): { date: IsoDate; lesson: LessonView } | undefined {
  const dates = new Set([...world.changes.values()].filter((change) => change.status === 'APPLIED').map((change) => change.date));
  for (const date of dates) {
    const lesson = publishedDay(world, date).placed.get(id);
    if (lesson) return { date, lesson };
  }
  return findTemplateLesson(id);
}

/**
 * Пізніша опублікована зміна про пару, яку поставила ця (core: `ChangeViews.successors`): сам переїзд в іншу аудиторію
 * рішення не заміняє — дивимось далі, на пару після переїзду.
 */
export function successorOf(world: World, change: ChangeRecord): NonNullable<ChangeDto['supersededBy']> | null {
  if (change.status !== 'APPLIED') return null;
  const later = publishedChanges(world, change.date);
  const placed = placedLessons(world, change.date);
  let from = new Set([change.id]);
  while (from.size > 0) {
    const lessons = new Set(placed.filter((lesson) => lesson.changeId && from.has(lesson.changeId)).map((lesson) => lesson.id));
    const next = later.filter((other) => other.originalLessonId && lessons.has(other.originalLessonId));
    const successor = next.find((other) => other.kind !== 'ROOM_CHANGE');
    if (successor) return { changeId: successor.id, kind: successor.kind, orderId: successor.orderId };
    from = new Set(next.map((other) => other.id));
  }
  return null;
}
