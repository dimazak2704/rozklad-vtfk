import type { User } from 'oidc-client-ts';
import { useEffect } from 'react';
import { AuthProvider, useAuth, type AuthContextProps } from 'react-oidc-context';
import { watchSessionEnd } from '@/lib/offline/session';
import { userManager } from './userManager';

export interface AuthBridgeProps {
  onChange: (auth: AuthContextProps) => void;
  onSigninCallback: (user: User | undefined) => void;
}

function Report({ onChange }: Pick<AuthBridgeProps, 'onChange'>) {
  const auth = useAuth();
  useEffect(() => onChange(auth), [auth, onChange]);
  return null;
}

/**
 * Модуль входу (окрема частина коду): AuthProvider з єдиним UserManager. Він не обгортає сторінки, а стоїть
 * поруч і передає свій стан у AuthHost: так сторінки не перемонтовуються, коли модуль довантажився.
 */
export default function AuthBridge({ onChange, onSigninCallback }: AuthBridgeProps) {
  // сесію забуто (вихід, відхилений токен) — імена студентів з офлайн-знімків прибираємо, хоч би де була людина (DEC-19)
  useEffect(() => watchSessionEnd(userManager), []);
  return (
    <AuthProvider userManager={userManager} onSigninCallback={onSigninCallback}>
      <Report onChange={onChange} />
    </AuthProvider>
  );
}
