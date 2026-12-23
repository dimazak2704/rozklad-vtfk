import type { DropTarget } from '../model/grid';

/** Де стоїть картка: під клітинкою (`top`) або над нею (`bottom` — від низу вікна, бо висота картки різна). */
export type CardPosition = { left: number; top: number } | { left: number; bottom: number };

export const PREVIEW_CARD_WIDTH = 288;

/** Найбільша висота картки: заголовок, два рядки назви й три пояснення; нижче вікна вона не вміщається. */
const PREVIEW_CARD_SPACE = 200;
const GAP = 8;

/**
 * Де показати картку перевірки слота. Поруч із клітинкою її початок закривала сама пара, яку тягнуть: взята за
 * лівий край, вона виступає далеко праворуч. Тому картка стоїть під клітинкою, нижче за пару на всю її висоту
 * (`draggedHeight`), де б її не взяли, а біля низу вікна — так само над клітинкою.
 */
export function cardPositionFor(target: DropTarget, draggedHeight: number): CardPosition | null {
  const cell = document.querySelector<HTMLElement>(`[data-cell="${target.entityId}|${target.weekday}|${target.pair}"]`);
  if (!cell) return null;
  const rect = cell.getBoundingClientRect();
  const left = Math.max(GAP, Math.min(rect.left, window.innerWidth - PREVIEW_CARD_WIDTH - GAP));
  const below = rect.bottom + draggedHeight + GAP;
  const above = rect.top - draggedHeight - GAP;
  const roomBelow = window.innerHeight - below;
  return roomBelow >= PREVIEW_CARD_SPACE || roomBelow >= above ? { left, top: below } : { left, bottom: window.innerHeight - above };
}
