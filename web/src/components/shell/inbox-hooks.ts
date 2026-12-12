/**
 * Лічильник дзвіночка для оболонки (шапка, нижня панель): він вантажиться з першою сторінкою кожного кабінету, тож
 * не тягне модуль `api/inbox` (а з ним потік SSE і нескінченні списки) у стартовий код. Ключ, адреса й інтервал ті
 * самі, що в `useInboxUnreadCount` (api/inbox.ts): кеш спільний, тож «прочитано» й подія `inbox.changed` оновлюють і
 * дзвіночок. Збіг ключа й інтервалу перевіряє inbox-hooks.test.ts.
 */
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { InboxUnreadDto } from '@/api/inbox';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { inboxPathFor } from './inbox-model';

/** = `inboxKeys.unread()`. */
export const UNREAD_COUNT_KEY = ['notify', 'inbox', 'unread'] as const;
/** = `INBOX_POLL_MS`: резервне опитування, коли подія SSE загубилась (DEC-04). */
export const UNREAD_POLL_MS = 60_000;

/**
 * Непрочитані сповіщення людини, що увійшла (лічильник з `/api/notify/inbox/unread-count`): сервер — істина,
 * подія SSE `inbox.changed` ставить нове число одразу (api/live.ts), а без потоку його перечитує опитування раз на
 * хвилину й повернення на вкладку (DEC-04). Гостю й ролі без «Вхідних» — нуль без запиту.
 */
export function useUnreadInbox(): { unread: number; inboxPath: string | null } {
  const { status, roles } = useCurrentUser();
  const inboxPath = status === 'authenticated' ? inboxPathFor(roles ?? []) : null;
  const count = useQuery({
    queryKey: UNREAD_COUNT_KEY,
    enabled: inboxPath !== null,
    queryFn: ({ signal }) => api.get<InboxUnreadDto>('/notify/inbox/unread-count', undefined, { signal }),
    refetchInterval: UNREAD_POLL_MS,
    refetchOnWindowFocus: true,
  });
  const unread = inboxPath !== null ? Math.max(0, count.data?.unread ?? 0) : 0;
  return { unread, inboxPath };
}
