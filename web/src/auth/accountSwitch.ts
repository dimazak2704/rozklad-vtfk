import type { User } from 'oidc-client-ts';
import { dropAuthorizedCopies } from '@/api/public-api-cache';
import { sessionStorageOrNull } from '@/lib/storage';
import { openAfterLogin, postLoginPath } from './postLogin';
import { rolesFromAccessToken } from './roles';
import { dropTabRecords } from './tabRecords';

const KEY = 'rozklad.auth.accountSwitched';
/** Чия це вкладка: `sub` людини, чиї записи в ній лежать. Прибирається разом із ними (tabRecords.ts). */
const OWNER_KEY = 'rozklad.auth.account';

/** Запамʼятовує, чия вкладка. Наявного власника не змінює: спершу мають зникнути його записи. */
export function noteTabOwner(sub: string, storage: Storage | null = sessionStorageOrNull()): void {
  if (storage && !storage.getItem(OWNER_KEY)) storage.setItem(OWNER_KEY, sub);
}

/** Чи працювала в цій вкладці досі інша людина (її сесія скінчилася, а ввійшов уже хтось інший). */
export function isOtherTabOwner(sub: string, storage: Storage | null = sessionStorageOrNull()): boolean {
  const owner = storage?.getItem(OWNER_KEY);
  return Boolean(owner) && owner !== sub;
}

/**
 * Вкладка переходить на інший обліковий запис (сесія входу в браузері вже його). Сторінку відкриваємо наново: так
 * у памʼяті не лишається нічого від попередньої людини, а сторінка й дані відповідають ролям нової. Позначка
 * переживає перезавантаження, щоб сказати, хто тепер увійшов (AuthHost). `from` — сторінка, на якій була вкладка.
 */
export function openSwitchedAccount(user: User, from: string | undefined, open: (path: string) => void = openAfterLogin): void {
  dropTabRecords();
  void dropAuthorizedCopies();
  sessionStorageOrNull()?.setItem(KEY, '1');
  open(postLoginPath(rolesFromAccessToken(user.access_token), from));
}

/** Чи відкрито сторінку після переходу на інший обліковий запис (позначка лишається). */
export function hasAccountSwitch(storage: Storage | null = sessionStorageOrNull()): boolean {
  return Boolean(storage?.getItem(KEY));
}

/** `true` один раз після переходу на інший обліковий запис (позначка знімається). */
export function takeAccountSwitch(storage: Storage | null = sessionStorageOrNull()): boolean {
  if (!hasAccountSwitch(storage)) return false;
  storage?.removeItem(KEY);
  return true;
}
