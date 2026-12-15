import type { OrderDto, OrderItemDto } from '@/api/types';

export interface CorrectionDiff {
  /** Рядки, яких у опублікованому документі не було (нові чи змінені). */
  added: OrderItemDto[];
  /** Рядки опублікованого документа, яких у виправленні вже немає (змінені чи вилучені). */
  removed: OrderItemDto[];
  /** Примітки виправлення відрізняються від опублікованих. */
  notesChanged: boolean;
}

/** Рядок як надрукований: `id` у кожної версії свій, тож порівнюємо без нього (як OrderCorrections у core). */
function printed(item: OrderItemDto): string {
  const { id: _id, ...rest } = item;
  return JSON.stringify(rest);
}

/** Рядки `rows`, яких немає в `other`; однакові рядки рахуються поштучно. */
function missing(other: readonly OrderItemDto[], rows: readonly OrderItemDto[]): OrderItemDto[] {
  const left = new Map<string, number>();
  for (const row of other) left.set(printed(row), (left.get(printed(row)) ?? 0) + 1);
  return rows.filter((row) => {
    const count = left.get(printed(row)) ?? 0;
    if (count === 0) return true;
    left.set(printed(row), count - 1);
    return false;
  });
}

/** Що виправлення змінює в опублікованому розпорядженні: саме ці рядки отримають групи й викладачі. */
export function correctionDiff(published: Pick<OrderDto, 'items' | 'roomChanges' | 'notes'>, correction: Pick<OrderDto, 'items' | 'roomChanges' | 'notes'>): CorrectionDiff {
  const before = [...published.items, ...published.roomChanges];
  const after = [...correction.items, ...correction.roomChanges];
  return {
    added: missing(before, after),
    removed: missing(after, before),
    notesChanged: JSON.stringify(published.notes) !== JSON.stringify(correction.notes),
  };
}
