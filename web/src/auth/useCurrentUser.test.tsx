import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { AuthContextProps } from 'react-oidc-context';
import { describe, expect, it, vi } from 'vitest';
import { AuthStateContext } from './auth-state';
import { roleFlags, useCurrentUser } from './useCurrentUser';

/** Порядок дій виходу: прибирання кешу PWA має закінчитися до переходу на сервіс входу. */
const steps = vi.hoisted((): string[] => []);

const signInRedirect = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('./session', () => ({ signInRedirect, prepareSignOut: () => Promise.resolve() }));

vi.mock('@/api/public-api-cache', () => ({
  dropAuthorizedCopies: () => {
    steps.push('кеш без відповідей з токеном');
    return Promise.resolve();
  },
}));

describe('useCurrentUser', () => {
  it('вихід спершу прибирає з кешу PWA відповіді на запити з токеном, а тоді веде на сервіс входу', async () => {
    const signoutRedirect = vi.fn(() => {
      steps.push('сервіс входу');
      return Promise.resolve();
    });
    const auth = { isLoading: false, isAuthenticated: false, user: null, signoutRedirect } as unknown as AuthContextProps;
    const { result } = renderHook(() => useCurrentUser(), {
      wrapper: ({ children }: { children: ReactNode }) => <AuthStateContext.Provider value={{ auth, loading: false, error: null }}>{children}</AuthStateContext.Provider>,
    });

    await result.current.signOut();

    expect(steps).toEqual(['кеш без відповідей з токеном', 'сервіс входу']);
  });

  it('гість без модуля входу: «Увійти» веде на сервіс входу через довантажений модуль, зі сторінкою повернення', async () => {
    const { result } = renderHook(() => useCurrentUser());
    expect(result.current.status).toBe('anonymous');

    await result.current.signIn('/g/4КІ1');

    expect(signInRedirect).toHaveBeenCalledWith({ returnTo: '/g/4КІ1' });
  });
});

function tokenWith(roles: string[]): string {
  const encode = (value: object) => btoa(JSON.stringify(value)).replace(/=+$/, '');
  return `${encode({ alg: 'RS256' })}.${encode({ sub: 'u1', roles })}.signature`;
}

function signedIn(roles: string[]) {
  const auth = {
    isLoading: false,
    isAuthenticated: true,
    user: { access_token: tokenWith(roles), profile: { sub: 'u1', preferred_username: 'yarosh' } },
  } as unknown as AuthContextProps;
  return renderHook(() => useCurrentUser(), {
    wrapper: ({ children }: { children: ReactNode }) => <AuthStateContext.Provider value={{ auth, loading: false, error: null }}>{children}</AuthStateContext.Provider>,
  }).result.current;
}

describe('ролі: панель, система, кабінет', () => {
  it('диспетчер — працівник навчальної частини, але систему не змінює', () => {
    expect(signedIn(['DISPATCHER'])).toMatchObject({
      status: 'authenticated',
      isAdmin: false,
      isDispatcher: true,
      isOffice: true,
      canManageSystem: false,
      isTeacher: false,
    });
  });

  it('адміністратор — і панель, і система; isAdmin лишається суворим', () => {
    expect(signedIn(['ADMIN'])).toMatchObject({ isAdmin: true, isDispatcher: false, isOffice: true, canManageSystem: true });
  });

  it('диспетчер, що ще й викладає: кабінет і панель, системи — ні', () => {
    const user = signedIn(['TEACHER', 'DISPATCHER']);
    expect(user).toMatchObject({ isTeacher: true, isOffice: true, canManageSystem: false });
    expect(user.hasRole('ADMIN')).toBe(false);
    expect(user.hasRole('ADMIN', 'DISPATCHER')).toBe(true);
  });

  it('викладач і невідомі ролі — ні панелі, ні системи', () => {
    expect(roleFlags(['TEACHER'])).toEqual({ isAdmin: false, isDispatcher: false, isOffice: false, canManageSystem: false, isTeacher: true });
    expect(roleFlags([])).toMatchObject({ isOffice: false, canManageSystem: false });
  });
});
