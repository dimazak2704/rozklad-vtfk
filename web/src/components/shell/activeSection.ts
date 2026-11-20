import { matchPath } from 'react-router';

/** Сторінки розкладу групи, викладача й аудиторії належать розділу «Розклад» (головна). */
const SCHEDULE_PATHS = ['/g/:code', '/t/:id', '/r/:id'];

/** Головні сторінки макетів: лише точний збіг, інакше «Сьогодні» світилося б на кожній підсторінці. */
const EXACT_PATHS = new Set(['/', '/me', '/s', '/admin']);

/** Те, що потрібно для пошуку активного пункту: пункт реєстру (`nav.activePrefix`) або вкладка (`activePrefix`). */
export interface ActiveCandidate {
  id: string;
  path: string;
  activePrefix?: string;
  nav?: { activePrefix?: string };
}

/**
 * Який пункт навігації активний для адреси. Один збіг на всю навігацію: шапка й нижні вкладки
 * беруть його звідси, тож «Розклад» підсвічено і на /g/4КІ1, і рівно один пункт має aria-current.
 */
export function activeNavId(items: readonly ActiveCandidate[], pathname: string): string | null {
  // найдовший збіг виграє: /me/absences — «Відсутності», а не «Мій розклад»
  const ranked = [...items].sort((a, b) => b.path.length - a.path.length);
  for (const item of ranked) {
    if (matchPath({ path: item.path, end: EXACT_PATHS.has(item.path) }, pathname)) return item.id;
    if (item.path === '/' && SCHEDULE_PATHS.some((path) => matchPath({ path, end: true }, pathname))) return item.id;
  }
  // «Довідники»: пункт однієї сторінки каталогу світиться на всіх його сторінках
  for (const item of ranked) {
    const prefix = item.activePrefix ?? item.nav?.activePrefix;
    if (prefix && (pathname === prefix || pathname.startsWith(`${prefix}/`))) return item.id;
  }
  return null;
}
