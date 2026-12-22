/** Версії розкладу: яку відкрити за замовчуванням, з якої дати публікувати, з чим порівнювати. */
import type { IsoDate, SemesterRef, TimetableVersionDto, Uuid } from '@/api/types';
import { addDays, compareIsoDates, formatLongDate, formatNumericDate, isoWeekday } from '@/lib/date';
import { capitalize, countLabel, PAIR_FORMS } from '@/lib/labels';
import { VERSION_SOURCE_LABEL, VERSION_STATUS_LABEL } from './labels';

/**
 * Версія за замовчуванням: та, що в адресі (якщо є серед версій семестру), інакше найсвіжіша чернетка —
 * над нею зазвичай і працюють, — інакше опублікована, інакше перша.
 */
export function pickVersion(versions: readonly TimetableVersionDto[], requested: Uuid | null): TimetableVersionDto | null {
  if (requested) {
    const exact = versions.find((v) => v.id === requested);
    if (exact) return exact;
  }
  return versions.find((v) => v.status === 'DRAFT') ?? versions.find((v) => v.status === 'PUBLISHED') ?? versions[0] ?? null;
}

export function publishedVersion(versions: readonly TimetableVersionDto[]): TimetableVersionDto | null {
  return versions.find((v) => v.status === 'PUBLISHED') ?? null;
}

/** Найближчий понеділок від завтра (розклад зазвичай вводять з нового тижня), у межах семестру. */
export function defaultEffectiveFrom(today: IsoDate, semester: SemesterRef): IsoDate {
  let date = addDays(today, 1);
  while (isoWeekday(date) !== 1) date = addDays(date, 1);
  if (compareIsoDates(date, semester.startsOn) < 0) return semester.startsOn;
  if (compareIsoDates(date, semester.endsOn) > 0) return compareIsoDates(today, semester.endsOn) <= 0 ? today : semester.endsOn;
  return date;
}

/** Дні, коли коледж вчиться за версією; `until` — null, поки її не змінює новіша. */
interface VersionPeriod {
  from: IsoDate;
  until: IsoDate | null;
}

const earlier = (a: IsoDate, b: IsoDate): boolean => compareIsoDates(a, b) < 0;

/**
 * Коли діє версія. Кожну дату веде версія, опублікована останньою з тих, що вже набрали чинності (DOMAIN §6), тож стан
 * «Архів» ще не означає «вже не діє»: попередня версія діє до дня перед датою новішої. `null` — версія не діяла й не
 * діятиме жодного дня: її ще не публікували або новіша почала діяти не пізніше за неї.
 */
export function versionPeriod(version: TimetableVersionDto, versions: readonly TimetableVersionDto[]): VersionPeriod | null {
  const { effectiveFrom: from, publishedAt } = version;
  if (!from || !publishedAt) return null;
  const published = Date.parse(publishedAt);
  let until: IsoDate | null = null;
  for (const other of versions) {
    if (other.id === version.id || !other.effectiveFrom || !other.publishedAt || Date.parse(other.publishedAt) <= published) continue;
    const lastDay = addDays(other.effectiveFrom, -1);
    if (until === null || earlier(lastDay, until)) until = lastDay;
  }
  return until !== null && earlier(until, from) ? null : { from, until };
}

/**
 * Стан версії словами: «Чернетка» / «Опублікована, діє з 01.09.2026» / «Опублікована, почне діяти з 14.12.2026» /
 * «Діє до 13.12.2026» (новішу вже опубліковано, але вона ще не почала діяти) / «Архів, діяла до 13.12.2026».
 * `short` — без «Опублікована» там, де місця мало: «Діє з 14.12.2026».
 */
export function versionState(
  version: TimetableVersionDto,
  versions: readonly TimetableVersionDto[],
  today: IsoDate,
  { short = false }: { short?: boolean } = {},
): string {
  const status = VERSION_STATUS_LABEL[version.status];
  if (version.status === 'DRAFT') return status;
  if (version.status === 'PUBLISHED') {
    const from = version.effectiveFrom;
    const acts = !from ? 'діє зараз' : earlier(today, from) ? `почне діяти з ${formatNumericDate(from)}` : `діє з ${formatNumericDate(from)}`;
    return short ? capitalize(acts) : `${status}, ${acts}`;
  }
  // без дат публікації (старі дані) не вгадуємо, чи версія діяла
  if (!version.effectiveFrom || !version.publishedAt) return status;
  const period = versionPeriod(version, versions);
  if (!period) return `${status}, не діяла`;
  if (period.until === null) return status;
  const until = formatNumericDate(period.until);
  if (earlier(today, period.from)) return `Діятиме з ${formatNumericDate(period.from)} до ${until}`;
  return earlier(period.until, today) ? `${status}, діяла до ${until}` : `Діє до ${until}`;
}

/**
 * Один рядок контексту під заголовком: що це за версія. Числа якості (конфлікти, вікна) — у рядку
 * якості над сіткою, тут їх не повторюємо.
 * «Чернетка, 1 077 пар, імпорт з Excel» / «Опублікована, діє з 21.12.2026» / «Архів, діяла до 20.12.2026, 1 012 пар, …».
 */
export function versionSentence(version: TimetableVersionDto, versions: readonly TimetableVersionDto[], today: IsoDate): string {
  const state = versionState(version, versions, today);
  if (version.status === 'PUBLISHED') return state;
  return `${state}, ${countLabel(version.lessonCount, PAIR_FORMS)}, ${VERSION_SOURCE_LABEL[version.source]}`;
}

/** Чому версію лише переглядають — речення над сіткою; `null` — чернетка, її можна змінювати. */
export function readOnlyReason(version: TimetableVersionDto, versions: readonly TimetableVersionDto[], today: IsoDate): string | null {
  if (version.status === 'DRAFT') return null;
  if (version.status === 'PUBLISHED') {
    const from = version.effectiveFrom;
    const acts = from && earlier(today, from) ? `почне діяти з ${formatNumericDate(from)}` : 'діє';
    return `Ця версія опублікована й ${acts}, тому лише для перегляду. Щоб змінити розклад, створіть чернетку.`;
  }
  const period = versionPeriod(version, versions);
  if (!period?.until || earlier(period.until, today)) return 'Архівна версія — лише для перегляду й порівняння.';
  const acts = earlier(today, period.from) ? `діятиме з ${formatNumericDate(period.from)} до` : 'діє до';
  return `Ця версія ${acts} ${formatNumericDate(period.until)}, далі її замінить новіша. Вона лише для перегляду й порівняння.`;
}

/**
 * Що публікація з дати `effectiveFrom` зробить з уже опублікованими версіями — речення для діалогу публікації.
 * Останній день називаємо, лише коли нова версія починає діяти пізніше за сьогодні.
 */
export function publicationEffects(versions: readonly TimetableVersionDto[], effectiveFrom: IsoDate, today: IsoDate): string[] {
  const published = publishedVersion(versions);
  if (!published) return [];
  const lastDay = addDays(effectiveFrom, -1);
  const actsOn = (date: IsoDate) =>
    versions.find((version) => {
      const period = versionPeriod(version, versions);
      return period !== null && !earlier(date, period.from) && (period.until === null || !earlier(period.until, date));
    });
  const effects: string[] = [];
  const replaced = earlier(lastDay, today) ? undefined : actsOn(lastDay);
  if (replaced) {
    const name = replaced.id === actsOn(today)?.id ? 'Поточна версія' : `Версія «${replaced.name}»`;
    effects.push(`${name} діятиме до ${formatLongDate(lastDay)}, потім піде в архів — її можна буде переглядати й копіювати.`);
  }
  if (published.id === replaced?.id) return effects;
  const cancelled = published.effectiveFrom !== null && earlier(today, published.effectiveFrom);
  effects.push(
    cancelled
      ? `Версія «${published.name}», яка мала діяти з ${formatLongDate(published.effectiveFrom ?? effectiveFrom)}, не почне діяти й піде в архів.`
      : 'Поточна опублікована версія піде в архів — її можна буде переглядати й копіювати.',
  );
  return effects;
}
