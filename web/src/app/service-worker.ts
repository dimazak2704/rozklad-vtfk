/**
 * Реєстрація Service Worker PWA (vite.config.ts, `injectRegister: false`). Воркер одразу заздалегідь кешує
 * оболонку (≈800 КБ коду), тож реєструємо його не на `load` (сторінка стартує після першого малювання, і
 * `load` настає раніше, ніж завантажився код), а коли перша сторінка вже показана й браузер вільний: інакше
 * кеш воркера ділив би мережу й зʼєднання з кодом і даними, які людина чекає просто зараз.
 */

/** Найдовше, скільки чекаємо вільної хвилини браузера після першого рендеру. */
export const SW_IDLE_TIMEOUT_MS = 5000;
/** Затримка після першого рендеру: дані сторінки й шрифти встигають прийти. */
export const SW_DELAY_MS = 3000;

interface Scheduler {
  setTimeout: (callback: () => void, ms: number) => unknown;
  requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => unknown;
}

export function registerServiceWorkerLater(
  container: Pick<ServiceWorkerContainer, 'register'> | undefined = typeof navigator === 'undefined' ? undefined : navigator.serviceWorker,
  scheduler: Scheduler = window,
): void {
  if (!container) return;
  const register = () => {
    // без воркера сайт працює як звичайний (без офлайну), тож збій реєстрації сторінку не ламає
    void container.register('/sw.js', { scope: '/' }).catch(() => undefined);
  };
  scheduler.setTimeout(() => {
    if (scheduler.requestIdleCallback) scheduler.requestIdleCallback(register, { timeout: SW_IDLE_TIMEOUT_MS });
    else register();
  }, SW_DELAY_MS);
}
