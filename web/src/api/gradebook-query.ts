/**
 * Читання журналу цілком — ключ, запит і правило «старіша ревізія не замінює новішу» — окремо від решти
 * api/gradebook.ts, щоб старт сторінки журналу міг почати читання разом із кодом сторінки (крихітний модуль,
 * без хуків і мутацій; docs/diploma/PERFORMANCE.md §5).
 */
import { queryOptions, replaceEqualDeep, type QueryClient } from '@tanstack/react-query';
import { api } from './client';
import { qk } from './queryKeys';
import type { GradebookDto, Uuid } from './types';

const base = (id: Uuid) => `/me/journal/gradebooks/${id}`;

/**
 * Знімок зі старішою ревізією, ніж у кеші, не замінює кеш: читання, що почалося до запису клітинки, не має
 * повернути на екран старі оцінки й версії (§11.4: ревізія лише росте).
 */
export function keepNewerGradebook(previous: unknown, next: unknown): unknown {
  const older = (previous as GradebookDto | undefined)?.revision;
  const incoming = (next as GradebookDto | undefined)?.revision;
  if (typeof older === 'number' && typeof incoming === 'number' && incoming < older) return previous;
  return replaceEqualDeep(previous, next);
}

/**
 * Запит журналу цілком (ключ і функція) — спільний для сторінки й попереднього завантаження: сторінка бере
 * готову відповідь з кешу, якщо читання почалося ще під час наведення на посилання чи разом із кодом сторінки.
 */
export function gradebookQuery(id: Uuid) {
  return queryOptions({
    queryKey: qk.gradebook.detail(id),
    queryFn: ({ signal }) => api.get<GradebookDto>(base(id), undefined, { signal }),
    structuralSharing: keepNewerGradebook,
  });
}

/** Скільки свіжим вважати журнал, прочитаний наперед: перехід за мить по тому бере його без нового запиту. */
export const GRADEBOOK_PREFETCH_STALE_MS = 30_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Id журналу з адреси сторінки журналу (`/me/journal/<id>`); друк, налаштування й список — null. */
export function gradebookIdFromPath(pathname: string): Uuid | null {
  const match = /^\/me\/journal\/([^/]+)\/?$/.exec(pathname);
  const id = match?.[1];
  return id && UUID.test(id) ? id : null;
}

/** Почати читання журналу наперед (повторний виклик не дублює запит, свіжий кеш не перечитується). */
export function prefetchGradebook(client: QueryClient, id: Uuid): Promise<void> {
  return client.prefetchQuery({ ...gradebookQuery(id), staleTime: GRADEBOOK_PREFETCH_STALE_MS });
}

/**
 * Старт сторінки журналу: якщо адреса — журнал, читання починається зараз, паралельно з кодом сторінки, а не після
 * нього. Помилку покаже сама сторінка (запит у стані помилки вона повторить).
 */
export function warmGradebookAt(client: QueryClient, pathname: string): void {
  const id = gradebookIdFromPath(pathname);
  if (id) void prefetchGradebook(client, id);
}
