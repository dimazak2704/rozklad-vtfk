import { useMemo } from 'react';
import { dropAuthorizedCopies } from '@/api/public-api-cache';
import type { Role } from '@/api/types';
import { useAuthState, type AuthState } from './auth-state';
import { DEV_ROLES } from './devUser';
import { forgetLeaving, noteLeaving } from './otherTabs';
import { rolesFromAccessToken } from './roles';
import { sendPendingActions } from './pendingActions';
import type { SigninState } from './postLogin';
import { prepareSignOut, signInRedirect } from './session';
import { dropTabRecords } from './tabRecords';

export interface CurrentUser {
  /** `sub` з токена: id облікового запису в сервісі входу. */
  id: string;
  username: string;
  /** Імʼя для показу: «Микола Кренцін» або логін. */
  name: string;
  email: string | null;
  roles: Role[];
}

export type AuthStatus = 'loading' | 'anonymous' | 'authenticated';

export interface CurrentUserState {
  status: AuthStatus;
  user: CurrentUser | null;
  roles: Role[];
  /** Лише ADMIN (суворо): керує системою. Для панелі диспетчера дивіться `isOffice`. */
  isAdmin: boolean;
  isDispatcher: boolean;
  /** Працівник навчальної частини (ADMIN або DISPATCHER): панель диспетчера, архів, листи диспетчерської. */
  isOffice: boolean;
  /**
   * Може змінювати систему: налаштування, Telegram, пошту, доступи (лише ADMIN). DISPATCHER бачить ці сторінки
   * лише для перегляду; сервер однаково відповідає 403 на зміну.
   */
  canManageSystem: boolean;
  isTeacher: boolean;
  /** Чи має користувач хоча б одну з ролей. */
  hasRole: (...roles: Role[]) => boolean;
  signIn: (returnTo?: string) => Promise<void>;
  /**
   * Сервіс входу не відповідає або останню дію не збережено (`UnsentActionsError`) — помилка, і людина лишається
   * у вході. Кнопкам — `useSignOut`: він про це скаже.
   */
  signOut: () => Promise<void>;
  error: Error | null;
  /** Dev-режим без сервісу входу (VITE_DEV_AUTH_ROLES). У production-збірці завжди false. */
  isDevBypass: boolean;
}

/** Імʼя для показу з профілю входу; без імені — логін. */
export function displayName(profile: Record<string, unknown>): string {
  const name = typeof profile.name === 'string' ? profile.name.trim() : '';
  if (name) return name;
  const username = typeof profile.preferred_username === 'string' ? profile.preferred_username : '';
  const parts = [profile.given_name, profile.family_name].filter((p): p is string => typeof p === 'string' && p !== '');
  return parts.length > 0 ? parts.join(' ') : username || 'Користувач';
}

type RoleFlags = Pick<CurrentUserState, 'isAdmin' | 'isDispatcher' | 'isOffice' | 'canManageSystem' | 'isTeacher'>;

/** Прапорці ролей з одного списку — однаково для dev-користувача й токена. */
export function roleFlags(roles: readonly Role[]): RoleFlags {
  const isAdmin = roles.includes('ADMIN');
  const isDispatcher = roles.includes('DISPATCHER');
  return { isAdmin, isDispatcher, isOffice: isAdmin || isDispatcher, canManageSystem: isAdmin, isTeacher: roles.includes('TEACHER') };
}

async function leaveSession(auth: AuthState['auth']): Promise<void> {
  await prepareSignOut();
  // «Підтверджено» і «видалено» вже сказано, а запит ще чекає вікна «Скасувати»: надсилаємо його, доки є токен
  await sendPendingActions({ leaving: true });
  // до переходу на сервіс входу: відповіді з токеном, які зберегли попередні збірки PWA, і записи вкладки
  // не лишаються на пристрої
  await dropAuthorizedCopies();
  dropTabRecords();
  // повернемося з сервісу входу — скажемо іншим вкладкам (otherTabs.ts)
  noteLeaving(auth?.user?.profile.sub);
  try {
    await auth?.signoutRedirect();
  } finally {
    // вдалий вихід сюди не доходить: сторінку вже замінено. Дійшли — переходу не було, і казати нема про що
    forgetLeaving();
  }
}

/**
 * Поточний користувач і ролі з поля `roles` access-токена. Поза AuthHost (окремі компоненти в тестах) і без
 * сесії у вкладці — гість: публічні сторінки питають, чи увійшла людина, і мають працювати й без сервісу входу.
 */
export function useCurrentUser(): CurrentUserState {
  const state = useAuthState();

  return useMemo<CurrentUserState>(() => {
    const auth = state?.auth ?? null;
    const signIn = async (returnTo?: string) => {
      const signin: SigninState = { returnTo };
      // гість без модуля входу: модуль довантажується саме зараз, на «Увійти»
      if (auth) await auth.signinRedirect({ state: signin });
      else await signInRedirect(signin);
    };
    const signOut = () => leaveSession(auth);

    if (DEV_ROLES.length > 0) {
      const devRoles = [...DEV_ROLES];
      const user: CurrentUser = { id: 'dev-user', username: 'dev', name: 'Розробник (dev)', email: null, roles: devRoles };
      return {
        status: 'authenticated',
        user,
        roles: devRoles,
        ...roleFlags(DEV_ROLES),
        hasRole: (...roles) => roles.some((r) => DEV_ROLES.includes(r)),
        signIn: () => Promise.resolve(),
        signOut: () => {
          window.location.assign('/');
          return Promise.resolve();
        },
        error: null,
        isDevBypass: true,
      };
    }

    const oidcUser = auth?.user;
    const authenticated = Boolean(auth?.isAuthenticated) && oidcUser != null;
    const status: AuthStatus = state?.loading || auth?.isLoading ? 'loading' : authenticated ? 'authenticated' : 'anonymous';
    const roles = authenticated ? rolesFromAccessToken(oidcUser.access_token) : [];
    const profile = (oidcUser?.profile ?? {}) as Record<string, unknown>;
    const username = typeof profile.preferred_username === 'string' ? profile.preferred_username : '';
    const user: CurrentUser | null = authenticated
      ? {
          id: oidcUser.profile.sub,
          username,
          name: displayName(profile),
          email: typeof profile.email === 'string' ? profile.email : null,
          roles,
        }
      : null;

    return {
      status,
      user,
      roles,
      ...roleFlags(roles),
      hasRole: (...wanted) => wanted.some((r) => roles.includes(r)),
      signIn,
      signOut,
      error: auth?.error ?? state?.error ?? null,
      isDevBypass: false,
    };
  }, [state]);
}
