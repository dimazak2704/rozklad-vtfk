/**
 * Скасування в журналі (Ctrl+Z / Ctrl+Y): власний стек сторінки журналу, бо одна дія тут — це пакет клітинок
 * (вставка діапазону, заповнення вниз, очищення виділення), а `lib/undo` скасовує по одному запису з версією й живе
 * лише в панелі диспетчера. Крок стеку — усі клітинки однієї дії з їхнім значенням до й після, тож вставка 3×4
 * скасовується одним Ctrl+Z одним атомарним пакетом.
 *
 * Стек не знає про сервер: `undoStep` / `redoStep` дають зміни, які треба записати, а сторінка переносить крок
 * між стеками (`commitUndo` / `commitRedo`) лише після вдалого запису. Нова дія очищує «повернути».
 */
import type { Uuid } from '@/api/types';
import { entryKey } from '@/api/gradebook';
import type { CellChange, CellValue } from './editing';

export interface CellEdit {
  columnId: Uuid;
  studentId: Uuid;
  before: CellValue | null;
  after: CellValue | null;
}

export interface EditStep {
  id: number;
  /** «Вставлено 12 клітинок», «Студент01 І., 01.09 пара 1: 5». */
  label: string;
  cells: CellEdit[];
}

export interface EditHistory {
  undo: readonly EditStep[];
  redo: readonly EditStep[];
}

/** Скільки кроків тримати: старіші відкидаються. */
export const HISTORY_LIMIT = 100;

export const EMPTY_HISTORY: EditHistory = { undo: [], redo: [] };

let nextStepId = 0;

/** Нова дія: на вершину «скасувати», «повернути» очищується. Дія без змін нічого не додає. */
export function pushStep(history: EditHistory, label: string, cells: readonly CellEdit[]): EditHistory {
  if (cells.length === 0) return history;
  nextStepId += 1;
  const step: EditStep = { id: nextStepId, label, cells: [...cells] };
  return { undo: [...history.undo, step].slice(-HISTORY_LIMIT), redo: [] };
}

/** Повне значення як зміна: null — прибрати клітинку. */
const restoreChange = (columnId: Uuid, studentId: Uuid, value: CellValue | null): CellChange => ({
  columnId,
  studentId,
  patch: value === null ? null : { ...value },
});

/** Що записати, щоб скасувати останній крок (значення «до»). */
export function undoChanges(step: EditStep): CellChange[] {
  return step.cells.map((cell) => restoreChange(cell.columnId, cell.studentId, cell.before));
}

/** Що записати, щоб повернути крок (значення «після»). */
export function redoChanges(step: EditStep): CellChange[] {
  return step.cells.map((cell) => restoreChange(cell.columnId, cell.studentId, cell.after));
}

/** Крок скасовано: з «скасувати» в «повернути». */
export function commitUndo(history: EditHistory, stepId: number): EditHistory {
  const step = history.undo.find((s) => s.id === stepId);
  if (!step) return history;
  return { undo: history.undo.filter((s) => s.id !== stepId), redo: [...history.redo, step] };
}

/** Крок повернуто: з «повернути» назад у «скасувати». */
export function commitRedo(history: EditHistory, stepId: number): EditHistory {
  const step = history.redo.find((s) => s.id === stepId);
  if (!step) return history;
  return { undo: [...history.undo, step], redo: history.redo.filter((s) => s.id !== stepId) };
}

/** Крок не вдалося ні скасувати, ні повернути (клітинку вже змінив хтось інший): він зникає зі стеків. */
export function dropStep(history: EditHistory, stepId: number): EditHistory {
  return { undo: history.undo.filter((s) => s.id !== stepId), redo: history.redo.filter((s) => s.id !== stepId) };
}

/** Ключі клітинок кроку — щоб підсвітити, що саме скасовано. */
export function stepKeys(step: EditStep): string[] {
  return step.cells.map((cell) => entryKey(cell.columnId, cell.studentId));
}
