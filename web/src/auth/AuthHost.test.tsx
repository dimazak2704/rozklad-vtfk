import { act, render, screen } from '@testing-library/react';
import { useEffect, type ComponentType } from 'react';
import type { AuthContextProps } from 'react-oidc-context';
import { describe, expect, it, vi } from 'vitest';
import type { AuthBridgeProps } from './AuthBridge';
import { AuthHost } from './AuthHost';
import { needsAuthOnStart, OIDC_USER_KEY } from './session';
import { useCurrentUser } from './useCurrentUser';

const mounts = vi.hoisted(() => ({ count: 0 }));

function Viewer() {
  const { status, user, error } = useCurrentUser();
  useEffect(() => {
    mounts.count += 1;
  }, []);
  return <output data-testid="viewer">{`${status}${user ? ` ${user.username}` : ''}${error ? ' error' : ''}`}</output>;
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const SIGNED_IN = {
  isLoading: false,
  isAuthenticated: true,
  error: undefined,
  user: { access_token: 'x.e30.y', profile: { sub: 'u-1', preferred_username: 'krencin' } },
} as unknown as AuthContextProps;

describe('AuthHost', () => {
  it('без сесії модуль входу не вантажить: гість одразу', () => {
    const load = vi.fn<() => Promise<{ default: ComponentType<AuthBridgeProps> }>>();
    render(
      <AuthHost active={false} load={load} onSigninCallback={() => undefined}>
        <Viewer />
      </AuthHost>,
    );
    expect(screen.getByTestId('viewer')).toHaveTextContent('anonymous');
    expect(load).not.toHaveBeenCalled();
  });

  it('є сесія: «визначається», доки модуль входу не дав стан, і сторінки при цьому не перемонтовуються', async () => {
    mounts.count = 0;
    const module = deferred<{ default: ComponentType<AuthBridgeProps> }>();
    function Bridge({ onChange }: AuthBridgeProps) {
      useEffect(() => onChange(SIGNED_IN), [onChange]);
      return null;
    }
    render(
      <AuthHost active load={() => module.promise} onSigninCallback={() => undefined}>
        <Viewer />
      </AuthHost>,
    );
    expect(screen.getByTestId('viewer')).toHaveTextContent('loading');

    await act(async () => {
      module.resolve({ default: Bridge });
      await module.promise;
    });
    expect(screen.getByTestId('viewer')).toHaveTextContent('authenticated krencin');
    expect(mounts.count).toBe(1);
  });

  it('модуль входу не завантажився — гість із помилкою входу, а не вічне «визначається»', async () => {
    const module = deferred<{ default: ComponentType<AuthBridgeProps> }>();
    render(
      <AuthHost active load={() => module.promise} onSigninCallback={() => undefined}>
        <Viewer />
      </AuthHost>,
    );
    await act(async () => {
      module.reject(new Error('Failed to fetch dynamically imported module'));
      await module.promise.catch(() => undefined);
    });
    expect(screen.getByTestId('viewer')).toHaveTextContent('anonymous error');
  });

  it('модуль входу потрібен на старті, коли є сесія або це повернення зі сторінки входу', () => {
    expect(needsAuthOnStart({ pathname: '/' })).toBe(false);
    expect(needsAuthOnStart({ pathname: '/login/callback' })).toBe(true);
    window.sessionStorage.setItem(OIDC_USER_KEY, '{}');
    expect(needsAuthOnStart({ pathname: '/' })).toBe(true);
  });
});
