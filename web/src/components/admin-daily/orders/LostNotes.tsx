import { Copy } from 'lucide-react';
import { useOrder } from '@/api/admin-daily';
import { isApiError } from '@/api/errors';
import type { Uuid } from '@/api/types';
import { Button, notify } from '@/components/ui';
import { formatWeekdayDateAfterNa } from '@/lib/date';
import { discardNotes, unsavedNoteTexts } from './unsaved-notes';

/**
 * Незбережені примітки до документа, якого на цю дату вже не правлять: поки диспетчер писав, чернетку опублікував колега
 * або її прибрано разом з останньою зміною. В інший документ текст сам не переноситься — його можна скопіювати.
 */
export function LostNotes({ orderId, onOpen }: { orderId: Uuid; onOpen: (id: Uuid) => void }) {
  const order = useOrder(orderId);
  const gone = isApiError(order.error) && order.error.isNotFound;
  // ще не знаємо, що сталося з документом
  if (!gone && !order.data) return null;
  const texts = unsavedNoteTexts(orderId);

  if (!gone && order.data?.status === 'DRAFT') {
    return (
      <section aria-label="Незбережені примітки" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-panel border border-separator bg-surface px-3.5 py-2.5 text-ui text-primary">
        <p className="grow">У чернетці на {formatWeekdayDateAfterNa(order.data.date)} є незбережені примітки.</p>
        <Button size="sm" variant="ghost" onClick={() => onOpen(orderId)}>
          Відкрити чернетку
        </Button>
      </section>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(texts.join('\n'));
      notify.success('Примітки скопійовано');
    } catch {
      notify.error('Не вдалося скопіювати. Виділіть текст і скопіюйте його вручну.');
    }
  };
  return (
    <section aria-label="Незбережені примітки" className="flex flex-col gap-2 rounded-panel border border-separator bg-surface p-4 text-ui">
      <p role="status" className="font-semibold text-pretty text-primary">
        {gone
          ? 'Чернетки, до якої ви писали примітки, вже немає.'
          : `Розпорядження №${order.data?.number ?? '—'} уже опубліковано, і ваші незбережені примітки до нього не потрапили.`}
      </p>
      <ul className="flex flex-col gap-1 text-secondary">
        {texts.map((text, index) => (
          <li key={index} className="wrap-break-word whitespace-pre-wrap">
            {text}
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="secondary" iconStart={<Copy aria-hidden="true" className="size-4" />} onClick={() => void copy()}>
          Скопіювати
        </Button>
        <Button size="sm" variant="ghost" onClick={() => discardNotes(orderId)}>
          Прибрати
        </Button>
      </div>
    </section>
  );
}
