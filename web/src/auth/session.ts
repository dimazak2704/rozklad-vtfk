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

/**
 * Забуває користувача у вкладці (сервер не прийняв токен). Гостю нічого не вантажить. Не падає.
 * Запис сесії могли прибрати повз нас (очищення даних сайту), а завантажений модуль входу ще памʼятає людину:
 * тоді забуває і він, інакше сторінка входу бачила б «увійшов» і вела назад по колу.
 */
export async function forgetUser(): Promise<void> {
  if (!hasStoredSession() && !loading) return;
  try {
    await (await loadAuth()).forgetRejectedUser();
  } catch {
    // модуль входу не завантажився — прибираємо запис сесії самі, щоб сторінка входу не бачила «увійшов»
    sessionStorageOrNull()?.removeItem(OIDC_USER_KEY);
  }
}

/**
 * Людина збирається увійти (навела курсор, торкнулася чи перейшла Tab на «Увійти»): модуль входу й опис
 * сервісу входу вантажимо наперед, тож клік одразу веде на сторінку входу, без двох кіл до сервера.
 * Тихо: збій повторить і покаже сам вхід.
 */
export function prepareSignIn(): void {
  loadAuth()
    .then((auth) => auth.warmSignIn())
    .catch(() => undefined);
}

/** Чи можна зараз вийти (`prepareSignOut` з userManager.ts); сервіс входу не відповідає — помилка. */
export async function prepareSignOut(): Promise<void> {
  await (await loadAuth()).prepareSignOut();
}

/**
 * Вхід через сервіс входу: переходить на його сторінку (`state` повернеться після входу). Опис сервісу входу,
 * запитаний наперед (`prepareSignIn`), береться готовим, а запит, що ще йде, — не повторюється.
 */
export async function signInRedirect(state: unknown): Promise<void> {
  const auth = await loadAuth();
  await auth.warmSignIn();
  await auth.userManager.signinRedirect({ state });
}
