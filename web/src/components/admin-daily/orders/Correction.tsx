import { useOrderRevisions } from '@/api/admin-daily';
import { useTelegramEnabled } from '@/api/meta';
import type { Nullable, OrderDto, PrintedOrderItem } from '@/api/types';
import { changePairsText } from '@/components/public/changes/change-lesson';
import { Disclosure, ErrorState, LoadingRegion, Section, SkeletonText } from '@/components/ui';
import { formatInstant } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { correctionDiff } from './correction-diff';
import { OrderRowChange } from './OrderRows';

const ROWS = ['рядок', 'рядки', 'рядків'] as const;

function Row({ item, removed = false }: { item: PrintedOrderItem; removed?: boolean }) {
  return (
    <li className="flex flex-col gap-0.5 py-2">
      <span className="text-caption font-semibold text-secondary">
        <span className="figures">{item.groupCode}</span>, <span className="figures">{changePairsText(item.pairLabel)}</span>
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
 * Чернетка виправлення: що саме зміниться в уже опублікованому розпорядженні. Номер і дата лишаються, а
 * «Виправлено розпорядження №N» отримають викладачі цих рядків, з ботом — і групи.
 */
export function CorrectionChanges({ published, correction }: { published: OrderDto; correction: OrderDto }) {
  const telegram = useTelegramEnabled();
  const diff = correctionDiff(published, correction);
  const total = diff.added.length + diff.removed.length;
  return (
    <section aria-label="Що змінює виправлення" className="flex flex-col gap-2 rounded-panel border border-change bg-change-subtle px-4 py-3">
      <h2 className="text-ui font-semibold text-change">
        Виправлення розпорядження №{published.number ?? '—'}
        {total > 0 ? ` · ${countLabel(total, ROWS)}` : ''}
      </h2>
      <p className="text-ui text-secondary">
        Номер і дата лишаються. Після публікації документ перегенерується, а{' '}
        {telegram ? 'групи й викладачі цих рядків отримають' : 'викладачі цих рядків, які мають обліковий запис, отримають лист'} «Виправлено розпорядження №
        {published.number ?? '—'}».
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

/** «19.11.2026, 17:19 (admin)». */
function when(at: string, who: Nullable<string>): string {
  return `${formatInstant(at)}${who ? ` (${who})` : ''}`;
}

/** Опубліковане й уже виправлене розпорядження: яка версія чинна і що стояло в попередніх. */
export function OrderVersions({ order }: { order: OrderDto }) {
  const corrected = order.revision > 1;
  const revisions = useOrderRevisions(order.id, corrected);
  if (!corrected) return null;
  return (
    <Section title="Версії" className="gap-2" headingLevel={2}>
      <p className="text-ui text-secondary">
        Чинна — версія {order.revision}
        {order.correctedAt ? `: виправлено ${when(order.correctedAt, order.correctedBy)}` : ''}.
      </p>
      {revisions.data && revisions.data.length > 0 ? (
        <ul aria-label="Попередні версії" className="flex flex-col">
          {revisions.data.map((revision) => (
            <li key={revision.revision}>
              <Disclosure summary={`Версія ${revision.revision} від ${when(revision.publishedAt, revision.publishedBy)}`} contentClassName="pt-0">
                <ul className="flex flex-col divide-y divide-[var(--border-color-separator)]">
                  {[...revision.items, ...revision.roomChanges].map((item, index) => (
                    <Row key={index} item={item} />
                  ))}
                </ul>
              </Disclosure>
            </li>
          ))}
        </ul>
      ) : revisions.isPending ? (
        <LoadingRegion label="Завантажуємо попередні версії…">
          <SkeletonText lines={1} />
        </LoadingRegion>
      ) : revisions.isError ? (
        <ErrorState
          error={revisions.error}
          title="Попередні версії не завантажилися"
          size="sm"
          className="py-0"
          onRetry={() => void revisions.refetch()}
          retrying={revisions.isFetching}
        />
      ) : null}
    </Section>
  );
}
