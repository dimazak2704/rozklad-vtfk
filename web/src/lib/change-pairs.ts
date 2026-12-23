/** Пари, які займає зміна. Кілька поспіль бувають лише в блоку й додаткових пар, решта видів — завжди одна пара. */
import type { BellSlotDto, ChangeDto, IsoTime, LessonView } from '@/api/types';

type Pairs = Pick<ChangeDto, 'pairFrom' | 'pairTo'>;

/** Заняття для картки деталей зміни на кілька пар: `pair` — перша, `pairTo` — остання. Без `pairTo` — одна пара. */
export type LessonSpan = LessonView & { pairTo?: number };

/** «3 пара» або «3–4 пари»: де б не стояла зміна на кілька пар, людина має бачити їх усі, а не першу. */
export function changePairs({ pairFrom, pairTo }: Pairs): string {
  return pairTo > pairFrom ? `${pairFrom}–${pairTo}\u00a0пари` : `${pairFrom}\u00a0пара`;
}

/** Номери всіх пар зміни: `[3, 4]`. */
export function changePairNumbers({ pairFrom, pairTo }: Pairs): number[] {
  return Array.from({ length: Math.max(pairTo - pairFrom, 0) + 1 }, (_, i) => pairFrom + i);
}

/**
 * Від початку першої до кінця останньої пари за дзвінками дня. Дзвінки ще не прийшли чи пари немає в профілі — null:
 * краще без часу, ніж з часом чужої пари.
 */
export function changeTimes(change: Pairs, bells?: readonly BellSlotDto[]): { startsAt: IsoTime | null; endsAt: IsoTime | null } {
  const last = Math.max(change.pairTo, change.pairFrom);
  return {
    startsAt: bells?.find((slot) => slot.pair === change.pairFrom)?.startsAt ?? null,
    endsAt: bells?.find((slot) => slot.pair === last)?.endsAt ?? null,
  };
}

/** Час зміни коротко: одна пара — її початок «11:00», кілька — від першої до останньої «11:00–13:10»; без дзвінків — null. */
export function changeTimeText(change: Pairs, bells?: readonly BellSlotDto[]): string | null {
  const { startsAt, endsAt } = changeTimes(change, bells);
  return startsAt && endsAt && change.pairTo > change.pairFrom ? `${startsAt}–${endsAt}` : startsAt;
}
