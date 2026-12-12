import type { QueryClient } from '@tanstack/react-query';
import { meProfileQuery } from '@/api/me';

/**
 * Профіль `/api/me` наперед, разом із кодом сторінки кабінету (docs/diploma/PERFORMANCE.md). Meta і дані
 * публічних сторінок бере старт застосунку (`prefetchPublicMeta`, `warmBootQueries` у main.tsx); кабінету
 * викладача й студента ще потрібен профіль, і без цього він ішов би третім колом до сервера, після коду
 * сторінки й meta.
 *
 * Ключ і запит — ті самі, що в `useMe`: сторінка бере готову відповідь з кешу. Помилку попереднього запиту
 * сторінка не бачить окремо: запит у стані помилки повторюється, щойно його використає компонент
 * (так працює `retryOnMount` TanStack Query).
 */

/** Сторінки, яким потрібен профіль `/api/me` (мій день, відсутності, побажання, сповіщення, кабінет студента). */
export function needsProfile(pathname: string): boolean {
  if (pathname === '/me/journal' || pathname.startsWith('/me/journal/')) return false;
  return /^\/(me|s)(\/|$)/.test(pathname);
}

export interface BootProfileDeps {
  client: QueryClient;
  pathname: string;
  /** Користувач зі сховища входу; модуль входу вантажиться лише тоді, коли в вкладці є сесія. */
  getUser: () => Promise<{ expired?: boolean } | null>;
}

/** Запускає запит профілю, якщо він потрібен; помилок назовні не віддає (їх покаже сторінка). */
export async function prefetchBootProfile({ client, pathname, getUser }: BootProfileDeps): Promise<void> {
  if (!needsProfile(pathname)) return;
  // лише з живим токеном: прострочений спершу оновлює вхід (iframe), і цим краще займеться сама сторінка
  const user = await getUser().catch(() => null);
  if (user && !user.expired) await client.prefetchQuery(meProfileQuery());
}
