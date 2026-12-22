/** Правило Static Routing API (`InstallEvent.addRoutes`); типів для нього в TypeScript ще немає. */
interface StaticRoute {
  condition: { requestMethod: string; urlPattern: string };
  source: 'network';
}

interface RoutedInstallEvent {
  addRoutes?: (routes: StaticRoute[]) => Promise<void>;
  waitUntil: (done: Promise<unknown>) => void;
}

/**
 * Збереження (POST, PUT, PATCH, DELETE до /api) йдуть у мережу повз Service Worker. Він їх і так не обробляє, але в
 * Chromium запит сторінки, що закривається, з `keepalive` губиться, якщо має пройти через воркер: відповідь на заміну
 * чи видалення відсутності, надіслані в мить оновлення сторінки, не доходили до сервера. Браузер без `addRoutes`
 * лишається з попередньою поведінкою, а збій правила не заважає встановити воркер.
 *
 * У воркер функція йде текстом (toString), тож вона самодостатня: жодних посилань на змінні модуля.
 */
export const sendWritesDirectly = (event: RoutedInstallEvent): void => {
  if (typeof event.addRoutes !== 'function') return;
  const routes = ['POST', 'PUT', 'PATCH', 'DELETE'].map((requestMethod): StaticRoute => ({
    condition: { requestMethod, urlPattern: '/api/*' },
    source: 'network',
  }));
  try {
    event.waitUntil(event.addRoutes(routes).catch(() => undefined));
  } catch {
    // правило відхилено одразу (TypeError) — воркер працює й без нього
  }
};

/** Сценарій, який воркер підключає через `importScripts` (workbox у vite.config.ts). */
export const SW_ROUTES_SOURCE = `self.addEventListener('install', ${sendWritesDirectly.toString()});\n`;
