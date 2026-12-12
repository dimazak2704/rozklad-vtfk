import { Settings2 } from 'lucide-react';
import { useInbox, useInboxUnreadCount, useMarkAllInboxRead } from '@/api/inbox';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { useFreshInboxIds, useOpenInboxItem } from '@/components/shell/inbox-hooks';
import { InboxItemRow } from '@/components/shell/InboxItemRow';
import { groupInboxByDay, notificationSettingsPathFor, unreadSentence } from '@/components/shell/inbox-model';
import { Button, EmptyState, ErrorState, LoadingRegion, PageHeader, Skeleton, type MoreMenuItem } from '@/components/ui';
import { todayInKyiv } from '@/lib/date';

function InboxSkeleton() {
  return (
    <LoadingRegion label="Завантажуємо сповіщення…" className="flex flex-col gap-8">
      {[3, 2].map((rows, group) => (
        <div key={group} className="flex flex-col gap-1">
          <Skeleton className="mb-2 h-4 w-28" />
          {Array.from({ length: rows }, (_, index) => (
            <span key={index} className="flex gap-3 px-3 py-3">
              <Skeleton className="mt-1.5 size-2 rounded-full" />
              <span className="flex flex-1 flex-col gap-2">
                <Skeleton className="h-4 w-2/3" />
                <Skeleton className="h-3.5 w-full" />
              </span>
            </span>
          ))}
        </div>
      ))}
    </LoadingRegion>
  );
}

/**
 * «Вхідні» (P-04): усі сповіщення людини, новіші спершу, за днями («Сьогодні», «Вчора», «Середа, 18 листопада»).
 * Сповіщення з посиланням веде просто туди (оцінка, заміна, документ) і стає прочитаним; нове, що прийшло, поки
 * сторінка відкрита, в'їжджає згори з тихою хвилею. Одна дія — «Прочитати все», налаштування — у «⋯».
 */
export default function InboxPage() {
  const { roles } = useCurrentUser();
  const inbox = useInbox();
  const count = useInboxUnreadCount();
  const markAll = useMarkAllInboxRead();
  const open = useOpenInboxItem();

  const items = inbox.data?.pages.flatMap((page) => page.items);
  const fresh = useFreshInboxIds(items);
  const today = todayInKyiv();
  const unread = Math.max(0, count.data?.unread ?? 0);
  const settingsPath = notificationSettingsPathFor(roles ?? []);
  const more: MoreMenuItem[] = settingsPath
    ? [
        {
          label: 'Що надсилати',
          icon: <Settings2 aria-hidden="true" />,
          to: settingsPath,
        },
      ]
    : [];

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-6">
      <PageHeader
        title="Вхідні"
        meta={unreadSentence(unread) ?? undefined}
        primaryAction={
          unread > 0 ? (
            <Button variant="secondary" loading={markAll.isPending} loadingLabel="Позначаємо…" onClick={() => markAll.mutate()}>
              Прочитати все
            </Button>
          ) : undefined
        }
        more={more}
      />

      {inbox.isPending ? (
        <InboxSkeleton />
      ) : inbox.isError && !items ? (
        <ErrorState
          error={inbox.error}
          title="Не вдалося завантажити сповіщення."
          onRetry={() => void inbox.refetch()}
          retrying={inbox.isRefetching}
        />
      ) : !items || items.length === 0 ? (
        <EmptyState
          title="Сповіщень поки немає."
          description="Сюди приходять нові оцінки, заміни й готові документи. Що саме надсилати, можна вибрати в налаштуваннях."
        />
      ) : (
        <div className="flex flex-col gap-8">
          {groupInboxByDay(items, today).map((group) => (
            <section key={group.day} aria-labelledby={`inbox-day-${group.day}`} className="flex flex-col gap-1">
              <h2 id={`inbox-day-${group.day}`} className="px-3 text-caption font-[650] text-muted">
                {group.title}
              </h2>
              <ul className="flex flex-col gap-0.5">
                {group.items.map((item) => (
                  <InboxItemRow key={item.id} item={item} today={today} fresh={fresh.has(item.id)} onOpen={open} />
                ))}
              </ul>
            </section>
          ))}

          {inbox.isFetchNextPageError ? (
            <ErrorState
              size="sm"
              error={inbox.error}
              title="Не вдалося завантажити старіші сповіщення."
              onRetry={() => void inbox.fetchNextPage()}
              retrying={inbox.isFetchingNextPage}
            />
          ) : inbox.hasNextPage ? (
            <div className="px-3">
              <Button variant="ghost" loading={inbox.isFetchingNextPage} loadingLabel="Завантажуємо…" onClick={() => void inbox.fetchNextPage()}>
                Показати старіші
              </Button>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
