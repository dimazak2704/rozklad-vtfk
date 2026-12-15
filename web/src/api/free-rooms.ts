/**
 * «Вільні аудиторії»: GET /api/public/rooms/free?date=&pair= (CONTRACTS §1). Зайнятість — це розклад аудиторій із
 * замінами, тож межа архіву та сама, що в розкладу: гість — з понеділка тижня `publicHistoryFrom`, персонал питає з
 * токеном і бачить усе. Хто питає, записано в ключ (як у розкладу й замін).
 */
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { usePublicViewer } from '@/auth/usePublicViewer';
import { api } from './client';
import { qk } from './queryKeys';
import type { FreeRoomsDto, IsoDate } from './types';

/** Без дати чи пари сервер бере сьогодні й поточну (або наступну) пару. */
export function useFreeRooms(date: IsoDate | null, pair: number | null) {
  const viewer = usePublicViewer();
  return useQuery({
    queryKey: qk.public.freeRooms(date, pair, viewer ?? 'guest'),
    queryFn: ({ signal }) =>
      api.get<FreeRoomsDto>(
        '/public/rooms/free',
        { date: date ?? undefined, pair: pair ?? undefined },
        { signal, auth: viewer === 'staff' ? 'required' : false },
      ),
    enabled: viewer !== null,
    // поки вантажиться інша пара чи дата, лишаємо попередній список — сторінка не блимає силуетом
    placeholderData: keepPreviousData,
    // зайнятість змінюють опубліковані розпорядження: раз на хвилину звіряємося
    refetchInterval: 60_000,
  });
}
