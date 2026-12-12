/**
 * Чисті функції розділу «Безпека»: як назвати пристрій за грубим «браузер · система» від сервісу входу, як сказати
 * «коли» людською мовою і як пояснити строк уже виданого токена після «Вийти на інших пристроях».
 */
import { COLLEGE_TIME_ZONE } from '@/lib/date';

export type DeviceKind = 'phone' | 'tablet' | 'computer';

export interface DeviceInfo {
  kind: DeviceKind;
  /** «Chrome у macOS», «Safari на iPhone», «Невідомий пристрій». */
  label: string;
}

/** Системи телефонів і планшетів; людина впізнає «iPhone», а не «iOS». Android без уточнення — телефон. */
const MOBILE_SYSTEMS: Readonly<Record<string, { name: string; kind: DeviceKind }>> = {
  iOS: { name: 'iPhone', kind: 'phone' },
  iPadOS: { name: 'iPad', kind: 'tablet' },
  Android: { name: 'Android', kind: 'phone' },
};

const BROWSER_NAMES: Readonly<Record<string, string>> = { 'Yandex Browser': 'Яндекс Браузер' };

/**
 * Назва пристрою для рядка сесії з `browser` і `os` сервісу входу (сирого `User-Agent` він не зберігає).
 * «на iPhone / Android», але «у Windows / macOS».
 */
export function describeDevice(browser: string | null | undefined, os: string | null | undefined): DeviceInfo {
  const browserName = browser?.trim() ? (BROWSER_NAMES[browser.trim()] ?? browser.trim()) : null;
  const system = os?.trim() || null;
  const mobile = system ? MOBILE_SYSTEMS[system] : undefined;
  const kind: DeviceKind = mobile?.kind ?? 'computer';
  const systemName = mobile?.name ?? system;
  const preposition = mobile ? 'на' : 'у';
  if (browserName && systemName) return { kind, label: `${browserName} ${preposition} ${systemName}` };
  if (browserName) return { kind, label: browserName };
  if (systemName) return { kind, label: `Браузер ${preposition} ${systemName}` };
  return { kind, label: 'Невідомий пристрій' };
}

const METHOD_TEXT: Readonly<Record<string, string>> = {
  PASSWORD: 'паролем',
  GOOGLE: 'через Google',
};

/** Спосіб входу; невідомий сервісу код — без тексту, щоб не вигадувати. */
export function methodText(method: string | null | undefined): string | null {
  return (method && METHOD_TEXT[method]) || null;
}

/** Результат спроби: успіх — без слова; призупинення — окремо; будь-яка інша відмова — «невдала спроба». */
export function outcomeText(outcome: string): string | null {
  if (outcome === 'SUCCESS') return null;
  if (outcome === 'LOCKED' || outcome === 'THROTTLED') return 'спроби призупинено';
  return 'невдала спроба';
}

const dayFormat = new Intl.DateTimeFormat('uk-UA', { timeZone: COLLEGE_TIME_ZONE, day: '2-digit', month: '2-digit' });
const dayYearFormat = new Intl.DateTimeFormat('uk-UA', {
  timeZone: COLLEGE_TIME_ZONE,
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const timeFormat = new Intl.DateTimeFormat('uk-UA', { timeZone: COLLEGE_TIME_ZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const isoDayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: COLLEGE_TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit' });

function kyivDay(date: Date): string {
  return isoDayFormat.format(date);
}

/** «щойно», «12 хв тому», «3 год тому» — у межах доби; далі «вчора о 18:40», «08.12 о 09:15», «08.12.2025». */
export function whenText(iso: string, now: Date): string {
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  const minutes = Math.floor((now.getTime() - at.getTime()) / 60_000);
  if (minutes < 1) return 'щойно';
  if (minutes < 60) return `${minutes} хв тому`;
  const today = kyivDay(now);
  const day = kyivDay(at);
  if (day === today && minutes < 24 * 60) return `${Math.floor(minutes / 60)} год тому`;
  const yesterday = kyivDay(new Date(now.getTime() - 24 * 60 * 60_000));
  if (day === yesterday) return `вчора о ${timeFormat.format(at)}`;
  if (day.slice(0, 4) === today.slice(0, 4)) return `${dayFormat.format(at)} о ${timeFormat.format(at)}`;
  return dayYearFormat.format(at);
}

/** Поки «онлайн»: остання дія не давніша за 5 хв. */
export function isActiveNow(lastActiveAt: string, now: Date): boolean {
  const at = new Date(lastActiveAt).getTime();
  return !Number.isNaN(at) && now.getTime() - at < 5 * 60_000;
}

/**
 * Чесне пояснення: завершена сесія вже не продовжить вхід, але виданий токен діє до кінця свого строку.
 * 900 → «до 15 хвилин»; невідомий строк — без числа.
 */
export function tokenTtlText(seconds: number | null | undefined): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) {
    return 'Відкриті вкладки на тих пристроях ще кілька хвилин працюватимуть, доки не закінчиться їхній токен входу.';
  }
  const minutes = Math.max(1, Math.ceil(seconds / 60));
  return `Відкриті вкладки на тих пристроях ще до ${minutes} ${minutesWord(minutes)} працюватимуть, доки не закінчиться їхній токен входу; продовжити його вони вже не зможуть.`;
}

function minutesWord(count: number): string {
  // «до N хвилин» — родовий відмінок: до 1 хвилини, до 2/5/15 хвилин
  return count === 1 ? 'хвилини' : 'хвилин';
}

export function sessionsCountText(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word = mod10 === 1 && mod100 !== 11 ? 'сесію' : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'сесії' : 'сесій';
  return `${count} ${word}`;
}
