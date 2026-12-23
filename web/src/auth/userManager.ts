import { UserManager, WebStorageStateStore, type User } from 'oidc-client-ts';
import { openSwitchedAccount } from './accountSwitch';
import { oidcConfig } from './config';

/**
 * Єдиний екземпляр UserManager: його використовує і React (AuthProvider), і API-клієнт,
 * щоб брати свіжий access token поза компонентами.
 *
 * Refresh token-а публічний клієнт не отримує: тихе оновлення йде прихованим iframe на
 * `/auth/oauth2/authorize?prompt=none` (сесія сервісу входу в cookie) з поверненням на
 * `/login/silent.html`. Сесії вже немає — сервер відповідає `login_required`, і користувача забуваємо.
 */
export const userManager = new UserManager({
  authority: oidcConfig.authority,
  client_id: oidcConfig.clientId,
  redirect_uri: `${window.location.origin}${oidcConfig.callbackPath}`,
  silent_redirect_uri: `${window.location.origin}${oidcConfig.silentPath}`,
  post_logout_redirect_uri: `${window.location.origin}/`,
  response_type: 'code',
  scope: oidcConfig.scope,
  automaticSilentRenew: true,
  monitorSession: false,
  loadUserInfo: false,
  // sessionStorage: токен живе лише у вкладці й не переживає закриття браузера
  userStore: new WebStorageStateStore({ store: window.sessionStorage }),
});

/** Відповіді prompt=none, які означають «сесії входу більше немає»: тихо вже не оновити. */
const SESSION_ENDED = new Set(['login_required', 'interaction_required', 'consent_required', 'account_selection_required']);

/** Чи сказав сервер входу, що сесії немає (вийшли, відкликали доступ, минув строк). */
export function isSessionEnded(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { name, error: code } = error as { name?: unknown; error?: unknown };
  return name === 'ErrorResponse' && typeof code === 'string' && SESSION_ENDED.has(code);
}

type SessionManager = Pick<UserManager, 'getUser' | 'signinSilent' | 'removeUser'>;

const settling = new WeakMap<object, Promise<void>>();
/** Вкладка вже відкриває сторінку іншого облікового запису. */
const switched = new WeakSet<object>();

/**
 * Сесія входу вже не цієї людини: забуваємо користувача у вкладці, і сторінка бачить гостя. Далі перший запит,
 * якому потрібен вхід, веде на /login. Мережеві збої сюди не потрапляють: тоді токен живе до кінця свого строку.
 *
 * Той самий `login_required` бібліотека дає й тоді, коли сесія є, але в ній інший обліковий запис (його обрали в
 * Google чи ввійшли ним в іншій вкладці). Гість без «Вийти» при живій сесії — пастка на спільному компʼютері,
 * тож питаємо ще раз, уже без попереднього користувача: є сесія — вкладка переходить на її обліковий запис.
 * Захищена сторінка тим часом сама веде на вхід і може встигнути першою: тоді те саме робить повернення з
 * нього (AuthHost, `isOtherTabOwner`).
 */
export function forgetEndedSession(
  error: unknown,
  manager: SessionManager = userManager,
  openSwitched: (user: User, from: string) => void = openSwitchedAccount,
): Promise<void> {
  if (!isSessionEnded(error)) return Promise.resolve();
  let pending = settling.get(manager);
  if (!pending) {
    pending = settleEndedSession(manager, openSwitched).finally(() => settling.delete(manager));
    settling.set(manager, pending);
  }
  return pending;
}

async function settleEndedSession(manager: SessionManager, openSwitched: (user: User, from: string) => void): Promise<void> {
  try {
    const previous = await manager.getUser();
    // уже забули (401 чи вихід) — входити за людину не можна
    if (!previous) return;
    // гостя захищена сторінка одразу веде на /login, тож адресу беремо до того, як забули
    const from = window.location.pathname + window.location.search;
    await manager.removeUser();
    const found = await manager.signinSilent();
    if (!found || found.profile.sub === previous.profile.sub) return;
    switched.add(manager);
    openSwitched(found, from);
  } catch {
    // сесії справді немає або сервіс входу не відповів — лишається гість
  }
}

/** Сервер не прийняв токен (401): забуває користувача. Запізніла відповідь попередній людині нового не чіпає. */
export async function forgetRejectedUser(manager: Pick<UserManager, 'removeUser'> = userManager): Promise<void> {
  if (!switched.has(manager)) await manager.removeUser();
}

userManager.events.addSilentRenewError((error) => void forgetEndedSession(error));

const discoveries = new WeakMap<object, Promise<void>>();

/**
 * Опис сервісу входу (`/auth/.well-known/openid-configuration`) наперед. Перед переходом на вхід UserManager
 * читає його з мережі, а вже прочитаний бере з памʼяті, тож запит наперед (людина навела на «Увійти») знімає
 * одне коло до сервера з кліку. Паралельні виклики чекають той самий запит; збій не запамʼятовуємо.
 */
export function warmSignIn(manager: Pick<UserManager, 'metadataService'> = userManager): Promise<void> {
  let pending = discoveries.get(manager);
  if (!pending) {
    pending = manager.metadataService.getMetadata().then(() => undefined);
    discoveries.set(manager, pending);
    pending.catch(() => discoveries.delete(manager));
  }
  return pending;
}

/** Скільки чекаємо сервіс входу перед виходом. */
const SIGN_OUT_WAIT_MS = 10_000;

/**
 * Перед виходом: чи відповідає сервіс входу. UserManager спершу забуває користувача і лише тоді веде на
 * `/auth/connect/logout`; якби сервіс не відповів, вкладка показала б гостя, а сесія в браузері жила б далі й
 * впустила б наступну людину без пароля. Питаємо мережу щоразу: опис у памʼяті нічого не каже про «зараз».
 */
export async function prepareSignOut(manager: Pick<UserManager, 'metadataService' | 'settings'> = userManager): Promise<void> {
  const response = await fetch(manager.settings.metadataUrl, { cache: 'no-store', signal: AbortSignal.timeout(SIGN_OUT_WAIT_MS) });
  if (!response.ok) throw new Error(`Сервіс входу відповів ${response.status}`);
  await warmSignIn(manager);
}

/** Скільки секунд до кінця дії токена вже варто оновити його заздалегідь. */
export const RENEW_BEFORE_SECONDS = 30;

let renewing: Promise<User | null> | null = null;

/** Одне оновлення на всі паралельні запити. */
function renewOnce(manager: Pick<UserManager, 'signinSilent'>): Promise<User | null> {
  renewing ??= manager.signinSilent().finally(() => {
    renewing = null;
  });
  return renewing;
}

/**
 * Тихо оновлює токени зараз, а не перед кінцем строку. Потрібно після повернення з повторного входу через Google:
 * сервіс входу тоді дає сесії новий id, а `sid` старого ID token-а лишається від попереднього, і вихід з ним
 * сервер відхилив би (сесія жила б далі). Нові токени несуть новий `sid`, а якщо людина обрала інший обліковий
 * запис Google, вкладка переходить на нього (`forgetEndedSession`). Сесії немає — користувача забуваємо; мережевий
 * збій нічого не ламає.
 */
export async function renewSession(manager: SessionManager = userManager): Promise<void> {
  try {
    await renewOnce(manager);
  } catch (error) {
    await forgetEndedSession(error, manager);
  }
}

/**
 * Access token для запиту. Токен, що закінчився або от-от закінчиться (ноутбук спав довше за строк
 * токена, таймер автооновлення не спрацював), спершу тихо оновлюємо, а не шлемо запит без нього:
 * інакше збереження отримало б 401, сторінка пішла б на вхід і правка зникла б. `null` — користувач
 * не увійшов або оновити не вдалося (тоді 401 веде на вхід, як і раніше).
 */
export async function getAccessToken(
  manager: SessionManager = userManager,
): Promise<string | null> {
  // сторінка вже замінюється: її запити належать попередній людині й не мають піти від імені нової
  if (switched.has(manager)) return new Promise(() => undefined);
  let user: User | null;
  try {
    user = await manager.getUser();
  } catch {
    return null;
  }
  if (!user) return null;
  const fresh = !user.expired && (user.expires_in === undefined || user.expires_in > RENEW_BEFORE_SECONDS);
  if (fresh) return user.access_token;
  try {
    const renewed = await renewOnce(manager);
    if (renewed && !renewed.expired) return renewed.access_token;
  } catch (error) {
    // сесії входу немає — забуваємо користувача; сервер входу недоступний — вирішуємо за старим токеном
    if (isSessionEnded(error)) {
      await forgetEndedSession(error, manager);
      return switched.has(manager) ? new Promise(() => undefined) : null;
    }
  }
  return user.expired ? null : user.access_token;
}
