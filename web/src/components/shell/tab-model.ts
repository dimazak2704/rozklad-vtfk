import { CalendarRange, type LucideIcon } from 'lucide-react';
import type { AppRoute, LayoutKind, NavContext, NavMeta, NavRoute } from '@/app/routes/model';

/** Макети з нижніми вкладками. Вхід і друк (`bare`) оболонки не мають. */
export type TabLayout = Extract<LayoutKind, 'public' | 'teacher' | 'student' | 'admin'>;

/** Скільки окремих вкладок поміщається поруч із «Ще» на 360 px (≥ 72 px на вкладку). */
export const MAX_PRIMARY_TABS = 4;

/** Пункт нижньої навігації: маршрут реєстру або посилання за межі макета (розклад коледжу з кабінету). */
export interface TabItem {
  id: string;
  path: string;
  label: string;
  /** Підпис на вкладці нижньої панелі, якщо `label` задовгий; у шторці «Ще» — повний `label`. */
  tabLabel?: string;
  icon: LucideIcon;
  /** Розділ адмінки: «Ще» групує пункти так само, як бічна панель. */
  section?: NavMeta['section'];
  /** Пункт активний для всіх адрес з цим префіксом («Довідники» → `/admin/catalog`). */
  activePrefix?: string;
}

export interface TabModel {
  primary: TabItem[];
  more: TabItem[];
  /** Чи є вкладка «Ще»: у кабінетах завжди (тема, вихід), на публічному сайті — лише коли є пункти. */
  hasMore: boolean;
}

/**
 * Посилання вкладок, яких немає в реєстрі макета: «Розклад» веде на розклад коледжу (`/`, публічний макет), як
 * «Розклад коледжу» в шапці. DEC-17: викладач «Сьогодні · Журнал · Розклад · Ще»; студент «Сьогодні · Оцінки ·
 * Пропуски · Ще» — свої пари він бачить у «Сьогодні», а розклад коледжу лежить першим у «Ще».
 */
const COLLEGE_SCHEDULE: TabItem & { order: number } = { id: 'college-schedule', path: '/', label: 'Розклад', icon: CalendarRange, order: 50 };
const EXTRA_PRIMARY: Partial<Record<TabLayout, Array<TabItem & { order: number }>>> = {
  teacher: [COLLEGE_SCHEDULE],
};
const EXTRA_MORE: Partial<Record<TabLayout, TabItem[]>> = {
  student: [COLLEGE_SCHEDULE],
};

function toItem(route: NavRoute): TabItem {
  return {
    id: route.id,
    path: route.path,
    // «Довідники» в «Ще» — один пункт, як у бічній панелі
    label: route.nav.sidebarLabel ?? route.nav.label,
    tabLabel: route.nav.tabLabel,
    icon: route.nav.icon,
    section: route.nav.section,
    activePrefix: route.nav.activePrefix,
  };
}

/**
 * Нижні вкладки макета для людини з контекстом `ctx` (`navFor` уже відсіяв ролі й `nav.when`):
 * до чотирьох `primary` (у порядку `nav.order`) і пункти «Ще» (`more`). Якщо комбінація ролей дає більше
 * чотирьох окремих вкладок, зайві переходять у «Ще» — панель не стискається до нечитабельних підписів.
 */
export function buildTabs(layout: TabLayout, visible: readonly NavRoute[]): TabModel {
  const own = visible.filter((route) => route.nav.tab === 'primary');
  // посилання оболонки — лише поруч із власними вкладками макета: без доступу до кабінету панель порожня
  const extras = own.length === 0 ? [] : (EXTRA_PRIMARY[layout] ?? []).map((extra) => ({ order: extra.order, item: extra }));
  const primaryAll = [
    ...own.map((route) => ({ order: route.nav.order, item: toItem(route) })),
    ...extras,
  ]
    .sort((a, b) => a.order - b.order)
    .map((entry) => entry.item);
  const primary = primaryAll.slice(0, MAX_PRIMARY_TABS);
  const overflow = primaryAll.slice(MAX_PRIMARY_TABS);
  const extraMore = own.length === 0 ? [] : (EXTRA_MORE[layout] ?? []);
  const more = [...overflow, ...extraMore, ...visible.filter((route) => route.nav.tab === 'more').map(toItem)];
  const cabinet = layout !== 'public';
  // без жодної вкладки (людина без доступу до кабінету) «Ще» теж не потрібне
  return { primary, more, hasMore: primary.length > 0 && (cabinet || more.length > 0) };
}

/** Профіль за DEC-06: `/s/profile` студента, `/me/profile` персоналу — лише коли сторінка вже є в реєстрі. */
export function profilePath(routes: readonly Pick<AppRoute, 'path' | 'roles'>[], roles: NavContext['roles']): string | null {
  const path = roles.includes('STUDENT') ? '/s/profile' : roles.some((role) => role === 'TEACHER' || role === 'ADMIN') ? '/me/profile' : null;
  if (!path) return null;
  const route = routes.find((candidate) => candidate.path === path);
  if (!route) return null;
  return !route.roles || route.roles.some((role) => roles.includes(role)) ? path : null;
}
