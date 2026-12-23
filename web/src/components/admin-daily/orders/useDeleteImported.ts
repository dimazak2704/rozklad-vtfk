import { useDeleteImportedOrder } from '@/api/admin-daily';
import type { OrderSummaryDto } from '@/api/types';
import { notify } from '@/components/ui';
import { formatNumericDate } from '@/lib/date';
import { trackFinal } from '@/lib/undo/actions';
import { confirm } from '@/stores/confirm';

/**
 * Імпортоване з помилкою в номері чи даті розпорядження видаляють і імпортують знову — з архіву чи зі сторінки самого
 * документа. Повертає `true`, коли його справді видалено.
 */
export function useDeleteImported(): (order: Pick<OrderSummaryDto, 'id' | 'number' | 'date'>) => Promise<boolean> {
  const remove = useDeleteImportedOrder();
  return async (order) => {
    const number = `№${order.number ?? '—'}`;
    const ok = await confirm({
      title: 'Видалити імпортоване розпорядження?',
      description:
        'Це лише текст паперового розпорядження: змін і пар за ним немає. Після видалення його номер більше не впливає на нумерацію, а правильне розпорядження можна імпортувати знову.',
      objectName: `${number} на ${formatNumericDate(order.date)}`,
      confirmLabel: 'Видалити',
      cancelLabel: 'Залишити',
      tone: 'danger',
    });
    if (!ok) return false;
    try {
      await remove.mutateAsync(order.id);
    } catch (error) {
      notify.error(error, 'Не вдалося видалити розпорядження');
      return false;
    }
    notify.success(`Імпортоване розпорядження ${number} видалено`);
    trackFinal(`Видалено імпортоване розпорядження ${number}`, 'Видалене розпорядження можна лише імпортувати знову');
    return true;
  };
}
