/**
 * Центр сповіщень (CONTRACTS §6, сервіс notification): мої вхідні сповіщення в застосунку, лічильник
 * непрочитаних і позначки «прочитано». Доступно викладачу, адміністратору й студенту — лише власні сповіщення.
 *
 * Живе оновлення (DEC-04): core пересилає подію SSE `inbox.changed {unread}` тільки в потоки цього облікового
 * запису. Подія — лише підказка, тож лічильник ще й перечитується щохвилини та при поверненні на вкладку.
 * Сторінки центру сповіщень зʼявляться пізніше (2-4b); тут лише типи, ключі й хуки.
 */
import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData, type QueryClient } from '@tanstack/react-query';
import { notify } from '@/components/ui';
import { api } from './client';
import { qk } from './queryKeys';
import { useServerEvent } from './live';
import type { IsoInstant, Uuid } from './types';

/** Одне сповіщення. `link` — шлях усередині застосунку (`/s/grades`), ніколи не зовнішня адреса. */
export interface InboxItemDto {
  id: Uuid;
  /** Назва `NotificationKind` (`STUDENT_GRADES_DIGEST`, `DOCUMENT_READY`, …). */
  kind: string;
  title: string;
  body: string | null;
  link: string | null;
  createdAt: IsoInstant;
  read: boolean;
}

/** Сторінка «новіші спершу»; `nextCursor` — непрозорий, `null` на останній сторінці. */
export interface InboxPageDto {
  items: InboxItemDto[];
  nextCursor: string | null;
}

/** Відповідь лічильника, позначки «прочитано» і «прочитати все»: непрочитаних після зміни. */
export interface InboxUnreadDto {
  unread: number;
}

export const INBOX_PAGE_SIZE = 20;
/** Резервне опитування лічильника, коли подія SSE загубилась (DEC-04). */
export const INBOX_POLL_MS = 60_000;

export const inboxKeys = {
  all: qk.notify.inbox,
  lists: () => ['notify', 'inbox', 'list'] as const,
  list: (limit: number) => ['notify', 'inbox', 'list', { limit }] as const,
  unread: () => ['notify', 'inbox', 'unread'] as const,
};

/** Посилання зі сповіщення можна відкривати лише всередині застосунку. */
export function isSafeInboxLink(link: string | null | undefined): link is string {
  return typeof link === 'string' && /^\/(?![/\\])[^\s\\]*$/.test(link);
}

export function useInbox(options: { limit?: number; enabled?: boolean } = {}) {
  const limit = options.limit ?? INBOX_PAGE_SIZE;
  return useInfiniteQuery({
    queryKey: inboxKeys.list(limit),
    enabled: options.enabled ?? true,
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      api.get<InboxPageDto>('/notify/inbox', { limit, ...(pageParam ? { cursor: pageParam } : {}) }, { signal }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
}

export function useInboxUnreadCount(options: { enabled?: boolean } = {}) {
  return useQuery({
    queryKey: inboxKeys.unread(),
    enabled: options.enabled ?? true,
    queryFn: ({ signal }) => api.get<InboxUnreadDto>('/notify/inbox/unread-count', undefined, { signal }),
    refetchInterval: INBOX_POLL_MS,
    refetchOnWindowFocus: true,
  });
}

/** Змінює сповіщення в усіх завантажених сторінках списку (оптимістичні позначки). */
function updateLoadedItems(queryClient: QueryClient, change: (item: InboxItemDto) => InboxItemDto): void {
  queryClient.setQueriesData<InfiniteData<InboxPageDto>>({ queryKey: inboxKeys.lists() }, (data) =>
    data ? { ...data, pages: data.pages.map((page) => ({ ...page, items: page.items.map(change) })) } : data,
  );
}

function wasUnread(queryClient: QueryClient, id: Uuid): boolean {
  return queryClient
    .getQueriesData<InfiniteData<InboxPageDto>>({ queryKey: inboxKeys.lists() })
    .some(([, data]) => data?.pages.some((page) => page.items.some((item) => item.id === id && !item.read)) ?? false);
}

/** Позначити сповіщення прочитаним: одразу в інтерфейсі, потім лічильник з відповіді сервера. */
export function useMarkInboxRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: Uuid) => api.post<InboxUnreadDto>(`/notify/inbox/${encodeURIComponent(id)}/read`),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: inboxKeys.all });
      const unreadBefore = wasUnread(queryClient, id);
      updateLoadedItems(queryClient, (item) => (item.id === id ? { ...item, read: true } : item));
      if (unreadBefore) {
        queryClient.setQueryData<InboxUnreadDto>(inboxKeys.unread(), (count) =>
          count ? { unread: Math.max(0, count.unread - 1) } : count,
        );
      }
    },
    onSuccess: (count) => queryClient.setQueryData(inboxKeys.unread(), count),
    onError: (error) => {
      notify.error(error, 'Не вдалося позначити сповіщення прочитаним');
      void queryClient.invalidateQueries({ queryKey: inboxKeys.all });
    },
  });
}

/** Прочитати все, що вже надійшло (нове сповіщення під час запиту лишиться непрочитаним). */
export function useMarkAllInboxRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<InboxUnreadDto>('/notify/inbox/read-all'),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: inboxKeys.all });
      updateLoadedItems(queryClient, (item) => (item.read ? item : { ...item, read: true }));
      queryClient.setQueryData<InboxUnreadDto>(inboxKeys.unread(), (count) => (count ? { unread: 0 } : count));
    },
    onSuccess: (count) => {
      queryClient.setQueryData(inboxKeys.unread(), count);
      // якщо щось надійшло під час запиту, список має це показати
      if (count.unread > 0) void queryClient.invalidateQueries({ queryKey: inboxKeys.lists() });
    },
    onError: (error) => {
      notify.error(error, 'Не вдалося позначити сповіщення прочитаними');
      void queryClient.invalidateQueries({ queryKey: inboxKeys.all });
    },
  });
}

/** Застосовує подію `inbox.changed`: новий лічильник одразу, список — перечитати. */
export function applyInboxChanged(queryClient: QueryClient, data: InboxUnreadDto): void {
  if (typeof data?.unread !== 'number' || !Number.isFinite(data.unread) || data.unread < 0) return;
  queryClient.setQueryData<InboxUnreadDto>(inboxKeys.unread(), { unread: data.unread });
  void queryClient.invalidateQueries({ queryKey: inboxKeys.lists() });
}

/**
 * Слухає `inbox.changed` з потоку SSE макета (`useLiveConnection`). Викликайте там, де показано лічильник
 * чи список сповіщень.
 */
export function useInboxLiveUpdates(): void {
  const queryClient = useQueryClient();
  useServerEvent('inbox.changed', (data) => applyInboxChanged(queryClient, data));
}
