/**
 * Ролі фіктивного користувача для мок-API. Сервер перевіряє права сам, тож і мок має відмовити диспетчерові в
 * змінах системи (налаштування, Telegram, доступи) — інакше e2e перевіряв би поблажливий мок, а не інтерфейс.
 */
import { problem } from './kit';

/** Той самий ключ, що MOCK_ROLES_STORAGE_KEY у src/auth/roles.ts (auth не імпортуємо: він тягне OIDC). */
const MOCK_ROLES_KEY = 'rozklad.mockRoles';

/**
 * Ролі з sessionStorage (e2e, ручна перевірка) або null, коли їх не задано: тоді діють VITE_DEV_AUTH_ROLES,
 * а модульні тести викликають мок напряму.
 */
export function mockSessionRoles(): string[] | null {
  let raw: string | null;
  try {
    raw = typeof sessionStorage === 'undefined' ? null : sessionStorage.getItem(MOCK_ROLES_KEY);
  } catch {
    // сховище вимкнене налаштуваннями браузера
    raw = null;
  }
  if (raw === null) return null;
  return raw
    .split(',')
    .map((role) => role.trim().toUpperCase())
    .filter(Boolean);
}

/** Чи може фіктивний користувач змінювати систему: ролі не задано — так, задано — лише з ADMIN. */
export function mockUserCanManageSystem(): boolean {
  return mockSessionRoles()?.includes('ADMIN') ?? true;
}

/** 403, як від core чи notification, коли зміну системи просить не адміністратор; інакше null. */
export function adminOnly(detail = 'Змінювати це може лише адміністратор.'): Response | null {
  return mockUserCanManageSystem() ? null : problem({ status: 403, detail });
}
