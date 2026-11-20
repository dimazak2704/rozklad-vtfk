/**
 * Захищені файли (ROADMAP §5.5, DEC-33). SPA входить токеном у заголовку, без cookie, тож `<img src>` і
 * `<a href>` на `/api/**` отримали б 401. Усе, що віддає ядро як файл (документи, експорти, фото довідок),
 * завантажуємо запитом з токеном у Blob і далі:
 * - показуємо через `useObjectUrl` (адресу `blob:` звільняємо, коли компонент зникає або адреса змінилась);
 * - віддаємо людині через `downloadFile` / `saveFile`: на телефоні — системне меню «Поділитися» (Web Share з
 *   файлами), в iOS Safari без нього — файл у новій вкладці, деінде — звичайне `<a download>`.
 */
import { useCallback, useEffect, useState } from 'react';
import { API_BASE, buildUrl, fileNameFromDisposition, MOCK_API, type QueryParams } from '@/api/client';
import { ApiError, errorFromResponse } from '@/api/errors';
import { DEV_ROLES } from '@/auth/devUser';
import { getAccessToken } from '@/auth/userManager';

/** Мок-API (лише dev) відрізняє персонал від гостя за цим токеном, як і `api/client.ts`. */
const MOCK_TOKEN = MOCK_API && DEV_ROLES.some((role) => role === 'ADMIN' || role === 'TEACHER') ? 'mock-dev-staff' : null;

export interface FileRequestOptions {
  method?: 'GET' | 'POST';
  query?: QueryParams;
  /** Обʼєкт → JSON. */
  body?: unknown;
  signal?: AbortSignal;
  /** За замовчуванням 60 с: документ може формуватися довше за звичайний запит. */
  timeoutMs?: number;
}

/** Відповідь-файл разом із заголовками (`X-Page-Count`, `X-Report-Job-Id`, `Content-Disposition`). */
export interface FetchedFile {
  status: number;
  blob: Blob;
  /** Назва з `Content-Disposition`; `null`, якщо сервер її не дав. */
  fileName: string | null;
  headers: Headers;
}

function resolveUrl(url: string, query?: QueryParams): string {
  // повна адреса API (`/api/admin/…`) лишається як є; шлях без префікса отримує його, як у клієнті API
  return url.startsWith(`${API_BASE}/`) && !query ? url : buildUrl(url, query);
}

/**
 * Запит файлу з токеном. Помилка — `ApiError` з українським повідомленням з ProblemDetail (як у клієнті API):
 * мережа, тайм-аут, скасування або статус ≥ 400.
 */
export async function fetchFile(url: string, options: FileRequestOptions = {}): Promise<FetchedFile> {
  const { method = 'GET', query, body, signal, timeoutMs = 60_000 } = options;
  const headers = new Headers({ Accept: '*/*' });
  const token = (await getAccessToken()) ?? MOCK_TOKEN;
  if (token) headers.set('Authorization', `Bearer ${token}`);
  let payload: string | undefined;
  if (body !== undefined && body !== null) {
    payload = JSON.stringify(body);
    headers.set('Content-Type', 'application/json');
  }

  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const abort = () => controller.abort();
  if (signal?.aborted) controller.abort();
  signal?.addEventListener('abort', abort, { once: true });

  try {
    let response: Response;
    try {
      response = await fetch(resolveUrl(url, query), { method, headers, body: payload, signal: controller.signal });
    } catch (cause) {
      if (timedOut) throw new ApiError({ status: 0, kind: 'timeout', cause });
      if (signal?.aborted) throw new ApiError({ status: 0, kind: 'aborted', cause });
      throw new ApiError({ status: 0, kind: 'network', cause });
    }
    if (!response.ok) throw await errorFromResponse(response);
    const blob = await response.blob();
    return {
      status: response.status,
      blob,
      fileName: fileNameFromDisposition(response.headers.get('Content-Disposition')),
      headers: response.headers,
    };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

/** Лише вміст файлу. */
export async function fetchBlob(url: string, options?: FileRequestOptions): Promise<Blob> {
  return (await fetchFile(url, options)).blob;
}

// ───────────────────────── Показ: адреса blob: ─────────────────────────

export interface ObjectUrlState {
  /** `blob:`-адреса для `<img src>` / `<iframe>`; `null`, поки файл не готовий. */
  url: string | null;
  /** Відповідь разом із заголовками (наприклад, `X-Page-Count`). */
  file: FetchedFile | null;
  loading: boolean;
  error: unknown;
  /** Завантажити ще раз (після помилки). */
  retry: () => void;
}

/**
 * Захищений файл як адреса `blob:`. Адреса звільняється (`URL.revokeObjectURL`), коли компонент зникає або
 * `url` змінюється; незавершений запит попередньої адреси скасовується. `url = null` — нічого не вантажимо.
 */
export function useObjectUrl(url: string | null): ObjectUrlState {
  const [attempt, setAttempt] = useState(0);
  // результат привʼязаний до ключа «адреса + спроба»: інший ключ — ще вантажимо (без setState в ефекті)
  const [settled, setSettled] = useState<{ key: string; url: string | null; file: FetchedFile | null; error: unknown } | null>(null);
  const retry = useCallback(() => setAttempt((n) => n + 1), []);
  const key = url === null ? null : `${attempt}|${url}`;

  useEffect(() => {
    if (url === null || key === null) return;
    const controller = new AbortController();
    let objectUrl: string | null = null;
    fetchFile(url, { signal: controller.signal }).then(
      (file) => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(file.blob);
        setSettled({ key, url: objectUrl, file, error: null });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setSettled({ key, url: null, file: null, error });
      },
    );
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [url, key]);

  if (key === null) return { url: null, file: null, loading: false, error: null, retry };
  if (settled?.key !== key) return { url: null, file: null, loading: true, error: null, retry };
  return { url: settled.url, file: settled.file, loading: false, error: settled.error, retry };
}

// ───────────────────────── Збереження: поділитися, вкладка, завантаження ─────────────────────────

/** Як файл дійшов до людини. `cancelled` — вона закрила меню «Поділитися» чи вкладку. */
export type SaveOutcome = 'shared' | 'opened' | 'downloaded' | 'cancelled';

/** Скільки живе адреса `blob:` у вкладці iOS: вистачає, щоб відкрити файл і зберегти його. */
const TAB_URL_TTL_MS = 10 * 60_000;
/** Посилання `<a download>` браузер забирає не одразу (Firefox) — звільняємо памʼять трохи згодом. */
const LINK_URL_TTL_MS = 10_000;

/** iPhone, iPod і iPad (iPadOS називає себе Mac, але має сенсорний екран). */
export function isIos(nav: Navigator = navigator): boolean {
  return /iPad|iPhone|iPod/.test(nav.userAgent) || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}

/** Телефон чи планшет: пальцем, не мишею. */
function coarsePointer(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
}

/** Чи покаже система меню «Поділитися» з цим файлом (лише на сенсорних пристроях: на ПК зручніше завантаження). */
export function canShareFile(file: File): boolean {
  return coarsePointer() && typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] });
}

function asFile(blob: Blob, name: string): File {
  return blob instanceof File && blob.name === name ? blob : new File([blob], name, { type: blob.type });
}

function clickDownloadLink(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), LINK_URL_TTL_MS);
}

function showInTab(tab: Window, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  // вкладка лише для перегляду: без доступу до сторінки, що її відкрила
  tab.opener = null;
  tab.location.href = url;
  setTimeout(() => URL.revokeObjectURL(url), TAB_URL_TTL_MS);
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

/**
 * Віддати готовий Blob людині. Викликайте прямо з натискання (без `await` перед цим), щоб браузер не заблокував
 * меню «Поділитися» чи нову вкладку:
 * 1. телефон із Web Share для файлів → системне меню (зберегти, Telegram, пошта);
 * 2. iOS без нього → файл у новій вкладці (Safari ігнорує `download` для `blob:` у старих версіях);
 * 3. інакше → `<a download>`.
 * Меню «Поділитися» відмовило не через людину (минула активація жесту) → звичайне завантаження.
 */
export async function saveFile(blob: Blob, name: string): Promise<SaveOutcome> {
  const file = asFile(blob, name);
  if (canShareFile(file)) {
    try {
      await navigator.share({ files: [file], title: name });
      return 'shared';
    } catch (error) {
      if (isAbort(error)) return 'cancelled';
      // NotAllowedError і подібне: падаємо до звичайного збереження
    }
  }
  if (isIos()) {
    const tab = window.open('', '_blank');
    if (tab) {
      showInTab(tab, file);
      return 'opened';
    }
  }
  clickDownloadLink(file, name);
  return 'downloaded';
}

/**
 * Завантажити захищений файл і віддати людині (`saveFile`). Назва — з `Content-Disposition`, а якщо сервер її
 * не дав — `name`. В iOS без Web Share вкладку відкриваємо ще в жесті натискання, до запиту, і ставимо в неї
 * файл, щойно він прийде (інакше Safari заблокує спливне вікно); помилка закриває порожню вкладку.
 */
export async function downloadFile(url: string, name: string, options?: FileRequestOptions): Promise<SaveOutcome> {
  const shareLikely = coarsePointer() && typeof navigator.share === 'function' && typeof navigator.canShare === 'function';
  const tab = !shareLikely && isIos() ? window.open('', '_blank') : null;
  if (tab) tab.document.title = name;
  let fetched: FetchedFile;
  try {
    fetched = await fetchFile(url, options);
  } catch (error) {
    tab?.close();
    throw error;
  }
  const fileName = fetched.fileName || name;
  if (tab) {
    if (tab.closed) return 'cancelled';
    showInTab(tab, asFile(fetched.blob, fileName));
    return 'opened';
  }
  return saveFile(fetched.blob, fileName);
}
