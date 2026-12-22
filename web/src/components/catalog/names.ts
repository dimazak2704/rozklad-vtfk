import type { CatalogTeacher } from '@/api/catalog';
import { compactKey } from '@/lib/search';
import { formatTeacherName } from '@/lib/teacher-name';

/** «Кренцін» + «Микола» + «Дмитрович» → «Кренцін М.Д.» — так сервер складає коротке ім’я, якщо поле порожнє. */
export function shortNameOf(lastName: string, firstName: string | null, middleName: string | null): string {
  if (!lastName) return '';
  const initials = [firstName, middleName]
    .filter((part): part is string => Boolean(part))
    .map((part) => `${part.charAt(0).toLocaleUpperCase('uk')}.`)
    .join('');
  return initials ? `${lastName} ${initials}` : lastName;
}

type FullName = { lastName: string; firstName: string | null; middleName: string | null };

/** Чи це те саме прізвище, імʼя й по батькові (без різниці в регістрі й пробілах). Саме прізвище — ще не збіг. */
export function sameFullName(a: FullName, b: FullName): boolean {
  if (!a.firstName?.trim() || !b.firstName?.trim()) return false;
  const key = (name: FullName) => [name.lastName, name.firstName, name.middleName].map((part) => compactKey(part ?? '')).join('|');
  return key(a) === key(b);
}

const compact = (value: string) => value.replace(/\s/g, '');

/**
 * Підпис під іменем: як викладача написано в розкладі, коли це не те саме, що назва рядка («у розкладі:
 * Байдачна Ю.В.»), і інше імʼя на сайті, якщо його задали («на сайті: …»). Без підписів сира форма з таблиць
 * («Андрух» під «Андрух», «Байдачна Ю.В.» під «Байдачна Ю. В.») читалася як друкарська помилка.
 */
export function teacherCaption(t: Pick<CatalogTeacher, 'shortName' | 'displayName' | 'lastName' | 'firstName' | 'middleName'>): string | null {
  const parts: string[] = [];
  if (compact(t.shortName) !== compact(formatTeacherName(t, 'full'))) parts.push(`у розкладі: ${t.shortName}`);
  // типово на сайті — прізвище; показуємо лише інше написання
  if (t.displayName && t.displayName !== t.lastName) parts.push(`на сайті: ${t.displayName}`);
  return parts.length > 0 ? parts.join(' · ') : null;
}
