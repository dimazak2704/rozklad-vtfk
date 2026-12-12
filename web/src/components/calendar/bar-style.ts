import type { PeriodEffect } from '@/api/types';

/**
 * Смуга періоду тоном його ефекту: вихідний — червоний, «група не на парах» — бурштин, форма навчання — блакитний,
 * позначка — акцентний. Колір виду з графіка коледжу — лише крапкою на початку смуги (DESIGN §3.4), не заливкою.
 * Тло — низькохроматичний «wash»; колір несуть рамка 1 px і слово.
 */
export const BAR_TONE: Record<PeriodEffect, string> = {
  DAY_OFF: 'border-cancel bg-cancel-subtle text-cancel',
  SUSPEND: 'border-change bg-change-subtle text-change',
  ONLINE: 'border-room bg-room-subtle text-room',
  INFO: 'border-accent-subtle bg-selected text-accent',
};

/** Минулий період «осідає»: рамка тону лишається, тло блідне, текст — звичайне чорнило (контраст ≥ 4,5:1). */
export const PAST_TONE: Record<PeriodEffect, string> = {
  DAY_OFF: 'border-cancel bg-cancel-subtle/40 text-secondary',
  SUSPEND: 'border-change bg-change-subtle/40 text-secondary',
  ONLINE: 'border-room bg-room-subtle/40 text-secondary',
  INFO: 'border-accent-subtle bg-selected/40 text-secondary',
};

/** «Очно» у форми навчання нічого не змінює — нейтральний контур замість блакитного тла. */
export const NEUTRAL_TONE = 'border-default bg-surface text-secondary';

export const BAR_BASE = 'flex h-6 items-center gap-1 overflow-hidden rounded-tag border px-1.5 text-caption leading-none font-[550] whitespace-nowrap';

/** Пороги ширини смуги (rem), за якими підпис ще вміщується. Класи — літералами, щоб Tailwind їх згенерував. */
const FIT_STEPS = [1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 6, 7, 8, 10, 12, 14, 16] as const;
export const HIDE_BELOW: Record<string, string> = {
  '1': '@max-[1rem]/bar:hidden',
  '1.5': '@max-[1.5rem]/bar:hidden',
  '2': '@max-[2rem]/bar:hidden',
  '2.5': '@max-[2.5rem]/bar:hidden',
  '3': '@max-[3rem]/bar:hidden',
  '3.5': '@max-[3.5rem]/bar:hidden',
  '4': '@max-[4rem]/bar:hidden',
  '5': '@max-[5rem]/bar:hidden',
  '6': '@max-[6rem]/bar:hidden',
  '7': '@max-[7rem]/bar:hidden',
  '8': '@max-[8rem]/bar:hidden',
  '10': '@max-[10rem]/bar:hidden',
  '12': '@max-[12rem]/bar:hidden',
  '14': '@max-[14rem]/bar:hidden',
  '16': '@max-[16rem]/bar:hidden',
};
export const SHOW_BELOW: Record<string, string> = {
  '1': '@max-[1rem]/bar:inline',
  '1.5': '@max-[1.5rem]/bar:inline',
  '2': '@max-[2rem]/bar:inline',
  '2.5': '@max-[2.5rem]/bar:inline',
  '3': '@max-[3rem]/bar:inline',
  '3.5': '@max-[3.5rem]/bar:inline',
  '4': '@max-[4rem]/bar:inline',
  '5': '@max-[5rem]/bar:inline',
  '6': '@max-[6rem]/bar:inline',
  '7': '@max-[7rem]/bar:inline',
  '8': '@max-[8rem]/bar:inline',
  '10': '@max-[10rem]/bar:inline',
  '12': '@max-[12rem]/bar:inline',
  '14': '@max-[14rem]/bar:inline',
  '16': '@max-[16rem]/bar:inline',
};

/**
 * Найменша ширина вмісту смуги (без відступів і рамки — так міряє контейнерний запит), з якою текст уміщується
 * цілим: ~0,4 rem на знак підпису (text-caption 550), а з крапкою виду — ще її місце. Вужче — коротший підпис, ще вужче — лише крапка: обрізаних
 * «3ВЕ, 3ЕА…» на графіку немає, повний текст — у картці й назві кнопки.
 */
export function fitStep(text: string, withSwatch: boolean): string {
  const needed = text.length * 0.4 + (withSwatch ? 0.9 : 0) + 0.1;
  return String(FIT_STEPS.find((step) => step >= needed) ?? FIT_STEPS.at(-1));
}
