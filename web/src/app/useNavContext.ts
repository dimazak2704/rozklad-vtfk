import { useMemo } from 'react';
import { useMe } from '@/api/me';
import { useCurrentUser } from '@/auth/useCurrentUser';
import type { NavContext } from './routes';

/**
 * Контекст навігації для шапки, вкладок, бічної панелі й палітри: ролі поточного користувача і профіль `/api/me`
 * з розширеннями (`curatedGroups`, `student`). Пункти з `nav.when` («Моя група» куратора) видно, щойно профіль
 * завантажено; до того й без входу вони сховані. Профіль питаємо лише після входу (той самий кеш, що й `useMe`).
 */
export function useNavContext(): NavContext {
  const { roles } = useCurrentUser();
  const me = useMe({ enabled: roles.length > 0 });
  return useMemo(() => ({ roles, me: me.data ?? null }), [roles, me.data]);
}
