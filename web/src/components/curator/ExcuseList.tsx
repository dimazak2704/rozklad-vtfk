import { Pencil, Trash2 } from 'lucide-react';
import { useDeleteExcuse, type CuratorExcuseDto } from '@/api/curator';
import type { Uuid } from '@/api/types';
import { RowActions } from '@/components/ui';
import { formatDateRange } from '@/lib/date';
import { countLabel } from '@/lib/labels';
import { confirm } from '@/stores/confirm';
import { EXCUSE_KIND_LABEL, HOUR_FORMS } from './labels';

interface ExcuseListProps {
  groupId: Uuid;
  excuses: readonly CuratorExcuseDto[];
  onEdit: (excuse: CuratorExcuseDto) => void;
}

/**
 * Довідки семестру, найновіші першими: студент, дні, вид і скільки годин вони зробили поважними. Дії — у «⋯»;
 * довідку, внесену в попередній групі студента, змінює лише та група (сервер: `editable`).
 */
export function ExcuseList({ groupId, excuses, onEdit }: ExcuseListProps) {
  const remove = useDeleteExcuse(groupId);
  if (excuses.length === 0) return <p className="text-ui text-secondary">Довідок цього семестру ще немає.</p>;

  const askDelete = async (excuse: CuratorExcuseDto) => {
    const yes = await confirm({
      title: 'Видалити довідку?',
      description: `${excuse.student.fullName}, ${formatDateRange(excuse.dateFrom, excuse.dateTo)}. Пропуски в ці дні знову стануть без поважної причини.`,
      confirmLabel: 'Видалити',
      cancelLabel: 'Скасувати',
      tone: 'danger',
    });
    if (yes) remove.mutate(excuse);
  };

  return (
    <ul className="flex flex-col" aria-label="Довідки">
      {excuses.map((excuse) => (
        <li key={excuse.id} className="group flex min-w-0 items-center gap-3 border-b border-separator py-3 last:border-b-0">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className="text-cell font-semibold text-primary">{excuse.student.shortName}</span>
              <span className="figures text-ui text-secondary">{formatDateRange(excuse.dateFrom, excuse.dateTo)}</span>
            </span>
            <span className="text-caption text-secondary text-pretty">
              {EXCUSE_KIND_LABEL[excuse.kind]}
              {excuse.hoursCovered > 0 ? ` · ${countLabel(excuse.hoursCovered, HOUR_FORMS)} поважні` : ' · пропусків у ці дні немає'}
            </span>
            {excuse.note ? <span className="text-caption text-muted text-pretty">{excuse.note}</span> : null}
          </div>
          {excuse.editable ? (
          <RowActions
            rowLabel={`довідка ${excuse.student.shortName}`}
            actions={[
              { label: 'Змінити', icon: <Pencil className="size-4" aria-hidden="true" />, onSelect: () => onEdit(excuse) },
              {
                label: 'Видалити',
                icon: <Trash2 className="size-4" aria-hidden="true" />,
                tone: 'danger',
                separatorBefore: true,
                onSelect: () => void askDelete(excuse),
              },
            ]}
          />
          ) : (
            <span className="shrink-0 text-caption text-muted">з іншої групи</span>
          )}
        </li>
      ))}
    </ul>
  );
}
