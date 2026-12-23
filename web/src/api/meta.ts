/**
 * Запити, потрібні оболонці застосунку (шапка, пошук, «зараз»). Сторінкові області —
 * у власних файлах src/api/<область>.ts (див. src/api/README.md).
 */
import { keepPreviousData, queryOptions, useQuery, type QueryClient } from '@tanstack/react-query';
import { usePublicViewer } from '@/auth/usePublicViewer';
import { syncClock } from '@/lib/clock';
import { isIsoDate } from '@/lib/date';
import { peekPrefetched } from './boot-prefetch';
import { api, buildUrl } from './client';
import { qk } from './queryKeys';
import { isSavedCopy } from './saved-copy';
import type { BellsDto, IsoDate, PublicMetaDto, SearchResultDto } from './types';

/**
 * Запит meta, що заодно звіряє годинник застосунку з сервером (lib/clock: переведений час стенда).
 * Збережена копія Service Worker годинник не чіпає: її `now` — з минулого.
 */
export async function fetchPublicMeta(signal?: AbortSignal): Promise<PublicMetaDto> {
  const url = buildUrl('/public/meta');
  // запит наперед зі старту (boot-prefetch): серверний `now` відноситься до його часу, а не до цього виклику
  const early = peekPrefetched(url);
  const sentAt = Date.now();
  const meta = await api.get<PublicMetaDto>('/public/meta', undefined, { signal, auth: false });
  const receivedAt = Date.now();
  if (isSavedCopy(url)) return meta;
  // відповідь прийшла на запит наперед (а не на повтор після його збою) — рахуємо за його часом
  if (early?.receivedAt !== undefined) syncClock(meta, early.sentAt, early.receivedAt);
  else syncClock(meta, sentAt, receivedAt);
  return meta;
}

/** Спільні параметри запиту meta: для хука й для запиту наперед під час старту застосунку. */
const publicMetaQuery = queryOptions({
  queryKey: qk.public.meta(),
  queryFn: ({ signal }) => fetchPublicMeta(signal),
  staleTime: 60_000,
  // у шапці: одна повторна спроба, щоб недоступний сервер не тримав силует довго
  retry: 1,
});

/** GET /api/public/meta — семестр, тиждень, чисельник/знаменник, поточна пара. */
export function usePublicMeta() {
  return useQuery({ ...publicMetaQuery, refetchInterval: 5 * 60_000 });
}

/** Поля `features` немає — старіший core, у якому бот був (docs/CONTRACTS.md, public meta). */
const telegramOf = (meta: PublicMetaDto): boolean => meta.features?.telegram ?? true;

/**
 * Чи працює Telegram-бот на цьому сервері (`features.telegram` у meta): `undefined`, поки meta вантажиться;
 * `false` — бота немає (у курсовій він вимкнений) або meta не завантажилась; поля немає (старіший core) — `true`.
 * Для сторінок, яким не можна блимнути станом «без бота», поки відповіді ще немає.
 */
export function useTelegramStatus(): boolean | undefined {
  // `select`: перемальовуємо лише тоді, коли змінилося саме це значення, а не кожен `now` у meta
  const query = useQuery({ ...publicMetaQuery, refetchInterval: 5 * 60_000, select: telegramOf });
  if (query.isPending) return undefined;
  return query.data ?? false;
}

/**
 * Чи показувати все, що стосується Telegram-бота (сторінка бота, привʼязка чату, QR, «в Telegram» у текстах).
 * Поки meta вантажиться — `false`: у курсовій бота немає, тож це й найчастіша відповідь.
 */
export function useTelegramEnabled(): boolean {
  return useTelegramStatus() === true;
}

/**
 * Запитує meta одразу під час старту, паралельно з кодом першої сторінки, а не після нього: годинник
 * звіряється до першого малювання, тож на стенді з переведеним часом сторінка не будується двічі
 * (спершу за часом браузера, потім за часом стенда), а meta шапки вже в кеші. Помилку покаже сам хук.
 */
export function prefetchPublicMeta(client: QueryClient): Promise<void> {
  return client.prefetchQuery(publicMetaQuery);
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
    // без інтернету запит має впасти, а не мовчки чекати мережі: інакше поле каже «Нічого не знайшли»
    networkMode: 'offlineFirst',
  });
}

/** GET /api/public/bells?date= — дзвінки на конкретну дату (профіль, що діє). */
export function useBells(date: IsoDate | null | undefined) {
  return useQuery({ ...bellsQuery(date ?? ''), enabled: Boolean(date) });
}

/** Ключ і запит дзвінків на дату: для хука й для запиту зі старту застосунку. */
export function bellsQuery(date: IsoDate) {
  return queryOptions({
    queryKey: qk.public.bells(date || undefined),
    queryFn: ({ signal }) => api.get<BellsDto>('/public/bells', { date }, { signal, auth: false }),
    staleTime: 60 * 60_000,
  });
}
