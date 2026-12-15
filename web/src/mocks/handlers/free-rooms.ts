/**
 * GET /api/public/rooms/free?date=&pair= (CONTRACTS §1): вільні аудиторії на парі з урахуванням опублікованих змін.
 * Без дати — «сьогодні» мок-сервера (зі зсувом стенда), без пари — поточна чи наступна; гостю давніший за тиждень
 * `publicHistoryFrom` день — 404 `history-not-public`, як у розкладу.
 */
import { http, HttpResponse } from 'msw';
import type { Weekday } from '@/api/types';
import { compareIsoDates, isIsoDate, isoWeekday, kyivClock, startOfWeek } from '@/lib/date';
import { bellSlots, isStudyDay, lessonsOn, ROOMS, toPublicRoom } from '../fixtures';
import { defaultFreeRoomsPair, freeRoomsAt } from '../fixtures/free-rooms';
import { apiPath, badRequest } from '../kit';
import { periods } from './calendar';
import { historyNotPublic, isStaffRequest, mockPublicHistoryFrom, publicMetaNow } from './meta';
import { publicOverlay } from './public';

export const handlers = [
  http.get(apiPath('/public/rooms/free'), ({ request }) => {
    const url = new URL(request.url);
    const rawDate = url.searchParams.get('date');
    const rawPair = url.searchParams.get('pair');
    if (rawDate !== null && !isIsoDate(rawDate)) {
      return badRequest('Значення параметра «date» має неправильний формат.', [
        { field: 'date', message: 'Очікується дата у форматі РРРР-ММ-ДД' },
      ]);
    }
    const pairNumber = rawPair === null ? null : Number(rawPair);
    if (pairNumber !== null && !(Number.isInteger(pairNumber) && pairNumber >= 1 && pairNumber <= 8)) {
      return badRequest('Перевірте виділені поля.', [{ field: 'pair', message: 'Пара від 1 до 8' }]);
    }
    const historyFrom = mockPublicHistoryFrom();
    if (rawDate !== null && !isStaffRequest(request) && compareIsoDates(rawDate, startOfWeek(historyFrom)) < 0) {
      return historyNotPublic(historyFrom);
    }
    const meta = publicMetaNow();
    const now = new Date(meta.now ?? Date.now());
    const date = rawDate ?? meta.today;
    const weekday = isoWeekday(date);
    const slots = weekday <= 5 ? bellSlots(weekday as Weekday) : [];
    const minutes = date === meta.today ? kyivClock(now).minutes : null;
    const pair = pairNumber ?? defaultFreeRoomsPair(slots, minutes);
    return HttpResponse.json(
      freeRoomsAt({
        date,
        pair,
        studyDay: isStudyDay(date),
        slots,
        lessons: lessonsOn(date, { overlay: publicOverlay(now), periods: periods.all() }),
        rooms: ROOMS.filter((room) => room.active).map(toPublicRoom),
      }),
    );
  }),
];
