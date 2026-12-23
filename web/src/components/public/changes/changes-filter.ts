/**
 * Фільтр сторінки «Заміни»: група (нечітко: «4кі» → 4КІ1–4КІ3), курси, «лише мої» з обраного.
 * Викладачі в рядках розпорядження — текстом («Крисак Л.»), тож своїх шукаємо за прізвищем та ініціалами.
 */
import type { ChangeView, PublicChangesDto } from '@/api/types';
import { matchScore, normalizeText } from '@/lib/search';
import { reasonHint } from '../schedule/schedule-utils';
import type { ScheduleTarget } from '@/stores/favorites';

export type ChangeGroup = PublicChangesDto['groups'][number];

export interface ChangesFilter {
  query: string;
  courses: readonly number[];
  mineOnly: boolean;
}

/** Чи група в моїх: рядок групи, якої немає в каталозі, приходить з `group.id = null` — вона нічия. */
export function isMyGroup(groupIds: ReadonlySet<string>, id: string | null): boolean {
  return id !== null && groupIds.has(id);
}

/** Ключ групи для React: id, а для групи поза каталогом — її код. */
export function changeGroupKey(group: ChangeGroup['group']): string {
  return group.id ?? `code:${group.code}`;
}

export interface MyTargets {
  groupIds: ReadonlySet<string>;
  /** Підписи обраних викладачів: «Кренцін», «Крисак Л.В.». */
  teachers: readonly string[];
}

export function myTargets(favorites: readonly ScheduleTarget[]): MyTargets {
  return {
    groupIds: new Set(favorites.filter((f) => f.type === 'GROUP').map((f) => f.id)),
    teachers: favorites.filter((f) => f.type === 'TEACHER').map((f) => f.label),
  };
}

function nameParts(name: string): { surname: string; initials: string } {
  const [surname = '', ...rest] = normalizeText(name).replace(/\./g, ' ').split(/\s+/).filter(Boolean);
  return { surname, initials: rest.map((part) => part.charAt(0)).join('') };
}

/**
 * «Крисак Л.» і «Крисак Л.В.» — та сама людина, «Крисак Л.» і «Крисак А.О.» — ні (DOMAIN §10:
 * однофамільців розрізняють ініціалами). Без ініціалів з одного боку — збіг за прізвищем.
 */
export function sameTeacher(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const x = nameParts(a);
  const y = nameParts(b);
  if (!x.surname || x.surname !== y.surname) return false;
  const shorter = x.initials.length <= y.initials.length ? x.initials : y.initials;
  const longer = shorter === x.initials ? y.initials : x.initials;
  return longer.startsWith(shorter);
}

/** Викладачі рядка: поділена на підгрупи пара й обʼєднані підгрупи друкують двох через «/». */
function rowTeachers(text: string | null | undefined): string[] {
  return (text ?? '').split('/').map((part) => part.trim()).filter(Boolean);
}

function rowMentions(item: ChangeView, teachers: readonly string[]): boolean {
  const named = [...rowTeachers(item.from.teacher), ...rowTeachers(item.to.teacher)];
  return teachers.some((teacher) => named.some((name) => sameTeacher(name, teacher)));
}

/** Групи з рядками, що проходять фільтр; для «лише моїх» з чужої групи лишаються рядки з моїми викладачами. */
export function filterChangeGroups(groups: readonly ChangeGroup[], filter: ChangesFilter, mine: MyTargets): ChangeGroup[] {
  const query = filter.query.trim();
  return groups
    .filter((entry) => filter.courses.length === 0 || filter.courses.includes(entry.group.course))
    .filter((entry) => !query || matchScore(query, entry.group.code) >= 60)
    .map((entry) => {
      if (!filter.mineOnly || isMyGroup(mine.groupIds, entry.group.id)) return entry;
      return { ...entry, items: entry.items.filter((item) => rowMentions(item, mine.teachers)) };
    })
    .filter((entry) => entry.items.length > 0);
}

/** Скільки змін у рядках груп: пара, що в день блоку йде за розкладом, надрукована поруч із ним, але нічого не змінює. */
export function countChanges(groups: readonly ChangeGroup[]): number {
  return groups.reduce((sum, { items }) => sum + items.filter((item) => item.rowType !== 'AS_SCHEDULED').length, 0);
}

export function hasMyTargets(mine: MyTargets): boolean {
  return mine.groupIds.size > 0 || mine.teachers.length > 0;
}

/** Курси, що трапляються в замінах дня (для фільтрів «1 курс»…). */
export function coursesIn(groups: readonly ChangeGroup[]): number[] {
  return [...new Set(groups.map((g) => g.group.course))].sort((a, b) => a - b);
}

export function parseCourses(raw: string | null): number[] {
  if (!raw) return [];
  return [...new Set(raw.split(',').map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 6))].sort((a, b) => a - b);
}

/**
 * Причина, яку мають щонайменше два рядки й більшість рядків дня («Викладач відсутній»): її пишемо один раз
 * під списком, а в рядках — лише інші. null — спільної причини немає.
 */
export function dominantReason(groups: readonly ChangeGroup[]): string | null {
  const counts = new Map<string, number>();
  let total = 0;
  for (const group of groups) {
    for (const item of group.items) {
      total += 1;
      const hint = reasonHint(item.reasonText);
      if (hint) counts.set(hint, (counts.get(hint) ?? 0) + 1);
    }
  }
  let best: string | null = null;
  for (const [hint, count] of counts) if (best === null || count > (counts.get(best) ?? 0)) best = hint;
  const count = best ? (counts.get(best) ?? 0) : 0;
  return best && count >= 2 && count * 2 > total ? best : null;
}
