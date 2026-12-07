import type { TimedSlot } from '@/lib/bells';

export type SegmentState = 'past' | 'current' | 'future';

/**
 * Підказка смуги доріжки дня: «3 пара · 11:00–12:20 · іде зараз». Вікно (у людини цієї пари немає)
 * не читається як заняття: минуле — «пари не було», поточне й майбутнє — «пари немає».
 */
export function segmentHint(slot: Pick<TimedSlot, 'pair' | 'startsAt' | 'endsAt'>, state: SegmentState, isWindow = false): string {
  const tail = isWindow
    ? state === 'past'
      ? 'пари не було'
      : 'пари немає'
    : state === 'current'
      ? 'іде зараз'
      : state === 'past'
        ? 'минула'
        : null;
  return [`${slot.pair} пара`, `${slot.startsAt}–${slot.endsAt}`, tail].filter(Boolean).join(' · ');
}

type Span = Pick<TimedSlot, 'start' | 'end'>;

/** Проміжок між смугами доріжки, px: довга перерва (від 20 хв) — 20, решта — 8. */
export function trackGap(slot: Span, next: Span): number {
  return next.start - slot.end >= 20 ? 20 : 8;
}

/** Де зараз «зараз» на доріжці: у смузі пари чи в проміжку після неї, і яка частка її минула. */
export type TrackMoment = { at: 'pair' | 'gap'; index: number; fraction: number };

export function trackMoment(slots: readonly Span[], minutes: number): TrackMoment | null {
  for (let index = 0; index < slots.length; index += 1) {
    const slot = slots[index] as Span;
    const next = slots[index + 1];
    if (minutes >= slot.start && minutes < slot.end) {
      return { at: 'pair', index, fraction: (minutes - slot.start) / (slot.end - slot.start) };
    }
    if (next && minutes >= slot.end && minutes < next.start) {
      return { at: 'gap', index, fraction: (minutes - slot.end) / (next.start - slot.end) };
    }
  }
  return null;
}

const round = (value: number, digits: number) => Number(value.toFixed(digits));

/**
 * Координата «зараз» уздовж доріжки як CSS calc() від її ширини (100%). Колонки пар однакові (1fr),
 * проміжки фіксовані (8 або 20 px), тож x = (100% − усі проміжки) × (i + частка) / n + проміжки ліворуч.
 * У перерві x стоїть усередині проміжку, на частці, що минула. До першої пари й після останньої — null.
 */
export function nowPosition(slots: readonly Span[], minutes: number): string | null {
  const moment = trackMoment(slots, minutes);
  if (!moment) return null;
  const gaps = slots.slice(0, -1).map((slot, index) => trackGap(slot, slots[index + 1] as Span));
  const total = gaps.reduce((sum, gap) => sum + gap, 0);
  const before = gaps.slice(0, moment.index).reduce((sum, gap) => sum + gap, 0);
  const columns = moment.at === 'pair' ? moment.index + moment.fraction : moment.index + 1;
  const pixels = before + (moment.at === 'gap' ? (gaps[moment.index] ?? 0) * moment.fraction : 0);
  return `calc((100% - ${total}px) * ${round(columns / slots.length, 5)} + ${round(pixels, 2)}px)`;
}

/** Ширина пігулки «зараз 12:03» (5.75rem): з неї зсув, що тримає пігулку в межах доріжки. */
export const NOW_PILL_WIDTH = '5.75rem';

/** Зсув пігулки: центр — над «зараз», але не лівіше початку й не правіше кінця доріжки. */
export function pillOffset(position: string): string {
  return `translateX(clamp(0px, ${position} - ${NOW_PILL_WIDTH} / 2, 100% - ${NOW_PILL_WIDTH}))`;
}
