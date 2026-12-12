import { useState } from 'react';
import { cellAuditValues, useGradebookHistory, useRestoreGradebookEntry } from '@/api/gradebook';
import type { GradebookAuditDto, GradebookAuditOp, GradebookDto, GradebookEntrySnapshot, GradebookEntrySource, Uuid } from '@/api/types';
import { Button, Drawer, DrawerContent, ErrorState, Field, Input, LoadingRegion, notify, SkeletonText } from '@/components/ui';
import { auditMoment, cellCaption } from './grid-model';
import { cellValueOf, sameValue, valueText, type CellValue } from './editing';

const OP_TEXT: Record<GradebookAuditOp, string> = {
  CREATE: 'поставив',
  UPDATE: 'змінив',
  DELETE: 'прибрав',
  MOVE: 'перенесено разом зі стовпцем',
  DELETE_COLUMN: 'стовпець видалено',
  CONFIG: 'змінено налаштування',
};

const SOURCE_TEXT: Record<GradebookEntrySource, string> = {
  GRID: '',
  PASTE: 'вставкою',
  PHONE: 'з телефона',
  OFFLINE_SYNC: 'з телефона без мережі',
  IMPORT: 'імпортом',
  AI_ASSISTED: 'з підказкою ШІ',
};

/** «8 в · коментар: … · мітка «Відпрацьовано»» або «порожньо». */
function snapshotText(snapshot: GradebookEntrySnapshot | null, labels: GradebookDto['labels']): string {
  if (!snapshot) return 'порожньо';
  const parts: string[] = [];
  const value = valueText(snapshot);
  if (value) parts.push(value);
  if (snapshot.comment) parts.push(`коментар: ${snapshot.comment}`);
  const label = snapshot.labelId ? labels.find((l) => l.id === snapshot.labelId) : undefined;
  if (label) parts.push(`мітка «${label.name}»`);
  return parts.length > 0 ? parts.join(' · ') : 'порожньо';
}

const asValue = (snapshot: GradebookEntrySnapshot | null): CellValue | null =>
  snapshot ? { grade: snapshot.grade, markCode: snapshot.markCode, comment: snapshot.comment, labelId: snapshot.labelId } : null;

interface CellHistoryDrawerProps {
  gradebook: GradebookDto;
  cell: { columnId: Uuid; studentId: Uuid } | null;
  today: string;
  /** Чи можна писати в клітинку (інакше лише історія). */
  writable: boolean;
  /** Причина адміністратора (аудит), якщо вже введена; інакше її питає сама панель. */
  reason: string | null;
  onClose: () => void;
}

/**
 * Історія клітинки (§11.9): хто, коли й що змінив, звідки (сітка, вставка, телефон). «Повернути це значення»
 * записує значення «до» цієї зміни новим записом аудиту — нічого не стирається.
 */
export function CellHistoryDrawer({ gradebook, cell, today, writable, reason, onClose }: CellHistoryDrawerProps) {
  return (
    <Drawer direction="right" open={cell !== null} onOpenChange={(open) => (open ? undefined : onClose())}>
      {cell ? (
        <DrawerContent side="right" title="Історія клітинки" description={cellCaption(gradebook, cell.columnId, cell.studentId)}>
          <HistoryList gradebook={gradebook} cell={cell} today={today} writable={writable} reason={reason} />
        </DrawerContent>
      ) : null}
    </Drawer>
  );
}

function HistoryList({ gradebook, cell, today, writable, reason }: Omit<CellHistoryDrawerProps, 'onClose' | 'cell'> & { cell: { columnId: Uuid; studentId: Uuid } }) {
  const id = gradebook.gradebook.id;
  const history = useGradebookHistory(id, { columnId: cell.columnId, studentId: cell.studentId, size: 50 });
  const restore = useRestoreGradebookEntry(id);
  // адміністратор ще не назвав причину на цій сторінці: питаємо тут, поверх панелі діалог не відкриваємо
  const [ownReason, setOwnReason] = useState('');
  const askReason = gradebook.writeNeedsReason && !reason;
  const effectiveReason = reason ?? (ownReason.trim() || null);
  const marks = new Map(gradebook.marks.map((m) => [m.id, m]));
  const current = cellValueOf(
    gradebook.entries.find((e) => e.columnId === cell.columnId && e.studentId === cell.studentId),
    marks,
  );

  if (history.isError) return <ErrorState error={history.error} onRetry={() => void history.refetch()} />;
  if (!history.data) {
    return (
      <LoadingRegion label="Завантажуємо історію…">
        <SkeletonText lines={4} />
      </LoadingRegion>
    );
  }
  const rows = history.data.items;
  if (rows.length === 0) return <p className="py-2 text-ui text-secondary">Клітинку ще ніхто не змінював.</p>;

  const onRestore = async (row: GradebookAuditDto) => {
    try {
      await restore.mutateAsync({ auditId: row.id, body: gradebook.writeNeedsReason ? { reason: effectiveReason } : undefined });
      notify.success(`Повернуто: ${snapshotText(cellAuditValues(row)?.before ?? null, gradebook.labels)}`);
    } catch (error) {
      notify.error(error, 'Значення не повернуто');
    }
  };

  const anyRestorable = writable && rows.some((row) => cellAuditValues(row) !== null);
  return (
    <>
    {askReason && anyRestorable ? (
      <Field label="Причина змін" hint="Адміністратор повертає значення лише з причиною: її побачать в історії клітинки." className="pb-2">
        <Input value={ownReason} onChange={(event) => setOwnReason(event.target.value)} maxLength={500} />
      </Field>
    ) : null}
    <ol aria-label="Зміни клітинки, нові зверху" className="flex flex-col divide-y divide-separator">
      {rows.map((row) => {
        const values = cellAuditValues(row);
        const restorable = writable && values !== null && !sameValue(asValue(values.before), current);
        const source = row.source ? SOURCE_TEXT[row.source] : '';
        return (
          <li key={row.id} className="flex flex-col gap-1 py-3 text-caption">
            <p className="text-secondary">
              <span className="font-[650] text-primary">{row.actor}</span> {OP_TEXT[row.op]} {source} {auditMoment(row.at, today)}
            </p>
            {values ? (
              <p className="text-ui text-primary">
                <span className="text-secondary line-through decoration-[var(--text-decoration-color-cancel)]">{snapshotText(values.before, gradebook.labels)}</span>
                {' → '}
                <span className="font-[650]">{snapshotText(values.after, gradebook.labels)}</span>
              </p>
            ) : null}
            {row.reason ? <p className="text-secondary">Причина: {row.reason}</p> : null}
            {restorable ? (
              <div>
                <Button
                  size="sm"
                  variant="ghost"
                  loading={restore.isPending && restore.variables?.auditId === row.id}
                  aria-label={`Повернути це значення: ${snapshotText(values?.before ?? null, gradebook.labels)}`}
                  disabled={gradebook.writeNeedsReason && !effectiveReason}
                  onClick={() => void onRestore(row)}
                >
                  Повернути це значення
                </Button>
              </div>
            ) : null}
          </li>
        );
      })}
    </ol>
    </>
  );
}
