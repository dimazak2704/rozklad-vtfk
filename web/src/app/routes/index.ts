/**
 * Центральний реєстр маршрутів (UI.md §1, §6). Роутер, бічна панель адмінки, нижні вкладки, командна палітра
 * й заголовки вкладок браузера будуються саме звідси.
 *
 * Маршрути лежать у файлах розділів `./<area>.routes.ts` (`export const rank`, `export const routes`), які цей
 * модуль збирає сам: новий розділ — новий файл, без правок тут. Сторінка = файл у src/pages/... з
 * `export default function …Page()`.
 */
import {
  isNavVisible,
  type AppRoute,
  type LayoutKind,
  type NavContext,
  type NavRoute,
  type RouteFeatures,
  type RouteModule,
} from './model';

export {
  ADMIN_ROLES,
  isNavVisible,
  STUDENT_ROLES,
  TEACHER_ROLES,
  type AppRoute,
  type LayoutKind,
  type MeProfile,
  type NavContext,
  type NavMeta,
  type NavRoute,
  type NavSection,
  type RouteFeature,
  type RouteFeatures,
  type RouteModule,
} from './model';

/** Перевірка без звуження до any[] (Array.isArray так робить із readonly-масивами). */
function isArray(value: unknown): boolean {
  return Array.isArray(value);
}

/**
 * Збирає файли розділів у один список: за `rank`, за однакового — за назвою файлу (порядок не залежить від
 * того, як збирач перелічив файли). Повторений id чи шлях — помилка розробника: падаємо одразу, а не мовчки
 * віддаємо одну зі сторінок.
 */
export function collectRoutes(modules: Record<string, Partial<RouteModule>>): AppRoute[] {
  const files = Object.entries(modules).map(([file, module]) => {
    const { rank, routes } = module;
    if (typeof rank !== 'number' || routes === undefined || !isArray(routes)) {
      throw new Error(`${file}: файл маршрутів має експортувати \`rank\` (число) і \`routes\` (масив)`);
    }
    return { file, rank, routes };
  });
  files.sort((a, b) => a.rank - b.rank || a.file.localeCompare(b.file));

  const all = files.flatMap((entry) => entry.routes);
  const ids = new Set<string>();
  const paths = new Set<string>();
  for (const route of all) {
    if (ids.has(route.id)) throw new Error(`Маршрут з id «${route.id}» оголошено двічі`);
    if (paths.has(route.path)) throw new Error(`Шлях «${route.path}» оголошено двічі`);
    ids.add(route.id);
    paths.add(route.path);
  }
  for (const route of all) {
    if (route.parent && !ids.has(route.parent)) {
      throw new Error(`Маршрут «${route.id}» посилається на невідомого батька «${route.parent}»`);
    }
  }
  return all;
}

const COLLECTED = collectRoutes(import.meta.glob<Partial<RouteModule>>('./*.routes.ts', { eager: true }));

/** Маршрути production-збірки (без сторінок лише для `npm run dev`). */
export const ROUTES: readonly AppRoute[] = COLLECTED.filter((route) => !route.devOnly);

/** Маршрути, доступні в поточній збірці (dev-сторінки — лише в `npm run dev`). */
export const ACTIVE_ROUTES: readonly AppRoute[] = COLLECTED;

export function routesFor(layout: LayoutKind): AppRoute[] {
  return ACTIVE_ROUTES.filter((route) => route.layout === layout);
}

/**
 * Пункти навігації макета за `nav.order`. З контекстом — лише ті, які людина бачить (ролі маршруту й пункту,
 * `nav.when`); без контексту — усі (реєстр, тести). Компоненти оболонки завжди передають контекст.
 */
export function navFor(layout: LayoutKind, ctx?: NavContext): NavRoute[] {
  return ACTIVE_ROUTES.filter(
    (route): route is NavRoute => route.layout === layout && route.nav !== undefined && (!ctx || isNavVisible(route, ctx)),
  ).sort((a, b) => a.nav.order - b.nav.order);
}

/** Чи є маршрут на цьому сервері: без `feature` — завжди. */
export function routeAvailable(route: AppRoute, features: RouteFeatures): boolean {
  return !route.feature || features[route.feature];
}

export function routeById(id: string): AppRoute | undefined {
  return ACTIVE_ROUTES.find((route) => route.id === id);
}

/** Рівень вище для сторінки: маршрут-батько або нічого (верхній рівень розділу). */
export function parentRoute(id: string | undefined): AppRoute | undefined {
  const parent = id ? routeById(id)?.parent : undefined;
  return parent ? routeById(parent) : undefined;
}

/** Підпис кроку «назад»: як у меню, а для головної — «Розклад». */
export function backLabel(route: AppRoute): string {
  return route.nav?.label ?? route.title;
}

/** Шлях до розкладу групи/викладача/аудиторії. */
export const paths = {
  group: (code: string) => `/g/${encodeURIComponent(code)}`,
  teacher: (id: string) => `/t/${encodeURIComponent(id)}`,
  room: (id: string) => `/r/${encodeURIComponent(id)}`,
  login: (returnTo?: string) => (returnTo ? `/login?returnTo=${encodeURIComponent(returnTo)}` : '/login'),
} as const;
