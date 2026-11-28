/**
 * Відповіді, які вбудований скрипт старту (index.html) запитав ще до завантаження коду: meta і дані першої
 * сторінки (довідники, розклад, заміни). Клієнт API бере таку відповідь замість власного запиту з тією самою
 * адресою — один раз і лише гостьовий GET без токена. Відповідь, яку ніхто не взяв за `PREFETCH_TTL_MS`,
 * вважається застарілою: тоді йде звичайний запит.
 */

export interface PrefetchEntry {
  response: Promise<Response>;
  /** Коли запит пішов і коли прийшла відповідь (справжній час браузера): для звіряння годинника з meta. */
  sentAt: number;
  receivedAt?: number;
}

declare global {
  interface Window {
    __rozkladPrefetch?: Record<string, PrefetchEntry | undefined>;
    /** Виконується, коли скрипт старту поставив усі запити першої сторінки (і ті, що чекали на meta). */
    __rozkladPrefetchReady?: Promise<unknown>;
  }
}

/** Скільки секунд запит наперед лишається свіжим. */
export const PREFETCH_TTL_MS = 15_000;

function entries(): Record<string, PrefetchEntry | undefined> | undefined {
  return typeof window === 'undefined' ? undefined : window.__rozkladPrefetch;
}

/** Запит наперед для цієї адреси, не забираючи його (лише свіжий). */
export function peekPrefetched(url: string, now: number = Date.now()): PrefetchEntry | undefined {
  const entry = entries()?.[url];
  return entry && now - entry.sentAt <= PREFETCH_TTL_MS ? entry : undefined;
}

/** Забирає запит наперед для цієї адреси: другий виклик з тією самою адресою вже нічого не отримає. */
export function takePrefetched(url: string, now: number = Date.now()): PrefetchEntry | undefined {
  const all = entries();
  const entry = peekPrefetched(url, now);
  if (all && url in all) delete all[url];
  return entry;
}

/** Чекає, доки скрипт старту поставить усі запити наперед (без нього — одразу). Не падає. */
export function bootPrefetchReady(): Promise<void> {
  const ready = typeof window === 'undefined' ? undefined : window.__rozkladPrefetchReady;
  return Promise.resolve(ready).then(
    () => undefined,
    () => undefined,
  );
}

/** Адреси свіжих запитів наперед, яких ще ніхто не забрав. */
export function prefetchedUrls(now: number = Date.now()): string[] {
  return Object.keys(entries() ?? {}).filter((url) => peekPrefetched(url, now) !== undefined);
}
