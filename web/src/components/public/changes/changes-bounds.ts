import type { IsoDate, Nullable } from '@/api/types';
import { compareIsoDates } from '@/lib/date';

export const CHANGES_AHEAD_HINT = 'Пізніших розпоряджень ще немає.';

export interface ChangesBoundsInput {
  /** Сьогоднішній навчальний день і наступний: їх видно завжди (кнопки «Сьогодні / Завтра»). */
  home: IsoDate;
  following: IsoDate;
  /** Межа архіву для гостя з meta; null — без межі (персонал або старіший core). */
  historyFrom: IsoDate | null;
  /** З відповіді замін; undefined — старіший core, що полів не віддає; null — нічого не опубліковано. */
  publishedFrom?: Nullable<IsoDate>;
  publishedUntil?: Nullable<IsoDate>;
}

export interface ChangesBounds {
  /** Найраніший день, який можна обрати; null — без межі. */
  min: IsoDate | null;
  /** Найпізніший день, який можна обрати; null — без межі. */
  max: IsoDate | null;
  /** Чи нижню межу ставить архів гостя (тоді поруч підказка, що старіше бачить персонал). */
  guestLimited: boolean;
}

const later = (a: IsoDate, b: IsoDate) => (compareIsoDates(a, b) >= 0 ? a : b);
const earlier = (a: IsoDate, b: IsoDate) => (compareIsoDates(a, b) <= 0 ? a : b);

/**
 * Які дні пропонувати в календарі «Замін»: від першого до останнього опублікованого розпорядження (поза ними
 * замін бути не може), гостю — не раніше межі архіву. Сьогодні й наступний навчальний день відкриті завжди.
 */
export function changesBounds({ home, following, historyFrom, publishedFrom, publishedUntil }: ChangesBoundsInput): ChangesBounds {
  // нічого не опубліковано — раніше сьогодні замін немає
  const firstPublished = publishedFrom === undefined ? null : (publishedFrom ?? home);
  const lower = historyFrom && firstPublished ? later(historyFrom, firstPublished) : (historyFrom ?? firstPublished);
  const min = lower === null ? null : earlier(lower, home);
  const max = publishedUntil === undefined ? null : later(publishedUntil ?? following, following);
  const guestLimited = historyFrom !== null && min !== null && min === historyFrom;
  return { min, max, guestLimited };
}
