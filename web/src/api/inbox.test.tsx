import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, renderHook, waitFor } from '@testing-library/react';
import { http } from 'msw';
import type { ReactNode } from 'react';
import { describe, expect, it } from 'vitest';
import { apiPath, problem } from '@/mocks/kit';
import { server } from '@/mocks/server';
import {
  applyInboxChanged,
  inboxKeys,
  isSafeInboxLink,
  useInbox,
  useInboxUnreadCount,
  useMarkAllInboxRead,
  useMarkInboxRead,
  type InboxUnreadDto,
} from './inbox';

function setup() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return { client, wrapper };
}

describe('inbox hooks', () => {
  it('гортає сторінки курсором, поки сервер дає nextCursor', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(() => useInbox({ limit: 2 }), { wrapper });

    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.pages[0]?.items).toHaveLength(2);
    expect(result.current.hasNextPage).toBe(true);

    await act(() => result.current.fetchNextPage());
    await waitFor(() => expect(result.current.data?.pages).toHaveLength(2));
    expect(result.current.hasNextPage).toBe(false);
  });

  it('«прочитано» одразу змінює список і лічильник, а потім бере лічильник із відповіді', async () => {
    const { client, wrapper } = setup();
    const { result } = renderHook(
      () => ({ list: useInbox(), unread: useInboxUnreadCount(), mark: useMarkInboxRead() }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.list.isSuccess && result.current.unread.isSuccess).toBe(true));
    expect(result.current.unread.data).toEqual({ unread: 2 });
    const target = result.current.list.data!.pages[0]!.items.find((item) => !item.read)!;

    act(() => result.current.mark.mutate(target.id));

    await waitFor(() => expect(result.current.mark.isSuccess).toBe(true));
    expect(client.getQueryData<InboxUnreadDto>(inboxKeys.unread())).toEqual({ unread: 1 });
    const items = result.current.list.data!.pages.flatMap((page) => page.items);
    expect(items.find((item) => item.id === target.id)?.read).toBe(true);
  });

  it('помилка позначки повертає стан із сервера', async () => {
    server.use(http.post(apiPath('/notify/inbox/:id/read'), () => problem({ status: 503 })));
    const { wrapper } = setup();
    const { result } = renderHook(
      () => ({ list: useInbox(), unread: useInboxUnreadCount(), mark: useMarkInboxRead() }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.list.isSuccess && result.current.unread.isSuccess).toBe(true));
    const target = result.current.list.data!.pages[0]!.items.find((item) => !item.read)!;

    act(() => result.current.mark.mutate(target.id));

    await waitFor(() => expect(result.current.mark.isError).toBe(true));
    await waitFor(() => expect(result.current.unread.data).toEqual({ unread: 2 }));
    await waitFor(() =>
      expect(result.current.list.data!.pages.flatMap((page) => page.items).find((item) => item.id === target.id)?.read).toBe(false),
    );
  });

  it('«прочитати все» обнуляє лічильник і позначає завантажені сповіщення', async () => {
    const { wrapper } = setup();
    const { result } = renderHook(
      () => ({ list: useInbox(), unread: useInboxUnreadCount(), all: useMarkAllInboxRead() }),
      { wrapper },
    );
    await waitFor(() => expect(result.current.list.isSuccess).toBe(true));

    act(() => result.current.all.mutate());

    await waitFor(() => expect(result.current.all.isSuccess).toBe(true));
    expect(result.current.unread.data).toEqual({ unread: 0 });
    expect(result.current.list.data!.pages.flatMap((page) => page.items).every((item) => item.read)).toBe(true);
  });
});

describe('applyInboxChanged', () => {
  it('ставить лічильник з події й позначає список застарілим', () => {
    const client = new QueryClient();
    client.setQueryData(inboxKeys.unread(), { unread: 1 });
    client.setQueryData(inboxKeys.list(20), { pages: [], pageParams: [] });

    applyInboxChanged(client, { unread: 5 });

    expect(client.getQueryData(inboxKeys.unread())).toEqual({ unread: 5 });
    expect(client.getQueryState(inboxKeys.list(20))?.isInvalidated).toBe(true);
  });

  it('ігнорує зіпсовану подію', () => {
    const client = new QueryClient();
    client.setQueryData(inboxKeys.unread(), { unread: 1 });

    applyInboxChanged(client, { unread: -3 });
    applyInboxChanged(client, { unread: Number.NaN });
    applyInboxChanged(client, {} as InboxUnreadDto);

    expect(client.getQueryData(inboxKeys.unread())).toEqual({ unread: 1 });
  });
});

describe('isSafeInboxLink', () => {
  it('пускає лише шляхи всередині застосунку', () => {
    expect(isSafeInboxLink('/s/grades?from=inbox')).toBe(true);
    expect(isSafeInboxLink('/')).toBe(true);
    for (const link of ['//evil.example', '/\\evil.example', 'https://evil.example', 'javascript:alert(1)', '/a b', '', null]) {
      expect(isSafeInboxLink(link)).toBe(false);
    }
  });
});
