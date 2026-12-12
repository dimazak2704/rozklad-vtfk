/** Хуки центру сповіщень (P-04) для дзвіночка, панелі, нижньої панелі й сторінки «Вхідні». */
import { useCallback, useState } from 'react';
import { isSafeInboxLink, useInboxUnreadCount, useMarkInboxRead, type InboxItemDto } from '@/api/inbox';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { EMPTY_FRESH, inboxPathFor, nextFreshState } from './inbox-model';

/**
 * Непрочитані сповіщення людини, що увійшла (лічильник з `/api/notify/inbox/unread-count`): сервер — істина,
 * подія SSE `inbox.changed` ставить нове число одразу (api/live.ts), а без потоку його перечитує опитування раз на
 * хвилину й повернення на вкладку (DEC-04). Гостю й ролі без «Вхідних» — нуль без запиту.
 */
export function useUnreadInbox(): { unread: number; inboxPath: string | null } {
  const { status, roles } = useCurrentUser();
  const inboxPath = status === 'authenticated' ? inboxPathFor(roles ?? []) : null;
  const count = useInboxUnreadCount({ enabled: inboxPath !== null });
  const unread = inboxPath !== null ? Math.max(0, count.data?.unread ?? 0) : 0;
  return { unread, inboxPath };
}

/**
 * Які сповіщення прийшли після першого показу списку (для «в'їзду» нового рядка). Перший знімок нічого не
 * підсвічує: людина відкрила панель — усе вже там.
 */
export function useFreshInboxIds(items: readonly InboxItemDto[] | undefined): ReadonlySet<string> {
  const [state, setState] = useState(EMPTY_FRESH);
  const next = nextFreshState(
    state,
    items?.map((item) => item.id),
  );
  // коригування стану під час рендера (дозволений шаблон React): без зайвого кадру без підсвічування
  if (next !== state) setState(next);
  return next.fresh;
}

/**
 * Натиснули сповіщення: непрочитане позначаємо одразу (оптимістично), перехід робить саме посилання. `afterNavigate`
 * (закрити панель) — лише коли є куди йти: сповіщення без посилання просто стає прочитаним на місці.
 */
export function useOpenInboxItem(afterNavigate?: () => void): (item: InboxItemDto) => void {
  const { mutate } = useMarkInboxRead();
  return useCallback(
    (item: InboxItemDto) => {
      if (!item.read) mutate(item.id);
      if (isSafeInboxLink(item.link)) afterNavigate?.();
    },
    [mutate, afterNavigate],
  );
}
