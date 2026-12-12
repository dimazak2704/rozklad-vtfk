/**
 * Центр сповіщень (P-04): чиста логіка дзвіночка, панелі й сторінки «Вхідні» — куди веде «Відкрити всі» для
 * кожної ролі, як підписати лічильник, час сповіщення і групи за днями. Без React, тож усе перевіряється юніт-тестами.
 */
import type { InboxItemDto } from '@/api/inbox';
import type { IsoDate, Role } from '@/api/types';
import { formatDayMonth, formatInstantTime, formatWeekdayDate, relativeDayLabel, todayInKyiv } from '@/lib/date';
import { plural } from '@/lib/labels';

/** Маршрути сторінки «Вхідні» в реєстрі (inbox.routes.ts): за ними нижня панель знає, де ставити позначку. */
export const INBOX_ROUTE_IDS: ReadonlySet<string> = new Set(['me-inbox', 's-inbox']);

/** Сторінка «Вхідні» для ролей людини: студенту — у кабінеті студента, персоналу — у кабінеті викладача. */
export function inboxPathFor(roles: readonly Role[]): string | null {
  if (roles.includes('STUDENT')) return '/s/inbox';
  if (roles.includes('TEACHER') || roles.includes('ADMIN')) return '/me/inbox';
  return null;
}

/** «Що надсилати» — налаштування сповіщень тієї самої ролі. */
export function notificationSettingsPathFor(roles: readonly Role[]): string | null {
  if (roles.includes('STUDENT')) return '/s/notifications';
  if (roles.includes('TEACHER') || roles.includes('ADMIN')) return '/me/notifications';
  return null;
}

/** Лічильник на дзвіночку: до 9 — число, далі «9+», щоб кружок не розростався. */
export function unreadBadgeText(unread: number): string {
  return unread > 9 ? '9+' : String(unread);
}

const UNREAD_FORMS = ['непрочитане', 'непрочитані', 'непрочитаних'] as const;

/** «3 непрочитаних»; нуль словами не показуємо (DESIGN §7) — тоді `null`. */
export function unreadSentence(unread: number): string | null {
  if (!Number.isFinite(unread) || unread <= 0) return null;
  return `${unread} ${plural(unread, UNREAD_FORMS)}`;
}

/** Підпис кнопки-дзвіночка для читача екрана й підказки: «Сповіщення, 2 непрочитані». */
export function bellLabel(unread: number): string {
  const sentence = unreadSentence(unread);
  return sentence ? `Сповіщення, ${sentence}` : 'Сповіщення';
}

/** Календарний день сповіщення в Києві. */
export function inboxDay(item: Pick<InboxItemDto, 'createdAt'>): IsoDate {
  return todayInKyiv(new Date(item.createdAt));
}

/**
 * Коли прийшло, коротко, для рядка в панелі: сьогодні — лише час («09:40»), вчора — «вчора, 09:40»,
 * раніше — «18 листопада».
 */
export function inboxTimeLabel(instant: string, today: IsoDate): string {
  const day = todayInKyiv(new Date(instant));
  const relative = relativeDayLabel(day, today);
  if (relative === 'Сьогодні') return formatInstantTime(instant);
  if (relative === 'Вчора') return `вчора, ${formatInstantTime(instant)}`;
  return formatDayMonth(day);
}

export interface InboxDayGroup {
  day: IsoDate;
  /** «Сьогодні», «Вчора» або «Середа, 18 листопада». */
  title: string;
  items: InboxItemDto[];
}

/** Групи «новіші спершу» за днями для сторінки «Вхідні» (порядок усередині — як прийшов із сервера). */
export function groupInboxByDay(items: readonly InboxItemDto[], today: IsoDate): InboxDayGroup[] {
  const groups: InboxDayGroup[] = [];
  for (const item of items) {
    const day = inboxDay(item);
    const last = groups.at(-1);
    if (last && last.day === day) {
      last.items.push(item);
      continue;
    }
    const relative = relativeDayLabel(day, today);
    groups.push({
      day,
      title: relative === 'Сьогодні' || relative === 'Вчора' ? relative : formatWeekdayDate(day),
      items: [item],
    });
  }
  return groups;
}

/**
 * Які сповіщення нові з моменту першого показу списку. Перший знімок — «відомі» (без підсвічування). Список іде
 * «новіші спершу», тож свіжі — лише невідомі id перед першим уже відомим (прийшли згори). Невідомі id після нього —
 * старіша сторінка («Показати старіші»): їх запам'ятовуємо, але не підсвічуємо. Повертає новий стан або той самий
 * об'єкт, якщо нічого не змінилося.
 */
export interface FreshState {
  known: ReadonlySet<string> | null;
  fresh: ReadonlySet<string>;
}

export const EMPTY_FRESH: FreshState = { known: null, fresh: new Set() };

export function nextFreshState(state: FreshState, ids: readonly string[] | undefined): FreshState {
  if (!ids) return state;
  if (state.known === null) return { known: new Set(ids), fresh: state.fresh };
  const known = state.known;
  const unseen = ids.filter((id) => !known.has(id));
  if (unseen.length === 0) return state;
  const firstKnown = ids.findIndex((id) => known.has(id));
  const arrived = firstKnown < 0 ? unseen : ids.slice(0, firstKnown).filter((id) => !known.has(id));
  return {
    known: new Set([...known, ...unseen]),
    fresh: arrived.length === 0 ? state.fresh : new Set([...state.fresh, ...arrived]),
  };
}
