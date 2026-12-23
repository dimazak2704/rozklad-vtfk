import { act, render, screen } from '@testing-library/react';
import { useEffect, type ComponentType } from 'react';
import type { User } from 'oidc-client-ts';
import type { AuthContextProps } from 'react-oidc-context';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ToasterHost } from '@/components/ui/ToasterHost';
import type { AuthBridgeProps } from './AuthBridge';
import { AuthHost } from './AuthHost';
import type * as PostLoginModule from './postLogin';
import { openAfterLogin } from './postLogin';
import { needsAuthOnStart, OIDC_USER_KEY } from './session';
import { useCurrentUser } from './useCurrentUser';

vi.mock('./postLogin', async (importOriginal) => ({ ...(await importOriginal<typeof PostLoginModule>()), openAfterLogin: vi.fn() }));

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

  it('вкладка перейшла на інший обліковий запис: один раз каже, хто тепер увійшов', async () => {
    window.sessionStorage.setItem('rozklad.auth.accountSwitched', '1');
    function Bridge({ onChange }: AuthBridgeProps) {
      useEffect(() => onChange(SIGNED_IN), [onChange]);
      return null;
    }
    render(
      <AuthHost active load={() => Promise.resolve({ default: Bridge })} onSigninCallback={() => undefined}>
        <ToasterHost />
      </AuthHost>,
    );
    expect(await screen.findByText('Тепер ви увійшли як krencin')).toBeInTheDocument();
    expect(window.sessionStorage.getItem('rozklad.auth.accountSwitched')).toBeNull();
  });

  describe('вхід завершено у вкладці, де досі працювала інша людина', () => {
    afterEach(() => vi.mocked(openAfterLogin).mockClear());

    async function finishSignin(sub: string) {
      const onSigninCallback = vi.fn();
      let finish: AuthBridgeProps['onSigninCallback'] = () => undefined;
      function Bridge({ onChange, onSigninCallback: done }: AuthBridgeProps) {
        useEffect(() => {
          finish = done;
          onChange(SIGNED_IN);
        }, [onChange, done]);
        return null;
      }
      render(
        <AuthHost active load={() => Promise.resolve({ default: Bridge })} onSigninCallback={onSigninCallback}>
          <Viewer />
        </AuthHost>,
      );
      // у вкладці працювала u-1
      expect(await screen.findByText('authenticated krencin')).toBeInTheDocument();
      window.sessionStorage.setItem('rozklad.working-date', '{}');
      const user = { access_token: 'x.e30.y', profile: { sub }, state: { returnTo: '/changes' } } as unknown as User;
      act(() => finish(user));
      return { onSigninCallback, user };
    }

    it('інша людина: записи попередньої прибрано, сторінку відкрито наново з повідомленням', async () => {
      const { onSigninCallback } = await finishSignin('u-2');
      expect(window.sessionStorage.getItem('rozklad.working-date')).toBeNull();
      expect(window.sessionStorage.getItem('rozklad.auth.accountSwitched')).toBe('1');
      expect(openAfterLogin).toHaveBeenCalledExactlyOnceWith('/changes');
      expect(onSigninCallback).not.toHaveBeenCalled();
    });

    it('та сама людина після завершеної сесії: її записи лишаються', async () => {
      const { onSigninCallback, user } = await finishSignin('u-1');
      expect(window.sessionStorage.getItem('rozklad.working-date')).toBe('{}');
      expect(openAfterLogin).not.toHaveBeenCalled();
      expect(onSigninCallback).toHaveBeenCalledExactlyOnceWith(user);
    });
  });

  it('модуль входу потрібен на старті, коли є сесія або це повернення зі сторінки входу', () => {
    expect(needsAuthOnStart({ pathname: '/' })).toBe(false);
    expect(needsAuthOnStart({ pathname: '/login/callback' })).toBe(true);
    window.sessionStorage.setItem(OIDC_USER_KEY, '{}');
    expect(needsAuthOnStart({ pathname: '/' })).toBe(true);
  });
});
