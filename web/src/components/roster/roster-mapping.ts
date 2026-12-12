/**
 * Чиста логіка «Ми зрозуміли так»: назви ролей стовпців, що з ролями не так, які зміни відправити серверу.
 * Без React, щоб правила перевірялися юніт-тестами.
 */
import type { AiMode } from '@/api/assist';
import type { BulkStudentsResultDto } from '@/api/types';
import { countLabel } from '@/lib/labels';
import type { RosterColumnDto, RosterColumnOverride, RosterColumnRole, RosterImportPreviewDto, RosterMappingDto, RosterMappingSource } from '@/api/roster-import';

export interface RoleInfo {
  /** Коротка назва на чипі. */
  label: string;
  /** Пояснення в списку вибору. */
  description: string;
}

export const ROLE_INFO: Readonly<Record<RosterColumnRole, RoleInfo>> = {
  FULL_NAME: { label: 'ПІБ', description: 'Прізвище, імʼя й по батькові в одній клітинці' },
  LAST_NAME: { label: 'Прізвище', description: 'Лише прізвище' },
  FIRST_NAME: { label: 'Імʼя', description: 'Лише імʼя' },
  MIDDLE_NAME: { label: 'По батькові', description: 'Лише по батькові' },
  RECORD_BOOK: { label: '№ залікової', description: 'Номер залікової книжки' },
  EMAIL: { label: 'E-mail', description: 'Адреса пошти студента' },
  FUNDING: { label: 'Фінансування', description: '«бюджет», «контракт» або «інше»' },
  SUBGROUP: { label: 'Підгрупа', description: 'Номер підгрупи: 1, 2…' },
  GROUP: { label: 'Група', description: 'Код групи в кожному рядку: 4КІ1' },
  PHONE: { label: 'Телефон', description: 'Не зберігається' },
  BIRTH_DATE: { label: 'Дата народження', description: 'Не зберігається' },
  NOTE: { label: 'Примітка', description: 'Не зберігається' },
  ROW_NUMBER: { label: '№ з/п', description: 'Порядковий номер, не зберігається' },
  IGNORE: { label: 'Пропустити', description: 'Стовпець не імпортується' },
};

/** Порядок у списку вибору: спершу те, що зберігається. */
export const ROLE_ORDER: readonly RosterColumnRole[] = [
  'FULL_NAME',
  'LAST_NAME',
  'FIRST_NAME',
  'MIDDLE_NAME',
  'RECORD_BOOK',
  'EMAIL',
  'FUNDING',
  'SUBGROUP',
  'GROUP',
  'PHONE',
  'BIRTH_DATE',
  'NOTE',
  'ROW_NUMBER',
  'IGNORE',
];

/** Ролі, що потрапляють у картку студента; інші сервер читає, але не зберігає. */
export const STORED_ROLES: ReadonlySet<RosterColumnRole> = new Set(['FULL_NAME', 'LAST_NAME', 'FIRST_NAME', 'MIDDLE_NAME', 'RECORD_BOOK', 'EMAIL', 'FUNDING', 'SUBGROUP', 'GROUP']);

/** Ролі, яких може бути кілька (решта — лише в одному стовпці). */
const REPEATABLE: ReadonlySet<RosterColumnRole> = new Set(['IGNORE', 'NOTE']);

const NAME_PARTS: readonly RosterColumnRole[] = ['LAST_NAME', 'FIRST_NAME', 'MIDDLE_NAME'];

export function hasRole(columns: readonly Pick<RosterColumnDto, 'role'>[], role: RosterColumnRole): boolean {
  return columns.some((c) => c.role === role);
}

/**
 * Призначає стовпцю роль. Роль, що буває лише в одному стовпці, «переїжджає»: попередній власник стає «Пропустити»
 * (як чип, що перескочив на інший стовпець). Повертає новий масив.
 */
export function withRole<C extends Pick<RosterColumnDto, 'index' | 'role'>>(columns: readonly C[], index: number, role: RosterColumnRole): C[] {
  return columns.map((column) => {
    if (column.index === index) return { ...column, role };
    if (!REPEATABLE.has(role) && column.role === role) return { ...column, role: 'IGNORE' as const };
    return column;
  });
}

export interface MappingProblem {
  /** Стабільний ключ для React і тестів. */
  key: 'name-missing' | 'name-mixed' | 'first-name-missing' | 'group-missing';
  message: string;
}

/**
 * Що не дає перевірити список: немає ПІБ, ПІБ разом з окремими частинами, прізвище без імені, немає групи (ні
 * стовпця «Група», ні вибраної групи). Порожній масив — ролей досить.
 */
export function mappingProblems(columns: readonly Pick<RosterColumnDto, 'role'>[], groupChosen: boolean): MappingProblem[] {
  const problems: MappingProblem[] = [];
  const full = hasRole(columns, 'FULL_NAME');
  const parts = NAME_PARTS.filter((role) => hasRole(columns, role));
  if (full && parts.length > 0) {
    problems.push({ key: 'name-mixed', message: 'ПІБ уже є в одному стовпці: окремі прізвище, імʼя чи по батькові тоді позначте «Пропустити».' });
  } else if (!full && parts.length === 0) {
    problems.push({ key: 'name-missing', message: 'Позначте стовпець з ПІБ або окремі стовпці «Прізвище» та «Імʼя».' });
  } else if (!full && !(parts.includes('LAST_NAME') && parts.includes('FIRST_NAME'))) {
    problems.push({ key: 'first-name-missing', message: 'Для окремих стовпців потрібні і «Прізвище», і «Імʼя».' });
  }
  if (!groupChosen && !hasRole(columns, 'GROUP')) {
    problems.push({ key: 'group-missing', message: 'Оберіть групу або позначте стовпець «Група».' });
  }
  return problems;
}

/** Ролі, які людина змінила відносно пропозиції сервера. */
export function overridesOf(original: readonly Pick<RosterColumnDto, 'index' | 'role'>[], current: readonly Pick<RosterColumnDto, 'index' | 'role'>[]): RosterColumnOverride[] {
  const before = new Map(original.map((c) => [c.index, c.role]));
  return current.filter((c) => before.get(c.index) !== c.role).map((c) => ({ index: c.index, role: c.role }));
}

/** Літера стовпця, як у таблиці: 0 → A, 26 → AA. */
export function columnLetter(index: number): string {
  let n = index + 1;
  let letters = '';
  while (n > 0) {
    const rest = (n - 1) % 26;
    letters = String.fromCharCode(65 + rest) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/** «Студенти — у рядках 5–30 аркуша «Список»»; для тексту — без аркуша. */
export function dataRangeText(mapping: Pick<RosterMappingDto, 'sheet' | 'firstDataRow' | 'lastDataRow'>): string {
  const rows = mapping.lastDataRow === null ? `з рядка ${mapping.firstDataRow}` : mapping.lastDataRow === mapping.firstDataRow ? `у рядку ${mapping.firstDataRow}` : `у рядках ${mapping.firstDataRow}–${mapping.lastDataRow}`;
  return mapping.sheet ? `Студенти — ${rows} аркуша «${mapping.sheet}».` : `Студенти — ${rows}.`;
}

/** Режим для позначки ШІ: правила позначки не мають. */
export function aiModeOf(source: RosterMappingSource): AiMode | null {
  if (source === 'AI') return 'LIVE';
  if (source === 'DEMO') return 'DEMO';
  return null;
}

/** Скільки студентів збережеться (нові й оновлені) в усіх групах. */
export function writesOf(preview: Pick<RosterImportPreviewDto, 'bulk'>): number {
  return preview.bulk.reduce((sum, item) => sum + (item.result ? item.result.created + item.result.updated : 0), 0);
}

/** «2 нових, 1 оновиться, 3 без змін, 1 рядок з помилками» — лише ненульові частини. */
export function bulkSummary(result: Pick<BulkStudentsResultDto, 'created' | 'updated' | 'unchanged' | 'errors'>, applied: boolean): string {
  return [
    result.created > 0 ? `${result.created} ${applied ? 'додано' : 'нових'}` : null,
    result.updated > 0 ? `${result.updated} ${applied ? 'оновлено' : 'оновиться'}` : null,
    result.unchanged > 0 ? `${result.unchanged} без змін` : null,
    result.errors > 0 ? `${countLabel(result.errors, ['рядок', 'рядки', 'рядків'])} з помилками` : null,
  ]
    .filter(Boolean)
    .join(', ');
}
