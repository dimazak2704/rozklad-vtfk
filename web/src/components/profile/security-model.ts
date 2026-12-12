/**
 * Чисті функції розділу «Безпека»: як назвати пристрій за `User-Agent`, як сказати «коли» людською мовою і як
 * пояснити строк уже виданого токена після «Вийти на інших пристроях».
 */
import type { SignInMethod } from '@/api/account-security';
import { COLLEGE_TIME_ZONE } from '@/lib/date';

export type DeviceKind = 'phone' | 'tablet' | 'computer';

export interface DeviceInfo {
  kind: DeviceKind;
  /** «Chrome у macOS», «Safari на iPhone», «Невідомий браузер». */
  label: string;
}

/** Порядок важливий: Edge і Opera містять «Chrome», Chrome містить «Safari». */
const BROWSERS: ReadonlyArray<[RegExp, string]> = [
  [/EdgiOS|EdgA?\//, 'Edge'],
  [/OPR\/|Opera/, 'Opera'],
  [/SamsungBrowser\//, 'Samsung Internet'],
  [/YaBrowser\//, 'Яндекс Браузер'],
  [/FxiOS|Firefox\//, 'Firefox'],
  [/CriOS|Chrome\//, 'Chrome'],
  [/Safari\//, 'Safari'],
];

function systemOf(ua: string): { name: string | null; kind: DeviceKind } {
  if (/iPad/.test(ua)) return { name: 'iPad', kind: 'tablet' };
  if (/iPhone|iPod/.test(ua)) return { name: 'iPhone', kind: 'phone' };
  if (/Android/.test(ua)) return { name: 'Android', kind: /Mobile/.test(ua) ? 'phone' : 'tablet' };
  if (/Windows/.test(ua)) return { name: 'Windows', kind: 'computer' };
  if (/Mac OS X|Macintosh/.test(ua)) return { name: 'macOS', kind: 'computer' };
  if (/CrOS/.test(ua)) return { name: 'ChromeOS', kind: 'computer' };
  if (/Linux/.test(ua)) return { name: 'Linux', kind: 'computer' };
  return { name: null, kind: 'computer' };
}

/** Назва пристрою для рядка сесії. Деталі версій не потрібні: людина впізнає «Safari на iPhone». */
export function describeDevice(userAgent: string | null | undefined): DeviceInfo {
  const ua = userAgent?.trim() ?? '';
  if (!ua) return { kind: 'computer', label: 'Невідомий пристрій' };
  const browser = BROWSERS.find(([pattern]) => pattern.test(ua))?.[1] ?? null;
  const system = systemOf(ua);
  if (!browser && !system.name) return { kind: system.kind, label: 'Невідомий браузер' };
  if (!browser) return { kind: system.kind, label: `Браузер ${system.kind === 'computer' ? 'у' : 'на'} ${system.name}` };
  if (!system.name) return { kind: system.kind, label: browser };
  // «на iPhone / Android-телефоні», але «у Windows / macOS»
  const preposition = system.kind === 'computer' ? 'у' : 'на';
  return { kind: system.kind, label: `${browser} ${preposition} ${system.name}` };
}

const METHOD_TEXT: Record<SignInMethod, string> = {
  PASSWORD: 'паролем',
  GOOGLE: 'через Google',
  CLAIM: 'за кодом доступу',
};

export function methodText(method: SignInMethod | null | undefined): string | null {
  return method ? METHOD_TEXT[method] : null;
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
