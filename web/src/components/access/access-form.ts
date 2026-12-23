import { useCatalogOptions } from '@/api/catalog';
import { isApiError } from '@/api/errors';
import type { AccessTeacher } from '@/api/access';
import type { ComboboxOption } from '@/components/ui';
import { useTeacherNameDirectory } from '@/hooks/useTeacherNames';
import { formatTeacherName, type TeacherNameDirectory } from '@/lib/teacher-name';

export interface TeacherChoice extends ComboboxOption {
  email: string | null;
}

/** Без пробілів (і нерозривних теж): «Байдачна Ю. В.» і «Байдачна Ю.В.» — одне написання. */
const compact = (value: string) => value.replace(/\s/g, '');

/** Викладач з каталогу, як його показати у виборі: повне імʼя, як у довіднику, а написання з розкладу — підказкою. */
export interface TeacherChoiceSource {
  id: string;
  shortName: string;
  displayName?: string | null;
  lastName?: string | null;
  firstName?: string | null;
  middleName?: string | null;
  email?: string | null;
}

/**
 * Пункт вибору викладача: «Байдачна Юлія Василівна» (або «Андрух А. А.», коли імені ще не внесли), під ним —
 * «у розкладі: Байдачна Ю.В.», якщо написання інше. Без цього в списку стояли сирі форми з таблиць
 * («Алексєєнко», «Байдачна Ю.В.»), і однофамільців було не розрізнити.
 */
export function teacherChoice(teacher: TeacherChoiceSource, names?: TeacherNameDirectory): TeacherChoice {
  const label = formatTeacherName(teacher, 'full', { names });
  return {
    value: teacher.id,
    label,
    // «Байдачна Ю. В.» і «Байдачна Ю.В.» — те саме написання: підказка лише коли розклад пише інакше
    description: compact(teacher.shortName) !== compact(label) ? `у розкладі: ${teacher.shortName}` : undefined,
    keywords: [teacher.shortName, teacher.lastName, teacher.displayName].filter((v): v is string => Boolean(v)),
    email: teacher.email ?? null,
  };
}

/**
 * Викладачі, яким можна дати доступ: активні й без облікового запису, за абеткою повних імен; плюс уже
 * прив'язаний (`current`), щоб його було видно при зміні доступу.
 */
export function useTeacherChoices(current?: AccessTeacher | null) {
  const teachers = useCatalogOptions('teachers', { active: true, linked: false });
  const names = useTeacherNameDirectory('admin');
  const options = (teachers.items ?? []).map((t) => teacherChoice(t)).sort((a, b) => a.label.localeCompare(b.label, 'uk'));
  if (current && !options.some((o) => o.value === current.id)) {
    options.unshift({ ...teacherChoice(current, names), email: null });
  }
  return { options, loading: teachers.isPending, truncated: teachers.truncated };
}

/** Порожній список вибору: викладачів без доступу справді немає чи просто нічого не знайшлося за введеним. */
export function noTeacherText(options: readonly TeacherChoice[]): string {
  return options.length === 0 ? 'Немає викладачів без доступу' : 'Нічого не знайдено. Можливо, викладач уже має доступ.';
}

/**
 * Розкладає помилку сервера: помилки полів — у `setFieldError`, решта (409 з кодом, 422, 503) — одним текстом
 * для `AccessFormAlert`. Повертає цей текст або null.
 */
export function serverError(error: unknown, fields: readonly string[], setFieldError: (field: string, message: string) => void): string | null {
  if (!isApiError(error)) return 'Щось пішло не так. Спробуйте ще раз.';
  const fieldErrors = error.fieldErrors();
  let mapped = false;
  for (const field of fields) {
    if (fieldErrors[field]) {
      setFieldError(field, fieldErrors[field]);
      mapped = true;
    }
  }
  return mapped ? null : error.message;
}
