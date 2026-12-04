import type { QueryClient } from '@tanstack/react-query';
import { hasStoredSession } from '@/auth/session';
import { isIsoDate } from '@/lib/date';
import { bootPrefetchReady, peekPrefetched, prefetchedUrls } from './boot-prefetch';
import { API_BASE } from './client';
import { bellsQuery } from './meta';
import {
  bellProfilesQuery,
  publicChangesQuery,
  publicGroupsQuery,
  publicRoomsQuery,
  publicScheduleQuery,
  publicTeachersQuery,
} from './public';
import type { EntityType } from './types';

const OWNER: Record<string, EntityType> = { group: 'GROUP', teacher: 'TEACHER', room: 'ROOM' };
const CATALOG: Record<string, () => { queryKey: readonly unknown[] }> = {
  '/public/groups': publicGroupsQuery,
  '/public/teachers': publicTeachersQuery,
  '/public/rooms': publicRoomsQuery,
};

type WarmQuery = Parameters<QueryClient['prefetchQuery']>[0];

/**
 * Запит застосунку, якому відповідає адреса запиту наперед зі старту (index.html), — з тим самим ключем і
 * функцією, що й у хука сторінки. Розклад і заміни — лише гостя: персонал питає їх з токеном. `null` — адреса
 * незнайома (її забере той, хто питає її сам) або це meta (її бере `prefetchPublicMeta`).
 */
export function queryForPrefetchedUrl(url: string, guest: boolean = !hasStoredSession()): WarmQuery | null {
  if (!url.startsWith(`${API_BASE}/`)) return null;
  const parsed = new URL(url.slice(API_BASE.length), 'https://boot.invalid');
  const path = parsed.pathname;
  const date = parsed.searchParams.get('date');
  const catalog = CATALOG[path];
  if (catalog && parsed.search === '') return catalog();
  if (path === '/public/bells') {
    if (parsed.search === '') return bellProfilesQuery() as WarmQuery;
    return isIsoDate(date) ? (bellsQuery(date) as WarmQuery) : null;
  }
  if (!guest) return null;
  if (path === '/public/changes') return isIsoDate(date) ? (publicChangesQuery(date, 'guest') as WarmQuery) : null;
  const schedule = /^\/public\/schedule\/(group|teacher|room)\/([^/]+)$/.exec(path);
  const from = parsed.searchParams.get('from');
  const to = parsed.searchParams.get('to');
  if (schedule?.[1] && schedule[2] && isIsoDate(from) && isIsoDate(to)) {
    const owner = OWNER[schedule[1]];
    if (!owner) return null;
    return publicScheduleQuery(owner, decodeURIComponent(schedule[2]), from, to, 'guest') as WarmQuery;
  }
  return null;
}

/**
 * Кладе в кеш запитів відповіді, які вбудований скрипт старту вже запитав (довідники, дзвінки, розклад, заміни),
 * до першого рендеру. Тоді перша сторінка будується одразу з даними — частинами, не тримаючи потік, — а не
 * перебудовується цілком (синхронно, одним довгим завданням), коли відповіді приходять одна за одною.
 * Кладемо лише успішні відповіді. Помилку (404 архіву чи невідомого id, збій мережі) лишаємо хуку сторінки: він
 * забере її сам. Розігрітий запит з помилкою хук при монтуванні запитав би вдруге — і та сама 404 йшла б двічі.
 */
export async function warmBootQueries(client: QueryClient): Promise<void> {
  await bootPrefetchReady();
  const tasks = prefetchedUrls().map(async (url) => {
    const query = queryForPrefetchedUrl(url);
    if (!query) return;
    const response = await peekPrefetched(url)?.response.catch(() => undefined);
    if (response?.ok) await client.prefetchQuery(query);
  });
  await Promise.all(tasks);
}
