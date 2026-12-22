import { Link } from 'react-router';
import { MAX_DELIVERIES_PAGE, useDeliveries } from '@/api/telegram';
import type { DeliveryDto, IsoInstant, Uuid } from '@/api/types';
import { SkeletonText, StatusDot } from '@/components/ui';
import { useNow } from '@/hooks/useNow';
import { countLabel } from '@/lib/labels';
import { deliveryChat } from '../telegram/labels';

const CHATS = ['чат', 'чати', 'чатів'] as const;
const MESSAGES = ['повідомлення', 'повідомлення', 'повідомлень'] as const;

/** Публікація доходить до бота чергою: перші повідомлення зʼявляються в журналі за кілька секунд, а не одразу. */
const STARTS_WITHIN_MS = 30_000;

type ChatState = 'sent' | 'queued' | 'failed';

/** Окреме посилання під підсумком: на дотику — повна висота 44 px без зсуву сусідів. */
const LOG_LINK =
  'inline-flex min-h-6 items-center self-start text-caption font-semibold text-accent underline-offset-4 hover-fine:underline pointer-coarse:-my-2 pointer-coarse:min-h-11';

/**
 * Стан кожного чату за його повідомленнями: чат отримує текст і зображення, тож рахуємо чати, а не рядки
 * журналу. Хоч одне не доставлено — чат «не доставлено»; щось ще в черзі — «у черзі»; інакше — надіслано.
 */
function chatStates(list: readonly DeliveryDto[]): Array<{ chat: DeliveryDto; state: ChatState }> {
  const chats = new Map<string, { chat: DeliveryDto; state: ChatState }>();
  for (const delivery of list) {
    const key = `${delivery.chatId}|${delivery.chatTitle ?? ''}`;
    const state: ChatState =
      delivery.status === 'FAILED' ? 'failed' : delivery.status === 'QUEUED' || delivery.status === 'RETRYING' ? 'queued' : 'sent';
    const known = chats.get(key);
    if (!known) chats.set(key, { chat: delivery, state });
    else if (state === 'failed' || (state === 'queued' && known.state === 'sent')) known.state = state;
  }
  return [...chats.values()];
}

/**
 * Як розійшлося розпорядження в Telegram (лише коли бот працює): скільки чатів отримали, що ще в черзі, де помилки.
 * `publishedAt` — коли вийшла ця версія (публікація чи останнє виправлення): одразу після неї порожній журнал означає
 * «ще готуємо», а не «розсилки не було».
 */
export function DeliverySummary({ orderId, publishedAt }: { orderId: Uuid; publishedAt: IsoInstant | null }) {
  const { now } = useNow();
  const starting = publishedAt !== null && now.getTime() - Date.parse(publishedAt) < STARTS_WITHIN_MS;
  // одне розпорядження — десятки чатів, тож однієї найбільшої сторінки досить; якщо ні, чесно кажемо, що це частина
  const deliveries = useDeliveries({ orderId, size: MAX_DELIVERIES_PAGE }, { starting });
  if (deliveries.isPending) return <SkeletonText lines={2} />;
  if (deliveries.isError) return <p className="text-caption text-muted">Журнал розсилки зараз недоступний.</p>;
  const list = deliveries.data.items;
  const partial = deliveries.data.total > list.length;
  if (list.length === 0) {
    if (starting) return <StatusDot tone="change" pulse label="Готуємо розсилку…" showLabel />;
    return <p className="text-caption text-secondary">Розсилки не було: під час публікації жодна з цих груп не мала чату з ботом.</p>;
  }
  const chats = chatStates(list);
  const sent = chats.filter((c) => c.state === 'sent').length;
  const queued = chats.filter((c) => c.state === 'queued').length;
  const failed = chats.filter((c) => c.state === 'failed').map((c) => c.chat);
  const sentMessages = list.filter((d) => d.status === 'SENT').length;
  return (
    <div className="flex flex-col gap-1.5 text-ui">
      <StatusDot
        tone="add"
        label={`Надіслано: ${countLabel(sent, CHATS)}${sentMessages !== sent ? ` (${countLabel(sentMessages, MESSAGES)})` : ''}`}
        showLabel
      />
      {queued > 0 ? <StatusDot tone="change" pulse label={`У черзі: ${countLabel(queued, CHATS)}`} showLabel /> : null}
      {failed.length > 0 ? (
        <StatusDot tone="cancel" label={`Не доставлено: ${failed.map(deliveryChat).join(', ')}`} showLabel />
      ) : null}
      {partial ? (
        <p className="text-caption text-muted figures">
          Пораховано останні {list.length} з {deliveries.data.total} повідомлень.
        </p>
      ) : null}
      <Link to="/admin/telegram#deliveries" className={LOG_LINK}>
        Журнал розсилки
      </Link>
    </div>
  );
}

/**
 * Розсилка без бота (курсова): листи викладачам пишуться у спільний журнал листів, окремого журналу розпорядження
 * немає, тож лише кажемо, куди пішло розпорядження і де шукати листи.
 */
export function MailDeliveryNote() {
  return (
    <div className="flex flex-col gap-1.5 text-ui text-secondary">
      <p>Викладачі з обліковим записом отримують свої рядки листом, студенти бачать зміни на сайті.</p>
      <Link to="/admin/notifications?tab=log" className={LOG_LINK}>
        Журнал листів
      </Link>
    </div>
  );
}
