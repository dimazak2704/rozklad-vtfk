import { curatedGroupsOf, studentOf, useMe, type MeCuratedGroup, type MeStudent } from '@/api/me';
import type { MeProfile } from '@/app/routes/model';
import { useCurrentUser, type CurrentUserState } from './useCurrentUser';

export interface CurrentProfileState extends CurrentUserState {
  /** Профіль `/api/me` (null — гість, ще вантажиться або не вдалося). */
  me: MeProfile | null;
  /** Профіль ще вантажиться (для гостя — ні). */
  profilePending: boolean;
  /** Помилка завантаження профілю. */
  profileError: Error | null;
  /** Повторити запит профілю (кнопка «Спробувати ще раз»). */
  refetchProfile: () => void;
  profileFetching: boolean;
  /** Студент, з яким повʼязаний обліковий запис: група, підгрупи. null — не студент або ще не привʼязаний. */
  student: MeStudent | null;
  /** Групи, де людина куратор (DEC-05: похідна роль, не роль токена). */
  curatedGroups: MeCuratedGroup[];
  isCurator: boolean;
}

/**
 * Поточний користувач разом із профілем `/api/me` і його розширеннями. Окремо від `useCurrentUser`, бо той
 * працює й без QueryClient (сторінки входу, ворота розділів), а профіль — серверний стан. Профіль питаємо
 * лише після входу: гість `/api/me` не має (401).
 */
export function useCurrentProfile(): CurrentProfileState {
  const current = useCurrentUser();
  const signedIn = current.status === 'authenticated';
  const me = useMe({ enabled: signedIn });
  const profile = signedIn ? (me.data ?? null) : null;
  const curatedGroups = curatedGroupsOf(profile);
  return {
    ...current,
    me: profile,
    profilePending: signedIn && me.isPending,
    profileError: signedIn ? me.error : null,
    refetchProfile: () => void me.refetch(),
    profileFetching: me.isFetching,
    student: current.isStudent ? studentOf(profile) : null,
    curatedGroups,
    isCurator: curatedGroups.length > 0,
  };
}
