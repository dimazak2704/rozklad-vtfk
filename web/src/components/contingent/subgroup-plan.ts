/** Чисті кроки розподілу на підгрупи: чернетка змін, поділ навпіл, помилки сервера по рядках. */
import { isApiError } from '@/api/errors';
import type { IsoDate, SubgroupAssignmentItem, Uuid } from '@/api/types';
import { compareIsoDates } from '@/lib/date';

/** Чернетка: студент → нова підгрупа (null — поза поділом). Лише те, що відрізняється від чинного. */
export type SubgroupDraft = ReadonlyMap<Uuid, number | null>;

/** Дата в межах семестру: сьогодні, якщо семестр іде; інакше його край. */
export function clampDate(date: IsoDate, from: IsoDate, to: IsoDate): IsoDate {
  if (compareIsoDates(date, from) < 0) return from;
  if (compareIsoDates(date, to) > 0) return to;
  return date;
}

/** Нова чернетка після вибору: значення, що збіглося з чинним, зі змін зникає. */
export function withChoice(draft: SubgroupDraft, studentId: Uuid, next: number | null, current: number | null): SubgroupDraft {
  const copy = new Map(draft);
  if (next === current) copy.delete(studentId);
  else copy.set(studentId, next);
  return copy;
}

/**
 * Поділ навпіл за списком (він уже за абеткою): перша половина — 1 підгрупа, друга — 2; непарний — більше в першій.
 * Це лише заготовка для перевірки очима, не правило коледжу.
 */
export function halfSplit(studentIds: readonly Uuid[], current: (id: Uuid) => number | null): SubgroupDraft {
  const half = Math.ceil(studentIds.length / 2);
  let draft: SubgroupDraft = new Map();
  studentIds.forEach((id, index) => {
    draft = withChoice(draft, id, index < half ? 1 : 2, current(id));
  });
  return draft;
}

/** Тіло PUT: рядки чернетки в порядку списку. */
export function draftItems(draft: SubgroupDraft, order: readonly Uuid[], disciplineId: Uuid | null): SubgroupAssignmentItem[] {
  return order.filter((id) => draft.has(id)).map((studentId) => ({ studentId, disciplineId, subgroupNumber: draft.get(studentId) ?? null }));
}

const ITEM_FIELD = /^items\[(\d+)]\.\w+$/;

/**
 * Помилки сервера `items[i].поле` → «Прізвище І.: повідомлення» (рядок i — i-й рядок надісланого тіла);
 * решта (`from`, загальна відмова) — як є.
 */
export function assignmentErrors(error: unknown, items: readonly SubgroupAssignmentItem[], nameOf: (id: Uuid) => string): string[] {
  if (!isApiError(error)) return [error instanceof Error && error.message ? error.message : 'Не вдалося зберегти. Спробуйте ще раз.'];
  if (error.errors.length === 0) return [error.message];
  return error.errors.map((fieldError) => {
    const match = ITEM_FIELD.exec(fieldError.field);
    const item = match ? items[Number(match[1])] : undefined;
    return item ? `${nameOf(item.studentId)}: ${fieldError.message}` : fieldError.message;
  });
}
