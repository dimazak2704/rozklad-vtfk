import { useMemo } from 'react';
import { dropAuthorizedCopies } from '@/api/public-api-cache';
import type { Role } from '@/api/types';
import { useAuthState } from './auth-state';
import { DEV_ROLES } from './devUser';
import { rolesFromAccessToken } from './roles';
import type { SigninState } from './postLogin';
import { signInRedirect } from './session';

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
  isAdmin: boolean;
  isTeacher: boolean;
  /**
   * Студент (роль STUDENT у токені). Персоналом одночасно бути не може (DEC-15): сервіс входу таку пару ролей
   * відхиляє. Хто саме студент (група, підгрупи) — у профілі `/api/me`, `useCurrentProfile()`.
   */
  isStudent: boolean;
  /** Чи має користувач хоча б одну з ролей. */
  hasRole: (...roles: Role[]) => boolean;
  signIn: (returnTo?: string) => Promise<void>;
  signOut: () => Promise<void>;
  error: Error | null;
  /** Dev-режим без сервісу входу (VITE_DEV_AUTH_ROLES). У production-збірці завжди false. */
  isDevBypass: boolean;
}

/** Скільки вихід чекає на IndexedDB: завислий запит (заблокована база) не має тримати людину на сторінці. */
const OFFLINE_WIPE_TIMEOUT_MS = 2000;

/**
 * Явний вихід стирає офлайн-дані відмітки (DEC-19): знімки з іменами студентів, чергу і власника. Модуль офлайн-черги
 * довантажується лише тут, щоб IndexedDB-код не потрапив у стартову частину застосунку.
 */
function wipeOfflineOnSignOut(): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wipe = import('@/lib/offline/session').then((offline) => offline.wipeOfflineData()).catch(() => undefined);
  const timeout = new Promise<void>((resolve) => {
    timer = setTimeout(resolve, OFFLINE_WIPE_TIMEOUT_MS);
  });
  return Promise.race([wipe, timeout]).finally(() => clearTimeout(timer));
}

function displayName(profile: Record<string, unknown>, fallback: string): string {
  const name = typeof profile.name === 'string' ? profile.name.trim() : '';
  if (name) return name;
  const parts = [profile.given_name, profile.family_name].filter((p): p is string => typeof p === 'string' && p !== '');
  return parts.length > 0 ? parts.join(' ') : fallback;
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
    const signOut = async () => {
      // до переходу на сервіс входу: відповіді з токеном, які зберегли попередні збірки PWA, не лишаються на пристрої
      await Promise.all([dropAuthorizedCopies(), wipeOfflineOnSignOut()]);
      await auth?.signoutRedirect();
    };

    if (DEV_ROLES.length > 0) {
      const devRoles = [...DEV_ROLES];
      const devStudent = DEV_ROLES.includes('STUDENT') && !DEV_ROLES.includes('TEACHER') && !DEV_ROLES.includes('ADMIN');
      const user: CurrentUser = {
        id: 'dev-user',
        username: devStudent ? 'student1' : 'dev',
        name: devStudent ? 'Студент (dev)' : 'Розробник (dev)',
        email: null,
        roles: devRoles,
      };
      return {
        status: 'authenticated',
        user,
        roles: devRoles,
        isAdmin: DEV_ROLES.includes('ADMIN'),
        isTeacher: DEV_ROLES.includes('TEACHER'),
        isStudent: DEV_ROLES.includes('STUDENT'),
        hasRole: (...roles) => roles.some((r) => DEV_ROLES.includes(r)),
        signIn: () => Promise.resolve(),
        signOut: async () => {
          await wipeOfflineOnSignOut();
          window.location.assign('/');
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
          name: displayName(profile, username || 'Користувач'),
          email: typeof profile.email === 'string' ? profile.email : null,
          roles,
        }
      : null;

    return {
      status,
      user,
      roles,
      isAdmin: roles.includes('ADMIN'),
      isTeacher: roles.includes('TEACHER'),
      isStudent: roles.includes('STUDENT'),
      hasRole: (...wanted) => wanted.some((r) => roles.includes(r)),
      signIn,
      signOut,
      error: auth?.error ?? state?.error ?? null,
      isDevBypass: false,
    };
  }, [state]);
}
