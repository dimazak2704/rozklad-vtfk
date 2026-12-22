import { useIsFetching } from '@tanstack/react-query';
import { CircleExclamationPoint, Send, TriangleExclamationPoint } from 'lucide-react';
import { useState } from 'react';
import { isStaleDraft } from '@/api/admin-daily';
import { isApiError } from '@/api/errors';
import { useTelegramEnabled } from '@/api/meta';
import { qk } from '@/api/queryKeys';
import type { OrderDto } from '@/api/types';
import { Button, Dialog, DialogContent, Skeleton } from '@/components/ui';
import { cn } from '@/lib/cn';
import { formatLongDate } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { leftOutIsGap, leftOutText, type LeftOut } from './left-out';

interface PublishDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  order: OrderDto;
  parentNumber: number | null;
  /**
   * Номер, який, найімовірніше, присвоїть сервер (останній у семестрі + 1); у виправленні — номер розпорядження,
   * яке виправляють (він не змінюється); null — ще рахуємо.
   */
  nextNumber: number | null;
  /** Що з дати не потрапить у документ (панель core на дату). */
  leftOut: LeftOut;
  /** У документі є нове «Вичитано»: публікація знімає й наступні пари дисципліни (DOMAIN §7). */
  finishesDiscipline?: boolean;
  onPublish: () => Promise<OrderDto>;
}

const ROWS = ['рядок', 'рядки', 'рядків'] as const;
const NOTES = ['примітка', 'примітки', 'приміток'] as const;

export const STALE_DRAFT_MESSAGE = 'Чернетку оновлено — перевірте зміни й опублікуйте ще раз.';

/**
 * Підтвердження публікації: який номер отримає розпорядження, що в ньому і що станеться далі.
 * Номер остаточно присвоює сервер; якщо його вже зайняв колега, у тості буде справжній.
 */
export function PublishDialog({ open, onOpenChange, order, parentNumber, nextNumber, leftOut, finishesDiscipline = false, onPublish }: PublishDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // що саме не дало опублікувати: сервер пише по реченню на рядок розпорядження
  const [conflicts, setConflicts] = useState<readonly string[]>([]);
  const telegram = useTelegramEnabled();
  // сервер відмовив: чернетка застаріла; її вже перечитують — поки нові рядки не прийшли, не публікуємо
  const [stale, setStale] = useState(false);
  const refreshing = useIsFetching({ queryKey: qk.admin.orders.draft(order.date) }) > 0;
  const rows = order.items.length + order.roomChanges.length;
  const notes = order.notes.filter((note) => note.trim()).length;
  const correction = order.kind === 'CORRECTION';
  const kind = correction ? 'виправлення' : order.kind === 'AMENDMENT' ? 'доповнення' : 'розпорядження';
  const numberText = nextNumber !== null ? `№${nextNumber}` : null;
  const undecided = leftOutText(leftOut);
  // пари без рішення чи відмови — групи можуть лишитися без викладача: червоне; лише очікування — бурштинове
  const gap = leftOutIsGap(leftOut);

  // порожній документ теж забирає номер назавжди, тож про це — прямо. Виправлення без рядків означає інше: зміни
  // опублікованого розпорядження прибрали
  const amendment = order.kind === 'AMENDMENT';
  const nothing = undecided ? 'Підтверджених змін' : amendment ? 'Нових змін' : 'Змін';
  const inDocument = amendment ? 'доповненні' : 'розпорядженні';
  const contents =
    notes === 0 ? `. У ${inDocument} не буде жодного рядка.` : ` — у ${inDocument} ${notes > 1 ? 'будуть лише примітки' : 'буде лише примітка'}.`;
  const noRows = rows === 0 && !correction ? `${nothing} на цю дату немає${contents}` : null;

  /** Закриття будь-яким шляхом (кнопка, Esc, хрестик) забуває відмову: знову відкритий діалог — чистий. */
  const close = () => {
    setError(null);
    setConflicts([]);
    setStale(false);
    onOpenChange(false);
  };

  const publish = async () => {
    setBusy(true);
    setError(null);
    setConflicts([]);
    setStale(false);
    try {
      await onPublish();
      onOpenChange(false);
    } catch (cause) {
      if (isStaleDraft(cause)) {
        setStale(true);
        setError(STALE_DRAFT_MESSAGE);
      } else {
        setError(isApiError(cause) ? cause.message : 'Не вдалося опублікувати. Спробуйте ще раз.');
        setConflicts(isApiError(cause) ? [...new Set(cause.conflicts.map((conflict) => conflict.message))] : []);
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        if (next) onOpenChange(true);
        else close();
      }}
    >
      <DialogContent
        title={`Опублікувати ${kind}?`}
        description={
          correction
            ? 'Розпорядження лишається під тим самим номером і датою; попередня версія зберігається в історії.'
            : 'Нові зміни на цю дату після публікації підуть у виправлення цього ж розпорядження під тим самим номером.'
        }
        footer={
          <>
            <Button variant="secondary" onClick={close} disabled={busy}>
              {stale ? 'Переглянути чернетку' : 'Скасувати'}
            </Button>
            <Button
              variant="primary"
              loading={busy || (stale && refreshing)}
              onClick={() => void publish()}
              iconStart={<Send aria-hidden="true" className="size-4" />}
            >
              {correction
                ? `Опублікувати виправлення${numberText ? ` ${numberText}` : ''}`
                : numberText
                  ? `Опублікувати ${numberText}`
                  : 'Опублікувати'}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <div className="flex items-center gap-4 rounded-panel border border-default bg-sunken px-4 py-3">
            <span className="flex flex-col">
              <span className="text-caption text-muted">{correction ? 'Номер лишається' : 'Буде присвоєно'}</span>
              {numberText ? (
                <span className="font-condensed text-display leading-none font-bold text-primary figures">{numberText}</span>
              ) : (
                <Skeleton className="mt-1 h-9 w-20" />
              )}
            </span>
            <span className="flex min-w-0 flex-col text-ui text-secondary">
              <span className="font-semibold text-primary">
                {correction
                  ? 'Виправлене розпорядження'
                  : order.kind === 'AMENDMENT'
                    ? `Доповнення до №${parentNumber ?? '—'}`
                    : 'Розпорядження'}{' '}
                на {formatLongDate(order.date)}
              </span>
              <span>
                {countLabel(rows, ROWS)}
                {notes > 0 ? `, ${countLabel(notes, NOTES)}` : ''} · підпис:{' '}
                {order.signatoryName}
              </span>
            </span>
          </div>

          {noRows ? (
            <p
              data-tone="change"
              className="flex items-start gap-2 rounded-control border border-change bg-change-subtle px-3 py-2 text-ui text-change"
            >
              <TriangleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>{noRows}</span>
            </p>
          ) : null}

          {finishesDiscipline ? (
            <p
              data-tone="change"
              className="flex items-start gap-2 rounded-control border border-change bg-change-subtle px-3 py-2 text-ui text-change"
            >
              <TriangleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span>За «Вичитано» знімуться й усі наступні пари цієї дисципліни в групи до кінця семестру.</span>
            </p>
          ) : null}

          <ul className="flex flex-col gap-1.5 text-ui text-secondary">
            {rows > 0 ? <li>Підтверджені заміни внесуться в розклад груп і викладачів.</li> : null}
            {correction ? (
              <>
                <li>Документ (DOCX, PDF, зображення) перегенерується, на сайті буде виправлена версія.</li>
                <li>
                  {telegram
                    ? 'Лише групи й викладачі нових, змінених чи вилучених рядків отримають «Виправлено розпорядження» з цими рядками.'
                    : 'Лише викладачі нових, змінених чи вилучених рядків отримають лист «Виправлено розпорядження», якщо мають обліковий запис.'}
                </li>
                <li>Виправлення не скасовується: наступні зміни підуть у нове виправлення.</li>
              </>
            ) : rows === 0 ? null : telegram ? (
              <li>Групи з привʼязаним чатом отримають свої рядки й зображення в Telegram.</li>
            ) : (
              <li>Викладачі з обліковим записом отримають свої рядки листом, студенти побачать зміни на сайті.</li>
            )}
            {correction ? null : <li>Номер — наскрізний у семестрі, тому скасувати публікацію не можна.</li>}
          </ul>

          {undecided ? (
            <p
              data-tone={gap ? 'danger' : 'change'}
              className={cn(
                'flex items-start gap-2 rounded-control border px-3 py-2 text-ui',
                gap ? 'border-danger bg-danger-subtle text-danger' : 'border-change bg-change-subtle text-change',
              )}
            >
              {gap ? (
                <CircleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              ) : (
                <TriangleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              )}
              <span>
                Ще не вирішено: {undecided}. Вирішене пізніше піде {correction ? 'в наступне виправлення' : 'у виправлення цього розпорядження'}.
              </span>
            </p>
          ) : null}

          {error ? (
            <div role="alert" className={cn('flex items-start gap-2 text-ui font-medium', stale ? 'text-change' : 'text-danger')}>
              {stale ? (
                <TriangleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              ) : (
                <CircleExclamationPoint aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              )}
              <div className="flex min-w-0 flex-col gap-1.5">
                <p>{error}</p>
                {conflicts.length > 0 ? (
                  <ul className="flex list-disc flex-col gap-1 ps-4 font-normal text-primary">
                    {conflicts.map((message) => (
                      <li key={message}>{message}</li>
                    ))}
                  </ul>
                ) : null}
              </div>
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
