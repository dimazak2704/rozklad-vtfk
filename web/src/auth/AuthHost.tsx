import type { User } from 'oidc-client-ts';
import { useEffect, useMemo, useState, type ComponentType, type ReactNode } from 'react';
import type { AuthContextProps } from 'react-oidc-context';
import type { AuthBridgeProps } from './AuthBridge';
import { AuthStateContext, type AuthState } from './auth-state';
import { needsAuthOnStart } from './session';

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

  const value = useMemo<AuthState>(() => ({ auth, loading: active && !auth && !error, error }), [active, auth, error]);
  return (
    <AuthStateContext.Provider value={value}>
      {Bridge ? <Bridge onChange={setAuth} onSigninCallback={onSigninCallback} /> : null}
      {children}
    </AuthStateContext.Provider>
  );
}
