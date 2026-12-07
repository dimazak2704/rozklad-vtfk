/** Помилки форми навантаження, яких біля полів не видно, і ключі помилок сервера для блоку викладачів. */
import type { FieldErrors } from 'react-hook-form';

/** Поля, помилку яких форма показує біля самого поля; решту — текстом над формою, щоб «Зберегти» не мовчало. */
const SHOWN_AT_FIELD = new Set(['groupId', 'disciplineId', 'hoursPerWeek', 'plannedHours', 'splitSubgroups', 'teachers', 'lessonKind', 'note']);
const FIELD_LABEL: Record<string, string> = {
  teachers: 'Викладач',
  requiredRoomType: 'Потрібен тип аудиторії',
  preferredRoomId: 'Бажана аудиторія',
  controlForm: 'Форма контролю',
};
/** Помилки сервера `teachers[3].teacherId` тощо — під блок викладачів. */
export const TEACHER_ERROR_ALIASES: Record<string, 'teachers'> = Object.fromEntries(
  Array.from({ length: 10 }, (_, i) => [`teachers[${i}].teacherId`, `teachers[${i}].subgroup`]).flatMap((keys) => keys.map((key) => [key, 'teachers'])),
);

/**
 * Помилки, яких біля полів не видно (вкладений ключ `teachers.0`, поле без підпису помилки), — одним текстом над
 * формою: «Перевірте поле «Викладач»: …». Null — усе показано біля полів.
 */
export function hiddenErrorMessage(errors: FieldErrors): string | null {
  const messages: string[] = [];
  for (const [key, error] of Object.entries(errors)) {
    if (!error) continue;
    const own = typeof error.message === 'string' ? error.message : null;
    if (SHOWN_AT_FIELD.has(key) && own) continue;
    const nested = own ?? Object.values(error as Record<string, { message?: unknown } | undefined>).find((e) => typeof e?.message === 'string')?.message;
    messages.push(`Перевірте поле «${FIELD_LABEL[key] ?? key}»${typeof nested === 'string' ? `: ${nested}` : '.'}`);
  }
  return messages.length > 0 ? messages.join(' ') : null;
}
