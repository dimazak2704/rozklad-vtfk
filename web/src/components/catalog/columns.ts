import type { DataTableColumn } from '@/components/ui';

/**
 * Колонки, що нічого не кажуть, ховаємо: коли в усіх рядках одне й те саме значення або порожньо
 * («Штатний» у кожному рядку, «—» скрізь). `values` — за якими колонками перевіряти й як брати значення.
 * Порожній список рядків — нічого не ховаємо (ще вантажиться або порожній стан).
 *
 * `total` — скільки рядків у всьому списку (для сторінкового). Якщо на екрані лише частина, нічого не ховаємо:
 * однакові значення на одній сторінці нічого не кажуть про решту, а колонки не мають зʼявлятися й зникати
 * від сторінки до сторінки.
 */
export function informativeColumns<T>(
  columns: ReadonlyArray<DataTableColumn<T>>,
  rows: readonly T[] | undefined,
  values: Readonly<Record<string, (row: T) => unknown>>,
  total?: number,
): Array<DataTableColumn<T>> {
  if (!rows || rows.length < 2) return [...columns];
  if (total !== undefined && total > rows.length) return [...columns];
  return columns.filter((column) => {
    const pick = values[column.id];
    if (!pick) return true;
    return new Set(rows.map((row) => pick(row) ?? null)).size > 1;
  });
}
