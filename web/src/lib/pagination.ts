import { plural } from './labels';

/** Що гортаємо — у родовому множини, як після «Немає …»; поруч форма для чисел на 1: «з 21 групи», «з 51 запису». */
const GENITIVE_SINGULAR = {
  записів: 'запису',
  груп: 'групи',
  викладачів: 'викладача',
  аудиторій: 'аудиторії',
  дисциплін: 'дисципліни',
  завдань: 'завдання',
  рядків: 'рядка',
  розпоряджень: 'розпорядження',
  листів: 'листа',
  чатів: 'чату',
} as const;

export type PagedNoun = keyof typeof GENITIVE_SINGULAR;

/** Номер останньої сторінки (з нуля); порожній список — теж одна сторінка. */
export function lastPageOf(total: number, size: number): number {
  return Math.max(1, Math.ceil(total / Math.max(1, size))) - 1;
}

/** Підпис під списком: «1–20 з 134 груп», «1–12 з 51 запису»; усе на одній сторінці — «Усього: 3» без діапазону. */
export function rangeLabel(page: number, size: number, total: number, noun: PagedNoun): string {
  if (total === 0) return `Немає ${noun}`;
  if (total <= size) return `Усього: ${total}`;
  return `${page * size + 1}–${Math.min(total, (page + 1) * size)} з ${total} ${plural(total, [GENITIVE_SINGULAR[noun], noun, noun])}`;
}

/** Номери сторінок з «…»: 1 … 4 5 6 … 12 */
export function pageWindow(current: number, count: number): Array<number | 'gap'> {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i);
  const pages = new Set([0, count - 1, current - 1, current, current + 1]);
  if (current <= 2) [1, 2, 3].forEach((p) => pages.add(p));
  if (current >= count - 3) [count - 4, count - 3, count - 2].forEach((p) => pages.add(p));
  const sorted = [...pages].filter((p) => p >= 0 && p < count).sort((a, b) => a - b);
  const out: Array<number | 'gap'> = [];
  sorted.forEach((p, i) => {
    const prev = sorted[i - 1];
    if (prev !== undefined && p - prev > 1) out.push('gap');
    out.push(p);
  });
  return out;
}
