/**
 * Реєстрація Service Worker PWA (vite.config.ts, `injectRegister: false`). Воркер одразу заздалегідь кешує
 * оболонку (≈800 КБ коду), тож реєструємо його не на `load` (сторінка стартує після першого малювання, і
 * `load` настає раніше, ніж завантажився код), а коли перша сторінка вже показана й браузер вільний: інакше
 * кеш воркера ділив би мережу й зʼєднання з кодом і даними, які людина чекає просто зараз.
 */
import { PAGES_CACHE } from '@/api/offline-shell-plugin';

/** Найдовше, скільки чекаємо вільної хвилини браузера після першого рендеру. */
export const SW_IDLE_TIMEOUT_MS = 5000;
/** Затримка після першого рендеру: дані сторінки й шрифти встигають прийти. */
export const SW_DELAY_MS = 3000;

/** Скільки чекаємо, доки новий воркер візьме керування вже відкритою сторінкою (clientsClaim). */
const CONTROL_TIMEOUT_MS = 10_000;

function controlled(container: ServiceWorkerContainer): Promise<boolean> {
  if (container.controller) return Promise.resolve(true);
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), CONTROL_TIMEOUT_MS);
    container.addEventListener(
      'controllerchange',
      () => {
        clearTimeout(timer);
        resolve(true);
      },
      { once: true },
    );
  });
}

/**
 * Перший візит. Сторінка, її код і розклад прийшли до того, як воркер узяв керування, тож у його кеші їх немає, і
 * людина, що раз відкрила розклад із QR-коду, без мережі бачила б сторінку помилки браузера. Просимо вже завантажене
 * ще раз, тепер через воркер: код віддає HTTP-кеш браузера, а кілька публічних відповідей — сервер. Оболонка лягає
 * останньою й лише коли код на місці. Далі сторінки зберігає сам воркер (runtimeCaching у vite.config.ts).
 */
export async function keepFirstVisit(container: ServiceWorkerContainer): Promise<void> {
  await container.ready;
  if (!(await controlled(container))) return;
  const pages = await caches.open(PAGES_CACHE);
  if ((await pages.keys()).length > 0) return;

  const loaded = [...new Set(performance.getEntriesByType('resource').map((entry) => entry.name))].filter((url) => new URL(url).origin === location.origin);
  const code = loaded.filter((url) => new URL(url).pathname.startsWith('/assets/'));
  const data = loaded.filter((url) => {
    const { pathname } = new URL(url);
    return pathname.startsWith('/api/public/') && pathname !== '/api/public/search';
  });
  const [codeKept] = await Promise.all([
    Promise.all(code.map((url) => fetch(url).then((response) => response.ok))).then((kept) => kept.every(Boolean)),
    Promise.allSettled(data.map((url) => fetch(url))),
  ]);
  if (!codeKept) return;
  const shell = await fetch('/');
  if (shell.ok) await pages.put('/', shell);
}

interface Scheduler {
  setTimeout: (callback: () => void, ms: number) => unknown;
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => unknown;
}

export function registerServiceWorkerLater(
  container: Pick<ServiceWorkerContainer, 'register'> | undefined = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker,
  scheduler: Scheduler = window,
  onRegistered: () => Promise<void> = () => keepFirstVisit(navigator.serviceWorker),
): void {
  if (!container) return;
  const register = () => {
    // без воркера сайт працює як звичайний (без офлайну), тож збій реєстрації сторінку не ламає
    void container
      .register('/sw.js', { scope: '/' })
      .then(onRegistered)
      .catch(() => undefined);
  };
  scheduler.setTimeout(() => {
    if (scheduler.requestIdleCallback) scheduler.requestIdleCallback(register, { timeout: SW_IDLE_TIMEOUT_MS });
    else register();
  }, SW_DELAY_MS);
}
