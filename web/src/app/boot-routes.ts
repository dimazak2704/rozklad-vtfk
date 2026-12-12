/**
 * Публічні сторінки, код яких збірка додає до списку старту (src/app/boot.ts): відкрили `/g/3КІ1` — код сторінки
 * розкладу групи вантажиться разом з кодом застосунку, а не після нього. Шляхи — ті самі, що в реєстрі маршрутів
 * (routes.ts); тест boot-routes.test.ts звіряє їх і файли сторінок. Окремий файл без імпортів, бо його читає
 * vite.config.ts.
 */
export const BOOT_PAGES: ReadonlyArray<{ path: string; page: string }> = [
  { path: '/', page: 'src/pages/public/HomePage.tsx' },
  { path: '/g/:code', page: 'src/pages/public/GroupSchedulePage.tsx' },
  { path: '/t/:id', page: 'src/pages/public/TeacherSchedulePage.tsx' },
  { path: '/r/:id', page: 'src/pages/public/RoomSchedulePage.tsx' },
  { path: '/changes', page: 'src/pages/public/ChangesPage.tsx' },
  { path: '/bells', page: 'src/pages/public/BellsPage.tsx' },
  { path: '/about', page: 'src/pages/public/AboutPage.tsx' },
  { path: '/privacy', page: 'src/pages/public/PrivacyPage.tsx' },
];

/** Шаблон шляху React Router → регулярний вираз для `location.pathname` (рядком, для JSON). */
export function pathPattern(path: string): string {
  if (path === '/') return '^/$';
  if (!/^(\/(:?[\w-]+))+$/.test(path)) throw new Error(`Непідтримуваний шлях сторінки старту: ${path}`);
  return `^${path.replace(/:[\w-]+/g, '[^/]+')}/?$`;
}
