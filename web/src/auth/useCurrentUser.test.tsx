import { renderHook } from '@testing-library/react';
import type { ReactNode } from 'react';
import type { AuthContextProps } from 'react-oidc-context';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setOfflineDbForTests } from '@/lib/offline/db';
import { freshOfflineDb } from '@/lib/offline/test-support';
import { AuthStateContext } from './auth-state';
import { useCurrentUser } from './useCurrentUser';

/** Порядок дій виходу: прибирання кешу PWA має закінчитися до переходу на сервіс входу. */
const steps = vi.hoisted((): string[] => []);

const signInRedirect = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock('./session', () => ({ signInRedirect }));

vi.mock('@/api/public-api-cache', () => ({
  dropAuthorizedCopies: () => {
    steps.push('кеш без відповідей з токеном');
    return Promise.resolve();
  },
}));

afterEach(() => {
  setOfflineDbForTests(null);
  steps.length = 0;
});

describe('useCurrentUser', () => {
  it('явний вихід стирає офлайн-дані відмітки: знімки з іменами, чергу й власника (DEC-19)', async () => {
    const { db } = freshOfflineDb();
    await db.put('snapshots', { key: 'teacher-a:gb-1', owner: 'teacher-a', names: ['Зразкова Ніна'] });
    await db.put('ops', { key: 'op-1', owner: 'teacher-a', studentId: 'st-1', markCode: 'н' });
    await db.put('meta', { key: 'owner', owner: 'teacher-a' });
    const signoutRedirect = vi.fn(async () => {
      // до переходу на сервіс входу на пристрої вже нічого не лишилось
      expect(await db.getAll('snapshots')).toEqual([]);
      expect(await db.getAll('ops')).toEqual([]);
      expect(await db.getAll('meta')).toEqual([]);
    });
    const auth = { isLoading: false, isAuthenticated: false, user: null, signoutRedirect } as unknown as AuthContextProps;
    const { result } = renderHook(() => useCurrentUser(), {
      wrapper: ({ children }: { children: ReactNode }) => <AuthStateContext.Provider value={{ auth, loading: false, error: null }}>{children}</AuthStateContext.Provider>,
    });

    await result.current.signOut();

    expect(signoutRedirect).toHaveBeenCalledOnce();
  });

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
