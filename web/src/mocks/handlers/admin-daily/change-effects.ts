/**
 * Опубліковані зміни → заняття дати, як ChangeEffectPlanner у core: нова пара має власний id, тож про неї можна
 * прийняти ще одне рішення (виправлення), а заміненої в розкладі вже немає. Чисті функції: їх використовують і
 * публічний розклад, і правила диспетчера.
 */
import type { ChangeDto, IsoDate, LessonView, Weekday } from '@/api/types';
import { changePairNumbers } from '@/lib/change-pairs';
import { changeSideRoom, changeSides } from '@/lib/change-sides';
import { compareIsoDates, isoWeekday } from '@/lib/date';
import { bellSlots, SEMESTERS } from '../../fixtures';
import { mockId } from '../../ids';

/** Розклад змінює лише опубліковане. */
export function isVisible(change: ChangeDto): boolean {
  return change.status === 'APPLIED';
}

/**
 * Пара, з якої почався ланцюжок змін (core: `LessonRow.Start`). Виправлення міняє пару, яку поставила попередня зміна,
 * а «замість» у розкладі — це пара за розкладом, не попередня версія розпорядження.
 */
const starts = new WeakMap<LessonView, LessonView>();

function originalOf(next: LessonView, start: LessonView): LessonView['original'] {
  return {
    discipline: next.discipline.id !== start.discipline.id ? start.discipline : null,
    teacher: start.teacher ?? null,
    room: next.room?.id !== start.room?.id ? (start.room ?? null) : null,
    pair: next.original?.pair ?? null,
  };
}

/** Що це за пара після кількох змін (core: `LessonViewAssembler.corrected`): остання зміна про це не каже. */
function comparedWith(next: LessonView, start: LessonView): LessonView {
  const same = next.subgroup === start.subgroup && next.discipline.id === start.discipline.id && next.teacher?.id === start.teacher?.id;
  if (next.kind === 'MOVED' || !same) return { ...next, kind: next.kind === 'MOVED' ? 'MOVED' : 'SUBSTITUTED', original: originalOf(next, start) };
  if (start.kind === 'ADDITIONAL' || start.kind === 'BLOCK') return { ...next, kind: start.kind, original: null, reasonText: null };
  if (next.room?.id === start.room?.id) return { ...next, kind: 'REGULAR', original: null, reasonText: null };
  return { ...next, kind: 'ROOM_CHANGED', original: originalOf(next, start), reasonText: null };
}

/** Нова пара замість `previous`; ланцюжок памʼятає пару, з якої почався. Скасована пара його завершує. */
function placed(next: LessonView, previous: LessonView): LessonView {
  if (next.kind === 'CANCELLED') return next;
  const start = starts.get(previous);
  const lesson = start ? comparedWith(next, start) : next;
  starts.set(lesson, start ?? previous);
  return lesson;
}

function changedLesson(lesson: LessonView, change: ChangeDto): LessonView {
  // як core: у розкладі — та сама надрукована причина, що й у розпорядженні (ReasonCode.printed)
  const reasonText = change.printedReason;
  const discipline = change.new.discipline ?? lesson.discipline;
  const room = change.new.room ?? lesson.room ?? null;
  switch (change.kind) {
    case 'CANCEL':
    case 'DISCIPLINE_FINISHED':
      return { ...lesson, kind: 'CANCELLED', reasonText, changeId: change.id };
    case 'ROOM_CHANGE':
      return {
        ...lesson,
        id: mockId('lesson', `change:${change.id}`),
        kind: 'ROOM_CHANGED',
        room: change.new.room ?? lesson.room,
        original: { discipline: null, teacher: null, room: lesson.room ?? null, pair: null },
        reasonText: null,
        changeId: change.id,
      };
    case 'BLOCK':
    case 'ADDITIONAL':
      // власні пари блоку й додаткових пар ставить addedLessons
      return lesson;
    case 'REPLACE_TEACHER':
    case 'REPLACE_DISCIPLINE':
    case 'SWAP':
    case 'MERGE_SUBGROUPS':
      return {
        ...lesson,
        id: mockId('lesson', `change:${change.id}`),
        kind: change.kind === 'SWAP' ? 'MOVED' : 'SUBSTITUTED',
        discipline,
        teacher: change.new.teacher ?? lesson.teacher ?? null,
        room,
        original: {
          discipline: discipline.id !== lesson.discipline.id ? lesson.discipline : null,
          teacher: lesson.teacher ?? null,
          room: room?.id !== lesson.room?.id ? (lesson.room ?? null) : null,
          pair: change.kind === 'SWAP' ? (change.swapFromPair ?? null) : null,
        },
        reasonText,
        changeId: change.id,
      };
  }
}

/**
 * Додаткові пари й блок — по заняттю на кожну пару діапазону, з дзвінками саме цієї пари (core: `additional`, `block`
 * у ChangeEffectPlanner).
 */
function addedLessons(date: IsoDate, change: ChangeDto): LessonView[] {
  const { discipline } = change.new;
  if (!discipline) return [];
  const bells = bellSlots(isoWeekday(date) as Weekday);
  return changePairNumbers(change).flatMap((pair) => {
    const bell = bells.find((slot) => slot.pair === pair);
    if (!bell) return [];
    return [
      {
        // перша пара має той самий id, що й зміна на одну пару
        id: mockId('lesson', pair === change.pairFrom ? `change:${change.id}` : `change:${change.id}:${pair}`),
        pair,
        startsAt: bell.startsAt,
        endsAt: bell.endsAt,
        discipline,
        teacher: change.new.teacher ?? null,
        room: change.new.room ?? null,
        group: change.group,
        subgroup: change.subgroup,
        kind: change.kind === 'BLOCK' ? 'BLOCK' : 'ADDITIONAL',
        online: false,
        original: null,
        reasonText: null,
        changeId: change.id,
      } satisfies LessonView,
    ];
  });
}

/**
 * Пара всієї групи, поділена на підгрупи (Зв.зам. дисципліною підгрупами): замість однієї — дві заміни, по одній на
 * підгрупу, кожна зі своїм викладачем і аудиторією.
 */
function splitLessons(lesson: LessonView, change: ChangeDto): LessonView[] {
  return changeSides(change).map((side) => {
    const { subgroup, parties } = side;
    const discipline = parties.discipline ?? change.new.discipline ?? lesson.discipline;
    // 1 підгрупа без вказаної аудиторії — в аудиторії пари (як core), 2-га — лише у вказаній
    const room = changeSideRoom(change, side);
    return {
      ...lesson,
      id: mockId('lesson', `change:${change.id}:${subgroup}`),
      subgroup,
      kind: 'SUBSTITUTED' as const,
      discipline,
      teacher: parties.teacher ?? null,
      room,
      original: {
        discipline: discipline.id !== lesson.discipline.id ? lesson.discipline : null,
        teacher: lesson.teacher ?? null,
        room: room?.id !== lesson.room?.id ? (lesson.room ?? null) : null,
        pair: null,
      },
      reasonText: change.printedReason,
      changeId: change.id,
    };
  });
}

/** Семестр, у якому лежить дата (null — поза семестрами). */
function semesterOf(date: IsoDate) {
  return SEMESTERS.find((s) => compareIsoDates(s.startsOn, date) <= 0 && compareIsoDates(date, s.endsOn) <= 0) ?? null;
}

/**
 * «Вичит.» знімає дисципліну до кінця семестру (core FinishedDisciplineLessons): опублікована DISCIPLINE_FINISHED
 * скасовує й усі пізніші (за датою) пари шаблону цієї групи й дисципліни в тому самому семестрі — для пари підгрупи
 * лише цієї підгрупи, для пари всієї групи — усіх. Пару, яку вже взяла зміна свого дня, не чіпаємо: розпорядження
 * на день іде перед «Вичит.». У розкладі вона — CANCELLED з причиною «Вичит.» і `changeId` зміни «вичитано».
 */
function withFinished(date: IsoDate, lessons: LessonView[], finished: readonly ChangeDto[]): LessonView[] {
  const semester = semesterOf(date);
  const ending = finished.filter(
    (change) =>
      change.kind === 'DISCIPLINE_FINISHED' &&
      isVisible(change) &&
      change.original.discipline !== null &&
      compareIsoDates(change.date, date) < 0 &&
      semester !== null &&
      semesterOf(change.date)?.id === semester.id,
  );
  if (ending.length === 0) return lessons;
  return lessons.map((lesson) => {
    if (lesson.kind !== 'REGULAR' || lesson.changeId !== null) return lesson;
    const change = ending.find(
      (c) =>
        c.group.id === lesson.group.id &&
        c.original.discipline?.id === lesson.discipline.id &&
        (c.subgroup === 0 || c.subgroup === lesson.subgroup),
    );
    return change ? { ...lesson, kind: 'CANCELLED' as const, reasonText: change.printedReason, changeId: change.id } : lesson;
  });
}

/**
 * Накладає опубліковані зміни дати на заняття всіх груп (ScheduleOptions.overlay); `finished` — опубліковані
 * «Вичит.» інших дат, що знімають і пізніші пари дисципліни (див. `withFinished`).
 */
export function applyChanges(date: IsoDate, lessons: LessonView[], changes: readonly ChangeDto[], finished: readonly ChangeDto[] = []): LessonView[] {
  let result = [...lessons];
  for (const change of changes) {
    if (!isVisible(change)) continue;
    if (change.kind === 'ADDITIONAL') {
      result.push(...addedLessons(date, change));
      continue;
    }
    if (change.kind === 'BLOCK') {
      // блок забирає всі пари свого складу в діапазоні
      const pairs = changePairNumbers(change);
      result = result.filter(
        (l) => l.group.id !== change.group.id || !pairs.includes(l.pair) || !(change.subgroup === 0 || l.subgroup === 0 || l.subgroup === change.subgroup),
      );
      result.push(...addedLessons(date, change));
      continue;
    }
    // обʼєднання підгруп і заміною дисципліни, і тією самою дисципліною: у групи лишається одна пара
    const partnerId = change.joinLessonId ?? (change.kind === 'MERGE_SUBGROUPS' ? change.swapLessonId : null);
    if (partnerId) {
      applyJoin(result, change, partnerId);
      continue;
    }
    const index = targetIndex(result, change);
    // шаблон змінився і пари вже немає — зміна нічого не зачіпає
    if (index < 0) continue;
    if (change.kind === 'SWAP') cancelFor(result, change, change.swapLessonId);
    const target = result[index] as LessonView;
    if (change.secondSubgroup) result.splice(index, 1, ...splitLessons(target, change).map((lesson) => placed(lesson, target)));
    else result[index] = placed(changedLesson(target, change), target);
  }
  return withFinished(date, result, finished);
}

/** Ця пара ще відбудеться: замінену чи скасовану вже не змінити. */
function openIndex(lessons: readonly LessonView[], id: string | null | undefined): number {
  return id ? lessons.findIndex((l) => l.id === id && l.kind !== 'CANCELLED') : -1;
}

/** Пара зміни: за id (і та, яку поставила попередня зміна), інакше — звичайна пара тієї самої підгрупи на цьому місці. */
function targetIndex(lessons: readonly LessonView[], change: ChangeDto): number {
  const byId = openIndex(lessons, change.originalLessonId);
  if (byId >= 0) return byId;
  return lessons.findIndex(
    (l) => l.kind === 'REGULAR' && l.group.id === change.group.id && l.subgroup === change.subgroup && l.pair === change.pairFrom,
  );
}

/** Другу пару зміни (переставлену чи іншої підгрупи) забрано з її місця. */
function cancelFor(result: LessonView[], change: ChangeDto, lessonId: string | null | undefined): void {
  const index = openIndex(result, lessonId);
  if (index >= 0) result[index] = { ...(result[index] as LessonView), kind: 'CANCELLED', reasonText: change.printedReason, changeId: change.id };
}

/**
 * Обʼєднання підгруп (як ChangeEffectPlanner.join і merge у core): обрана пара підгрупи стає однією парою всієї групи
 * з новим викладачем (у вказаній аудиторії, інакше в аудиторії обраної пари), а пару іншої підгрупи скасовано.
 * Скасовану розклад групи ховає поруч із новою парою (buildSchedule), а викладач іншої підгрупи бачить, що її немає.
 */
function applyJoin(result: LessonView[], change: ChangeDto, partnerId: string): void {
  const index = openIndex(result, change.originalLessonId);
  // шаблон змінився і пари вже немає — зміна нічого не зачіпає
  if (index < 0 || openIndex(result, partnerId) < 0) return;
  cancelFor(result, change, partnerId);
  const target = result[index] as LessonView;
  result[index] = placed({ ...changedLesson(target, change), subgroup: 0 }, target);
}
