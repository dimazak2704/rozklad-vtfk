import { useOrderRevisions } from '@/api/admin-daily';
import type { OrderDto, OrderRevisionDto, PrintedOrderItem } from '@/api/types';
import { formatInstant } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { correctionDiff } from './correction-diff';
import { OrderRowChange } from './OrderRows';

const ROWS = ['рядок', 'рядки', 'рядків'] as const;

function Row({ item, removed = false }: { item: PrintedOrderItem; removed?: boolean }) {
  return (
    <li className="flex flex-col gap-0.5 py-2">
      <span className="text-caption font-semibold text-secondary">
        <span className="figures">{item.groupCode}</span>, <span className="figures">{item.pairLabel}</span> пара
        {removed ? <span className="font-normal text-cancel"> · більше не діє</span> : null}
      </span>
      <span className={removed ? 'text-ui text-muted line-through' : 'text-ui'}>
        {item.rowType === 'ROOM_CHANGE' && !item.fromDiscipline && !item.toDiscipline ? (
          <>аудиторія {(item.roomText ?? '—').replaceAll('\n', ', ')}</>
        ) : (
          <>
            <OrderRowChange item={item} />
            {item.roomText ? <span className="text-muted">, ауд. {item.roomText.replaceAll('\n', ', ')}</span> : null}
          </>
        )}
      </span>
    </li>
  );
}

/**
 * Чернетка виправлення: що саме зміниться в уже опублікованому розпорядженні. Номер і дата лишаються,
 * а групи й викладачі цих рядків отримають «Виправлено розпорядження №N».
 */
export function CorrectionChanges({ published, correction }: { published: OrderDto; correction: OrderDto }) {
  const diff = correctionDiff(published, correction);
  const total = diff.added.length + diff.removed.length;
  return (
    <section aria-label="Що змінює виправлення" className="flex flex-col gap-2 rounded-panel border border-change bg-change-subtle px-4 py-3">
      <h2 className="text-ui font-semibold text-change">
        Виправлення розпорядження №{published.number ?? '—'}
        {total > 0 ? ` · ${countLabel(total, ROWS)}` : ''}
      </h2>
      <p className="text-ui text-secondary">
        Номер і дата лишаються. Після публікації документ перегенерується, а групи й викладачі цих рядків отримають
        «Виправлено розпорядження №{published.number ?? '—'}».
      </p>
      {diff.added.length > 0 ? (
        <ul aria-label="Нові чи змінені рядки" className="flex flex-col divide-y divide-[var(--border-color-separator)]">
          {diff.added.map((item, index) => (
            <Row key={`added-${index}-${item.id ?? ''}`} item={item} />
          ))}
        </ul>
      ) : null}
      {diff.removed.length > 0 ? (
        <ul aria-label="Рядки, що більше не діють" className="flex flex-col divide-y divide-[var(--border-color-separator)]">
          {diff.removed.map((item, index) => (
            <Row key={`removed-${index}-${item.id ?? ''}`} item={item} removed />
          ))}
        </ul>
      ) : null}
      {diff.notesChanged ? <p className="text-ui text-secondary">Примітки змінено.</p> : null}
    </section>
  );
}

function versionLine(revision: OrderRevisionDto): string {
  const who = revision.replacedBy ? ` (${revision.replacedBy})` : '';
  return `Версія ${revision.revision} від ${formatInstant(revision.publishedAt)} — замінена ${formatInstant(revision.replacedAt)}${who}`;
}

/** Опубліковане й уже виправлене розпорядження: коли виправили і які версії були до того. */
export function OrderCorrections({ order }: { order: OrderDto }) {
  const corrected = order.revision > 1;
  const revisions = useOrderRevisions(order.id, corrected);
  if (!corrected) return null;
  return (
    <div className="flex flex-col gap-2 text-ui text-secondary">
      <p>
        Виправлено{order.correctedAt ? ` ${formatInstant(order.correctedAt)}` : ''}
        {order.correctedBy ? ` (${order.correctedBy})` : ''}: це версія {order.revision}.
      </p>
      {revisions.data && revisions.data.length > 0 ? (
        <ul aria-label="Попередні версії" className="flex flex-col gap-2">
          {revisions.data.map((revision) => (
            <li key={revision.revision}>
              <details>
                <summary className="cursor-pointer">{versionLine(revision)}</summary>
                <ul className="flex flex-col divide-y divide-[var(--border-color-separator)]">
                  {[...revision.items, ...revision.roomChanges].map((item, index) => (
                    <Row key={index} item={item} />
                  ))}
                </ul>
              </details>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
