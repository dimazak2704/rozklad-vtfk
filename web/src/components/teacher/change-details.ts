/** Деталі рядка «Мої заміни»: заняття для картки — лише з даних кабінету, без публічної сітки. */
import type { BellSlotDto, ChangeDto, LessonView, Uuid } from '@/api/types';
import { changeTimes, type LessonSpan } from '@/lib/change-pairs';
import { changeWords } from '@/lib/change-words';
import { correctedRoom } from './change-text';
import { assignmentLessons } from './my-day';

/** Вид заняття для картки: зміна аудиторії власної пари й скасування — не «Заміна». */
function detailsKind(change: ChangeDto, fallback: LessonView['kind']): LessonView['kind'] {
  if (change.kind === 'ROOM_CHANGE') return 'ROOM_CHANGED';
  if (change.kind === 'CANCEL' || change.kind === 'DISCIPLINE_FINISHED') return 'CANCELLED';
  return fallback;
}

/**
 * Заняття, яке показує картка деталей рядка «Мої заміни». Джерело — сама заміна з кабінету (`assignmentLessons`):
 * до публікації в публічній сітці групи ще стоїть стара пара, і підставляти її замість підтвердженої заміни не можна.
 * Кілька пар поспіль — одне заняття від початку першої до кінця останньої (`pairTo`). Без дисципліни (неповні дані) — null.
 */
export function changeDetailsLesson(change: ChangeDto, bells?: readonly BellSlotDto[], teacherId?: Uuid | null): LessonSpan | null {
  const [first] = assignmentLessons(change, bells, teacherId);
  if (!first) return null;
  return {
    ...first,
    ...changeTimes(change, bells),
    id: `change-${change.id}`,
    pairTo: change.pairTo,
    kind: detailsKind(change, first.kind),
    // пару перенесло виправлення: «Де» — чинна аудиторія, та сама, що й у сітці
    room: correctedRoom(change, teacherId) ?? first.room,
  };
}

/**
 * Пояснення до стану в картці: що це означає для викладача зараз. Підтверджену заміну ще не опубліковано — тому
 * розклад групи й аудиторії за посиланням покаже її лише після публікації (і це не помилка).
 */
export function changeStatusNote(change: ChangeDto): string | null {
  const several = change.pairTo > change.pairFrom;
  const words = changeWords(change.kind);
  const already = words.masculine ? 'уже' : 'вже';
  const successor = change.supersededBy?.kind;
  if (successor === 'BLOCK') {
    // блок може вести той самий викладач, тож «вам уже не потрібно» тут сказати не можна
    return `Розпорядження виправили: замість ${several ? 'цих пар' : 'цієї пари'} тепер блок пар. Чинний розклад — у «Моїх парах».`;
  }
  if (change.supersededBy) {
    return `Розпорядження виправили: вести ${several ? 'ці пари' : 'цю пару'} вам уже не потрібно.`;
  }
  if (change.status === 'CONFIRMED') return `Розпорядження ще не опубліковано: у розкладі групи й аудиторії ${words.title.toLocaleLowerCase('uk')} зʼявиться після публікації.`;
  if (change.status === 'APPLIED' && change.teacherAnswer === 'DECLINE') {
    return `Диспетчер вирішить, хто проведе ${several ? 'пари' : 'пару'}, і виправить розпорядження.`;
  }
  if (change.status === 'APPLIED' && correctedRoom(change)) return 'Розпорядження виправили, решта без змін.';
  if (change.status === 'APPLIED') return `${words.title} ${already} в опублікованому розпорядженні та в розкладі групи.`;
  return null;
}
