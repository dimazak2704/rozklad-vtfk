/** Підписи довідників журналу (позначки, мітки) для налаштувань і меню. */
import type { GradebookColorToken, GradebookLabelTarget, GradebookMarkDto, MarkAverageMode } from '@/api/types';

export const COLOR_TOKENS: readonly GradebookColorToken[] = ['neutral', 'accent', 'change', 'cancel', 'add', 'room', 'danger'];

export const COLOR_TOKEN_TEXT: Record<GradebookColorToken, string> = {
  neutral: 'сірий',
  accent: 'синій',
  change: 'бурштиновий',
  cancel: 'червоний',
  add: 'зелений',
  room: 'бірюзовий',
  danger: 'червоний, увага',
};

export const AVERAGE_MODE_TEXT: Record<MarkAverageMode, string> = {
  IGNORE: 'Не рахується',
  ZERO: 'Рахується як 0',
  VALUE: 'Рахується як число',
};

export const LABEL_TARGET_TEXT: Record<GradebookLabelTarget, string> = {
  CELL: 'Клітинку',
  STUDENT: 'Студента',
  COLUMN: 'Стовпець',
};

/** «пропуск (2 год) · у середньому як 0» — властивості позначки одним рядком. */
export function markTraits(mark: GradebookMarkDto): string {
  const parts: string[] = [];
  if (mark.absence) parts.push(mark.absenceHours ? `пропуск (${mark.absenceHours} год)` : 'пропуск (години пари)');
  if (mark.averageMode === 'ZERO') parts.push('у середньому як 0');
  else if (mark.averageMode === 'VALUE') parts.push(`у середньому як ${String(mark.numericValue ?? '').replace('.', ',')}`);
  else parts.push('у середньому не рахується');
  if (!mark.active) parts.push('вимкнена');
  if (mark.foreign) parts.push('іншого викладача');
  return parts.join(' · ');
}
