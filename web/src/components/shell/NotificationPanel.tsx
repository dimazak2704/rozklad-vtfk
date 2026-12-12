import { Link } from 'react-router';
import { useInbox, useMarkAllInboxRead } from '@/api/inbox';
import { todayInKyiv } from '@/lib/date';
import { Button } from '../ui/Button';
import { EmptyState } from '../ui/EmptyState';
import { ErrorState } from '../ui/ErrorState';
import { LoadingRegion, Skeleton } from '../ui/Skeleton';
import { InboxItemRow } from './InboxItemRow';
import { useFreshInboxIds, useOpenInboxItem } from './inbox-list-hooks';

/** Скільки останніх сповіщень у панелі дзвіночка; решта — на сторінці «Вхідні». */
const PANEL_LIMIT = 8;

export interface NotificationPanelProps {
  /** Сторінка «Вхідні» цієї ролі. */
  inboxPath: string;
  /** Непрочитаних зараз (з лічильника дзвіночка). */
  unread: number;
  /** Закрити панель (перехід за посиланням чи на «Вхідні»). */
  onClose: () => void;
  /** Власний рядок «Сповіщення · Прочитати все»; у шторці телефона його замінює заголовок шторки. */
  header?: boolean;
}

/** «Прочитати все» — лише коли є непрочитані. */
export function MarkAllReadButton({ unread }: { unread: number }) {
  const markAll = useMarkAllInboxRead();
  if (unread <= 0) return null;
  return (
    <Button variant="ghost" size="sm" loading={markAll.isPending} loadingLabel="Позначаємо…" onClick={() => markAll.mutate()}>
      Прочитати все
    </Button>
  );
}

function PanelSkeleton() {
  return (
    <LoadingRegion label="Завантажуємо сповіщення…" className="flex flex-col gap-1 px-3 py-2">
      {[0, 1, 2].map((index) => (
        <span key={index} className="flex gap-3 py-2">
          <Skeleton className="mt-1.5 size-2 rounded-full" />
          <span className="flex flex-1 flex-col gap-2">
            <Skeleton className="h-3.5 w-3/4" />
            <Skeleton className="h-3 w-full" />
          </span>
        </span>
      ))}
    </LoadingRegion>
  );
}

/**
 * Вміст дзвіночка: останні сповіщення, «Прочитати все» (лише коли є непрочитані) і перехід на «Вхідні».
 * Один і той самий вміст живе в спливній панелі на ширших екранах і в шторці знизу на телефоні.
 */
export function NotificationPanel({ inboxPath, unread, onClose, header = true }: NotificationPanelProps) {
  const inbox = useInbox({ limit: PANEL_LIMIT });
  const open = useOpenInboxItem(onClose);
  const items = inbox.data?.pages[0]?.items;
  const fresh = useFreshInboxIds(items);
  const today = todayInKyiv();

  return (
    <div className="flex flex-col">
      {header ? (
        <div className="flex min-h-11 items-center gap-3 px-3">
          <p className="min-w-0 flex-1 text-ui font-[650] text-primary">Сповіщення</p>
          <MarkAllReadButton unread={unread} />
        </div>
      ) : null}

      <div aria-live="polite" className="min-h-0">
        {inbox.isPending ? (
          <PanelSkeleton />
        ) : inbox.isError && !items ? (
          <ErrorState
            size="sm"
            inset
            error={inbox.error}
            title="Не вдалося завантажити сповіщення."
            onRetry={() => void inbox.refetch()}
            retrying={inbox.isRefetching}
          />
        ) : !items || items.length === 0 ? (
          <EmptyState size="sm" inset title="Сповіщень поки немає." description="Нові оцінки, заміни й готові документи з'являться тут." />
        ) : (
          <ul aria-label="Останні сповіщення" className="flex flex-col gap-0.5">
            {items.map((item) => (
              <InboxItemRow key={item.id} item={item} today={today} fresh={fresh.has(item.id)} onOpen={open} density="compact" />
            ))}
          </ul>
        )}
      </div>

      <div className="mt-1 border-t border-separator px-1 pt-2">
        <Button asChild variant="quiet" size="md" className="w-full justify-center">
          <Link to={inboxPath} onClick={onClose}>
            Усі сповіщення
          </Link>
        </Button>
      </div>
    </div>
  );
}
