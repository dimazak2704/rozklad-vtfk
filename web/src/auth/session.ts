/**
 * Вхід без бібліотеки входу на старті. Гість (а це майже всі відвідувачі) не вантажить oidc-client-ts і
 * react-oidc-context: чи є сесія, видно з `sessionStorage` (той самий ключ, під яким UserManager зберігає
 * користувача, userManager.ts), а сам модуль входу (`./userManager`) вантажиться, лише коли сесія є, коли
 * людина натиснула «Увійти» чи повернулася зі сторінки входу.
 */
import type * as UserManagerModule from './userManager';
import { oidcConfig } from './config';

type AuthModule = typeof UserManagerModule;

/** Ключ користувача в `sessionStorage`: `WebStorageStateStore` (префікс `oidc.`) + `user:<authority>:<client_id>`. */
export const OIDC_USER_KEY = `oidc.user:${oidcConfig.authority}:${oidcConfig.clientId}`;

function sessionStorageOrNull(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    // сховище вимкнене налаштуваннями браузера: тоді й UserManager не зберігав би сесію
    return null;
  }
}

/** Чи лежить у вкладці сесія входу (можливо, вже прострочена — її перевірить UserManager). */
export function hasStoredSession(storage: Storage | null = sessionStorageOrNull()): boolean {
  return Boolean(storage?.getItem(OIDC_USER_KEY));
}

/** Чи потрібен модуль входу з першої миті: у вкладці є сесія або це повернення зі сторінки входу. */
export function needsAuthOnStart(location: Pick<Location, 'pathname'> = window.location): boolean {
  return hasStoredSession() || location.pathname === oidcConfig.callbackPath;
}

let loading: Promise<AuthModule> | null = null;

/**
 * Модуль входу (UserManager, oidc-client-ts) — окремою частиною коду, один раз на вкладку. Не завантажився
 * (немає мережі, сайт оновили) — наступний виклик спробує знову.
 */
export function loadAuth(load: () => Promise<AuthModule> = () => import('./userManager')): Promise<AuthModule> {
  loading ??= load().catch((error: unknown) => {
    loading = null;
    throw error;
  });
  return loading;
}

/**
 * Access token для запиту (`getAccessToken` з userManager.ts). Без сесії у вкладці — `null` одразу, без
 * завантаження модуля входу. Модуль не завантажився — теж `null`: запит іде гостьовим, а той, якому вхід
 * обовʼязковий, отримує 401 і веде на вхід.
 */
export async function getAccessToken(): Promise<string | null> {
  if (!hasStoredSession()) return null;
  try {
    return await (await loadAuth()).getAccessToken();
  } catch {
    return null;
  }
}

/** Тихо оновлює токени (`renewSession` з userManager.ts); без сесії оновлювати нічого. */
export async function renewSession(): Promise<void> {
  if (!hasStoredSession()) return;
  await (await loadAuth()).renewSession();
}

/** Забуває користувача у вкладці (сервер не прийняв токен). Без сесії — нічого не вантажить. Не падає. */
export async function forgetUser(): Promise<void> {
  if (!hasStoredSession()) return;
  try {
    await (await loadAuth()).userManager.removeUser();
  } catch {
    // модуль входу не завантажився — прибираємо запис сесії самі, щоб сторінка входу не бачила «увійшов»
    sessionStorageOrNull()?.removeItem(OIDC_USER_KEY);
  }
}

/** Вхід через сервіс входу: переходить на його сторінку (`state` повернеться після входу). */
export async function signInRedirect(state: unknown): Promise<void> {
  await (await loadAuth()).userManager.signinRedirect({ state });
}
