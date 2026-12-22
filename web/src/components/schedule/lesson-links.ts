import { createContext, useContext } from 'react';
import type { IsoDate, LessonView, RoomRef } from '@/api/types';
import { storedSubgroup } from '@/lib/subgroup';

export type ScheduleEntityKind = 'group' | 'teacher' | 'room';

/**
 * Звідки відкрито картку заняття: чий це розклад і з яким поданням і днем. Значення в картці (викладач,
 * аудиторія, група) ведуть на свої розклади з тим самим поданням і днем; сутність сторінки — простий текст.
 */
export interface LessonLinks {
  /** Example lessons in the guide have no real entity destinations. */
  example?: boolean;
  /** Чий розклад на екрані; null — картка не на сторінці розкладу (головна, адмінка). */
  self: {
    kind: ScheduleEntityKind;
    id: string;
    label: string;
    /**
     * Сторінка аудиторії прибирає свою аудиторію із занять; картка показує її звідси, з типом
     * («ауд. 14 · лабораторія»). Немає — лише `label`.
     */
    room?: RoomRef | null;
  } | null;
  /** Рядок запиту сторінки: `?view=week&date=2026-11-16` або ''. День заняття переходи ставлять самі. */
  search: string;
}

const NONE: LessonLinks = { self: null, search: '' };

export const LessonLinksContext = createContext<LessonLinks>(NONE);

export function useLessonLinks(): LessonLinks {
  return useContext(LessonLinksContext);
}

/** Подання й день сторінки, з якої відкрито картку. День пишемо завжди (див. `lessonLinkTarget`). */
export function lessonLinkSearch({ view, date }: { view: 'day' | 'week'; date: IsoDate }): string {
  return `?${new URLSearchParams({ view, date }).toString()}`;
}

/**
 * Рядок запиту явного переходу до заняття: подання сторінки й день самого заняття. Дату пишемо завжди, навіть
 * сьогоднішню: сторінка без дати обирає день сама, і після останнього дзвінка це вже наступний навчальний, тож
 * понеділкова пара ввечері відкрила б вівторок, а пʼятнична — інший тиждень.
 */
export function lessonLinkTarget(search: string, date: IsoDate | undefined): string {
  if (!date) return search;
  const params = new URLSearchParams(search);
  params.set('date', date);
  return `?${params.toString()}`;
}

/**
 * Те саме для переходу до групи. Сторінка групи памʼятає обрану підгрупу й ховає пари іншої: якщо серед схованих була б
 * саме ця пара, відкриваємо її підгрупу. В інших випадках вибір людини лишається як є.
 */
export function lessonGroupTarget(search: string, lesson: Pick<LessonView, 'group' | 'subgroup'>): string {
  const remembered = storedSubgroup(lesson.group.id);
  if (lesson.subgroup === 0 || remembered === null || remembered === lesson.subgroup) return search;
  const params = new URLSearchParams(search);
  params.set('sub', String(lesson.subgroup));
  return `?${params.toString()}`;
}
