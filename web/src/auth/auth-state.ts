import type { AuthContextProps } from 'react-oidc-context';
import { createContext, useContext } from 'react';

/**
 * Стан входу для застосунку (AuthHost). Бібліотеку входу (react-oidc-context) вантажимо лише тоді, коли у
 * вкладці є сесія (src/auth/session.ts), тож її власного контексту на старті немає: компоненти читають цей.
 */
export interface AuthState {
  /** Стан react-oidc-context, коли модуль входу завантажено; `null` — гість без модуля входу. */
  auth: AuthContextProps | null;
  /** Модуль входу ще вантажиться (у вкладці є сесія): хто дивиться, поки невідомо. */
  loading: boolean;
  /** Модуль входу не завантажився. */
  error: Error | null;
}

export const AuthStateContext = createContext<AuthState | null>(null);

/** `null` — поза AuthHost (окремі компоненти в тестах): гість. */
export function useAuthState(): AuthState | null {
  return useContext(AuthStateContext);
}
