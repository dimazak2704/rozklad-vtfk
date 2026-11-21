import type { QueryClient } from '@tanstack/react-query';
import type { UserManager } from 'oidc-client-ts';
import { meProfileQuery } from '@/api/me';
import { publicMetaQuery } from '@/api/meta';

/**
 * Запити, які стартують разом із застосунком, ще до того, як завантажився код сторінки
 * (docs/diploma/PERFORMANCE.md). Без цього сторінка спершу чекала свою частину коду, потім meta (семестр,
 * тиждень, переведений час стенда), і лише тоді — власні дані: три кола до сервера одне за одним. Тепер
 * meta (і профіль там, де він потрібен) уже в дорозі, поки браузер вантажить код сторінки.
 *
 * Ключі й запити — ті самі, що в `usePublicMeta` і `useMe`: сторінка бере готову відповідь з кешу.
 * Помилку попереднього запиту сторінка не бачить окремо: запит у стані помилки повторюється, щойно його
 * використає компонент (так працює `retryOnMount` TanStack Query).
 */

/** Сторінки, яким потрібен профіль `/api/me` (мій день, відсутності, побажання, сповіщення, кабінет студента). */
export function needsProfile(pathname: string): boolean {
  if (pathname === '/me/journal' || pathname.startsWith('/me/journal/')) return false;
  return /^\/(me|s)(\/|$)/.test(pathname);
}

export interface BootPrefetchDeps {
  client: QueryClient;
  manager: Pick<UserManager, 'getUser'>;
  pathname: string;
}

/** Запускає попередні запити й не чекає на них; повертає проміс лише для тестів. */
export async function startBootQueries({ client, manager, pathname }: BootPrefetchDeps): Promise<void> {
  const meta = client.prefetchQuery(publicMetaQuery());
  if (!needsProfile(pathname)) {
    await meta;
    return;
  }
  // лише з живим токеном: прострочений спершу оновлює вхід (iframe), і цим краще займеться сама сторінка
  const user = await manager.getUser().catch(() => null);
  const profile = user && !user.expired ? client.prefetchQuery(meProfileQuery()) : Promise.resolve();
  await Promise.all([meta, profile]);
}
