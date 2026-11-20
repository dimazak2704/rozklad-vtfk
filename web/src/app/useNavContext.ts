import { useMemo } from 'react';
import { useCurrentUser } from '@/auth/useCurrentUser';
import type { NavContext } from './routes';

/**
 * Контекст навігації для шапки, вкладок, бічної панелі й палітри: ролі поточного користувача.
 * Профіль `/api/me` з розширеннями (`curatedGroups`, `student`) додає роль студента (0b-2c); до того пункти
 * з `nav.when` сховані.
 */
export function useNavContext(): NavContext {
  const { roles } = useCurrentUser();
  return useMemo(() => ({ roles }), [roles]);
}
