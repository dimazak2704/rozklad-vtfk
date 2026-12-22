import type { User } from 'oidc-client-ts';
import { useCallback, useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import type { AuthContextProps } from 'react-oidc-context';
import { queryClient } from '@/api/queryClient';
import { notify } from '@/components/ui/toast';
import { hasAccountSwitch, isOtherTabOwner, noteTabOwner, openSwitchedAccount, takeAccountSwitch } from './accountSwitch';
import type { AuthBridgeProps } from './AuthBridge';
import { AuthStateContext, type AuthState } from './auth-state';
import { announceSignOut, followSignOut } from './otherTabs';
import { returnToFromState } from './postLogin';
import { needsAuthOnStart } from './session';
import { displayName } from './useCurrentUser';

interface AuthHostProps {
  children: ReactNode;
  onSigninCallback: (user: User | undefined) => void;
  /** Вантажити модуль входу (за замовчуванням — `needsAuthOnStart()`). */
  active?: boolean;
  /** Як завантажити модуль входу (тести). */
  load?: () => Promise<{ default: ComponentType<AuthBridgeProps> }>;
}

/**
 * Вхід у застосунку. Гість отримує стан «гість» одразу, без бібліотеки входу. Є сесія — модуль входу
 * (AuthBridge з AuthProvider) довантажується поруч зі сторінками, а доти стан «визначається». Модуль не
 * завантажився — людина лишається гостем із помилкою входу, а публічні сторінки працюють далі.
 */
export function AuthHost({ children, onSigninCallback, active: activeProp, load = () => import('./AuthBridge') }: AuthHostProps) {
  // обидва — лише на старті: модуль входу вантажимо один раз
  const [active] = useState(() => activeProp ?? needsAuthOnStart());
  const [loadBridge] = useState(() => load);
  // читаємо на старті: сторінка, з якої йдуть, теж устигає побачити нову людину й забрала б позначку собі
  const [switched] = useState(() => hasAccountSwitch());
  const [Bridge, setBridge] = useState<ComponentType<AuthBridgeProps> | null>(null);
  const [auth, setAuth] = useState<AuthContextProps | null>(null);
  const [error, setError] = useState<Error | null>(null);

  useEffect(() => {
    if (!active) return;
    let current = true;
    loadBridge()
      .then((module) => {
        if (current) setBridge(() => module.default);
      })
      .catch((cause: unknown) => {
        if (current) setError(cause instanceof Error ? cause : new Error('Не вдалося завантажити модуль входу'));
      });
    return () => {
      current = false;
    };
  }, [active, loadBridge]);

  // вихід діє на всі вкладки: сказати про свій і почути чужий
  useEffect(() => {
    announceSignOut();
    return followSignOut();
  }, []);

  // людина вийшла або сесія скінчилася: її сторінки вже розмонтовано, тож прибираємо їхні дані з кешу запитів
  const account = auth?.user?.profile.sub ?? null;
  useEffect(() => {
    if (!account) return;
    noteTabOwner(account);
    return () => queryClient.removeQueries({ type: 'inactive' });
  }, [account]);

  // сторінку відкрито наново, бо в браузері ввійшли іншим обліковим записом: кажемо, чий він
  const name = account && auth?.user ? displayName(auth.user.profile) : null;
  useEffect(() => {
    if (name && switched && takeAccountSwitch()) notify.info(`Тепер ви увійшли як ${name}`, { duration: 8000 });
  }, [name, switched]);

  // вхід завершила не та людина, чиї записи ще лежать у вкладці: прибираємо їх і відкриваємо сторінку наново
  const finishSignin = useCallback(
    (user: User | undefined) => {
      if (user && isOtherTabOwner(user.profile.sub)) openSwitchedAccount(user, returnToFromState(user.state));
      else onSigninCallback(user);
    },
    [onSigninCallback],
  );

  const value = useMemo<AuthState>(() => ({ auth, loading: active && !auth && !error, error }), [active, auth, error]);
  return (
    <AuthStateContext.Provider value={value}>
      {Bridge ? <Bridge onChange={setAuth} onSigninCallback={finishSignin} /> : null}
      {children}
    </AuthStateContext.Provider>
  );
}
