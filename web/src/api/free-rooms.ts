/**
 * «Вільні аудиторії»: GET /api/public/rooms/free?date=&pair= (CONTRACTS §1). Зайнятість — це розклад аудиторій із
 * замінами, тож межа архіву та сама, що в розкладу: гість — з понеділка тижня `publicHistoryFrom`, персонал питає з
 * токеном і бачить усе. Хто питає, записано в ключ (як у розкладу й замін).
 */
import { keepPreviousData, queryOptions, useQueries, useQuery, type UseQueryResult } from '@tanstack/react-query';
import { useMemo } from 'react';
import { usePublicViewer, type PublicViewer } from '@/auth/usePublicViewer';
import { api } from './client';
import { qk } from './queryKeys';
import type { FreeRoomsDto, IsoDate, Uuid } from './types';

function freeRoomsQuery(date: IsoDate | null, pair: number | null, viewer: PublicViewer | null) {
  return queryOptions({
    queryKey: qk.public.freeRooms(date, pair, viewer ?? 'guest'),
    queryFn: ({ signal }) =>
      api.get<FreeRoomsDto>(
        '/public/rooms/free',
        { date: date ?? undefined, pair: pair ?? undefined },
        { signal, auth: viewer === 'staff' ? 'required' : false },
      ),
    enabled: viewer !== null,
    // зайнятість змінюють опубліковані розпорядження: раз на хвилину звіряємося
    refetchInterval: 60_000,
  });
}

/** Без дати чи пари сервер бере сьогодні й поточну (або наступну) пару. */
export function useFreeRooms(date: IsoDate | null, pair: number | null) {
  return useQuery({
    ...freeRoomsQuery(date, pair, usePublicViewer()),
    // поки вантажиться інша пара чи дата, лишаємо попередній список — сторінка не блимає силуетом
    placeholderData: keepPreviousData,
  });
}

/** Аудиторії, вільні на кожній із пар; null — хоч одна відповідь ще не прийшла чи не прийде. */
function freeOnAll(results: ReadonlyArray<Pick<UseQueryResult<FreeRoomsDto>, 'data'>>): Uuid[] | null {
  const lists: Uuid[][] = [];
  for (const { data } of results) {
    if (!data) return null;
    lists.push(data.rooms.map((room) => room.id));
  }
  const [first, ...rest] = lists;
  return first ? first.filter((id) => rest.every((list) => list.includes(id))) : null;
}

/**
 * Які аудиторії вільні на всіх цих парах за опублікованим розкладом; null — ще не знаємо (пар не обрано, відповідь у
 * дорозі чи впала). Рішень, яких ще не опубліковано, список не бачить: остаточно вирішує сервер.
 */
export function useFreeRoomIds(date: IsoDate | null, pairs: readonly number[]): ReadonlySet<Uuid> | null {
  const viewer = usePublicViewer();
  const ids = useQueries({ queries: date ? pairs.map((pair) => freeRoomsQuery(date, pair, viewer)) : [], combine: freeOnAll });
  return useMemo(() => ids && new Set(ids), [ids]);
}
