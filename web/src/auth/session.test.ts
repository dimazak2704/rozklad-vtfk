import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  forgetUser,
  getAccessToken,
  hasStoredSession,
  OIDC_USER_KEY,
  prepareSignIn,
  prepareSignOut,
  renewSession,
  signInRedirect,
  type loadAuth,
} from './session';

const manager = vi.hoisted(() => ({
  getAccessToken: vi.fn(() => Promise.resolve('token-1')),
  renewSession: vi.fn(() => Promise.resolve()),
  removeUser: vi.fn(() => Promise.resolve()),
  signinRedirect: vi.fn(() => Promise.resolve()),
  warmSignIn: vi.fn(() => Promise.resolve()),
  prepareSignOut: vi.fn(() => Promise.resolve()),
}));

vi.mock('./userManager', () => ({
  getAccessToken: manager.getAccessToken,
  renewSession: manager.renewSession,
  warmSignIn: manager.warmSignIn,
  prepareSignOut: manager.prepareSignOut,
  forgetRejectedUser: manager.removeUser,
  userManager: { signinRedirect: manager.signinRedirect },
}));

afterEach(() => {
  vi.clearAllMocks();
});

describe('сесія входу без бібліотеки входу на старті', () => {
  it('ключ — той самий, під яким UserManager зберігає користувача', () => {
    expect(OIDC_USER_KEY).toBe(`oidc.user:${window.location.origin}/auth:rozklad-web`);
  });

  it('гість: токена немає, і модуль входу не потрібен', async () => {
    expect(hasStoredSession()).toBe(false);
    await expect(getAccessToken()).resolves.toBeNull();
    await renewSession();
    await forgetUser();
    expect(manager.getAccessToken).not.toHaveBeenCalled();
    expect(manager.renewSession).not.toHaveBeenCalled();
    expect(manager.removeUser).not.toHaveBeenCalled();
  });

  it('є сесія: токен, оновлення й вихід ідуть через модуль входу', async () => {
    window.sessionStorage.setItem(OIDC_USER_KEY, '{}');
    expect(hasStoredSession()).toBe(true);
    await expect(getAccessToken()).resolves.toBe('token-1');
    await renewSession();
    await forgetUser();
    expect(manager.renewSession).toHaveBeenCalledTimes(1);
    expect(manager.removeUser).toHaveBeenCalledTimes(1);
  });

  it('запис сесії зник (очистили дані сайту), а модуль входу ще памʼятає людину: забуває і він', async () => {
    window.sessionStorage.setItem(OIDC_USER_KEY, '{}');
    await getAccessToken();
    window.sessionStorage.removeItem(OIDC_USER_KEY);
    await forgetUser();
    expect(manager.removeUser).toHaveBeenCalledTimes(1);
  });

  it('перед виходом питає сервіс входу, і його збій доходить до кнопки', async () => {
    await expect(prepareSignOut()).resolves.toBeUndefined();
    manager.prepareSignOut.mockRejectedValueOnce(new Error('Failed to fetch'));
    await expect(prepareSignOut()).rejects.toThrow('Failed to fetch');
  });

  it('«Увійти» довантажує модуль входу й веде на сервіс входу зі станом повернення', async () => {
    await signInRedirect({ returnTo: '/changes' });
    expect(manager.signinRedirect).toHaveBeenCalledWith({ state: { returnTo: '/changes' } });
  });

  it('«Увійти» спершу бере опис сервісу входу (готовий, якщо його запитали наперед), а потім веде на вхід', async () => {
    await signInRedirect({ returnTo: '/changes' });
    expect(manager.warmSignIn).toHaveBeenCalledTimes(1);
    expect(manager.warmSignIn.mock.invocationCallOrder[0]).toBeLessThan(manager.signinRedirect.mock.invocationCallOrder[0] ?? 0);
  });

  it('опис сервісу входу не прийшов: на вхід не ведемо, помилку отримує сторінка входу', async () => {
    manager.warmSignIn.mockRejectedValueOnce(new Error('Failed to fetch'));
    await expect(signInRedirect({})).rejects.toThrow('Failed to fetch');
    expect(manager.signinRedirect).not.toHaveBeenCalled();
  });

  it('намір увійти вантажить модуль і опис сервісу входу наперед, нікуди не переходячи; збій мовчить', async () => {
    prepareSignIn();
    await vi.waitFor(() => expect(manager.warmSignIn).toHaveBeenCalledTimes(1));
    expect(manager.signinRedirect).not.toHaveBeenCalled();

    manager.warmSignIn.mockRejectedValueOnce(new Error('Failed to fetch'));
    prepareSignIn();
    await vi.waitFor(() => expect(manager.warmSignIn).toHaveBeenCalledTimes(2));
  });

  it('модуль входу не завантажився: токена немає, запис сесії прибрано, наступна спроба вантажить знову', async () => {
    window.sessionStorage.setItem(OIDC_USER_KEY, '{}');
    manager.getAccessToken.mockRejectedValueOnce(new Error('chunk'));
    await expect(getAccessToken()).resolves.toBeNull();

    manager.removeUser.mockRejectedValueOnce(new Error('chunk'));
    await forgetUser();
    expect(window.sessionStorage.getItem(OIDC_USER_KEY)).toBeNull();
  });

  it('loadAuth після збою завантаження пробує знову, а вдале завантаження — одне на вкладку', async () => {
    const failing = vi.fn(() => Promise.reject(new Error('Failed to fetch dynamically imported module')));
    // попередні тести вже завантажили модуль: перевіряємо на власному завантажувачі через скидання
    vi.resetModules();
    const fresh = await import('./session');
    await expect(fresh.loadAuth(failing)).rejects.toThrow(/dynamically/);
    const module = { getAccessToken: () => Promise.resolve(null) } as unknown as Awaited<ReturnType<typeof loadAuth>>;
    const working = vi.fn(() => Promise.resolve(module));
    await expect(fresh.loadAuth(working)).resolves.toBe(module);
    await fresh.loadAuth(working);
    expect(working).toHaveBeenCalledTimes(1);
  });
});
