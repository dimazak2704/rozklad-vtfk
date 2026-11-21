/**
 * Запити, потрібні оболонці застосунку (шапка, пошук, «зараз»). Сторінкові області —
 * у власних файлах src/api/<область>.ts (див. src/api/README.md).
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { usePublicViewer } from '@/auth/usePublicViewer';
import { syncClock } from '@/lib/clock';
import { isIsoDate } from '@/lib/date';
import { api, buildUrl } from './client';
import { qk } from './queryKeys';
import { isSavedCopy } from './saved-copy';
import type { BellsDto, IsoDate, PublicMetaDto, SearchResultDto } from './types';

/**
 * Запит meta, що заодно звіряє годинник застосунку з сервером (lib/clock: переведений час стенда).
 * Збережена копія Service Worker годинник не чіпає: її `now` — з минулого.
 */
export async function fetchPublicMeta(signal?: AbortSignal): Promise<PublicMetaDto> {
  const sentAt = Date.now();
  const meta = await api.get<PublicMetaDto>('/public/meta', undefined, { signal, auth: false });
  if (!isSavedCopy(buildUrl('/public/meta'))) syncClock(meta, sentAt, Date.now());
  return meta;
}

/** GET /api/public/meta — семестр, тиждень, чисельник/знаменник, поточна пара. */
export function usePublicMeta() {
  return useQuery({
    ...publicMetaQuery(),
    refetchInterval: 5 * 60_000,
    // у шапці: одна повторна спроба, щоб недоступний сервер не тримав силует довго
    retry: 1,
  });
}

/** Ключ, запит і свіжість meta: спільні для `usePublicMeta` і попереднього запиту під час старту (app/bootPrefetch). */
export function publicMetaQuery() {
  return {
    queryKey: qk.public.meta(),
    queryFn: ({ signal }: { signal: AbortSignal }) => fetchPublicMeta(signal),
    staleTime: 60_000,
  };
}

/**
 * З якої дати гість бачить заміни й розпорядження (`publicHistoryFrom` у meta; розклад — з понеділка того
 * тижня). `null` — обмежень немає: увійшов персонал, вхід ще визначається, meta не завантажилась або старіший
 * core поля не віддає. Межу на сторінках лише підказують — остаточно вирішує сервер (404 `history-not-public`).
 */
export function usePublicHistoryFrom(): IsoDate | null {
  const viewer = usePublicViewer();
  const from = usePublicMeta().data?.publicHistoryFrom;
  return viewer === 'guest' && isIsoDate(from) ? from : null;
}

/** GET /api/public/search — нечіткий пошук груп, викладачів, аудиторій. */
export function usePublicSearch(query: string, limit = 10) {
  const term = query.trim();
  return useQuery({
    queryKey: qk.public.search(term),
    queryFn: ({ signal }) =>
      api.get<SearchResultDto[]>('/public/search', { q: term, limit }, { signal, auth: false }),
    enabled: term.length > 0,
    staleTime: 60_000,
    placeholderData: keepPreviousData,
    retry: false,
  });
}

/** GET /api/public/bells?date= — дзвінки на конкретну дату (профіль, що діє). */
export function useBells(date: IsoDate | null | undefined) {
  return useQuery({
    queryKey: qk.public.bells(date ?? undefined),
    queryFn: ({ signal }) => api.get<BellsDto>('/public/bells', { date }, { signal, auth: false }),
    enabled: Boolean(date),
    staleTime: 60 * 60_000,
  });
}
