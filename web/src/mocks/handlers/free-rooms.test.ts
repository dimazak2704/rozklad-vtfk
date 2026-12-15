import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import { isApiError } from '@/api/errors';
import type { FreeRoomsDto, LessonView, PublicRoomDto } from '@/api/types';
import { defaultFreeRoomsPair, freeRoomsAt } from '../fixtures/free-rooms';

const SLOTS = [
  { pair: 1, startsAt: '08:30', endsAt: '09:30' },
  { pair: 2, startsAt: '09:40', endsAt: '10:40' },
  { pair: 3, startsAt: '11:00', endsAt: '12:00' },
];

const roomOf = (name: string, building: string | null, maxParallel = 1): PublicRoomDto => ({
  id: `room-${name}`,
  name,
  type: maxParallel > 1 ? 'GYM' : 'CLASSROOM',
  capacity: null,
  building,
  maxParallel,
});

const lessonIn = (room: PublicRoomDto, over: Partial<LessonView> = {}): LessonView =>
  ({ pair: 2, kind: 'REGULAR', online: false, room: { id: room.id, name: room.name, type: room.type }, ...over }) as LessonView;

describe('мок «Вільні аудиторії»: правила', () => {
  it('зайняту виключає, скасоване й дистанційне не займають, зал вільний, поки є місце', () => {
    const lab = roomOf('6', 'Корпус 1');
    const r304 = roomOf('304', 'Корпус 1');
    const r305 = roomOf('305', 'Корпус 2');
    const gym = roomOf('с.з.', null, 3);
    const result = freeRoomsAt({
      date: '2026-11-18',
      pair: 2,
      studyDay: true,
      slots: SLOTS,
      lessons: [
        lessonIn(lab),
        lessonIn(r304, { kind: 'CANCELLED' }),
        lessonIn(r305, { online: true }),
        lessonIn(gym),
        lessonIn(gym),
        lessonIn(lab, { pair: 3 }),
      ],
      rooms: [gym, r305, r304, lab],
    });
    expect(result.rooms.map((r) => [r.name, r.freePlaces])).toEqual([
      ['304', 1],
      ['305', 1],
      ['с.з.', 1],
    ]);
    expect(result).toMatchObject({ startsAt: '09:40', endsAt: '10:40', pairs: SLOTS });
  });

  it('типова пара: поточна, на перерві — наступна, після пар чи іншого дня — перша', () => {
    expect(defaultFreeRoomsPair(SLOTS, 10 * 60)).toBe(2);
    expect(defaultFreeRoomsPair(SLOTS, 10 * 60 + 45)).toBe(3);
    expect(defaultFreeRoomsPair(SLOTS, 18 * 60)).toBe(1);
    expect(defaultFreeRoomsPair(SLOTS, null)).toBe(1);
    expect(defaultFreeRoomsPair([], 600)).toBe(1);
  });
});

describe('мок GET /public/rooms/free', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    // середа, 18.11.2026, 10:00 у Києві
    vi.setSystemTime(new Date('2026-11-18T08:00:00Z'));
  });
  afterEach(() => vi.useRealTimers());

  it('без параметрів — сьогодні й поточна пара, лише активні аудиторії', async () => {
    const result = await api.get<FreeRoomsDto>('/public/rooms/free', undefined, { auth: false });
    expect(result.date).toBe('2026-11-18');
    expect(result.pair).toBe(2);
    expect(result.studyDay).toBe(true);
    expect(result.rooms.length).toBeGreaterThan(0);
    expect(result.rooms.every((r) => r.freePlaces >= 1 && r.freePlaces <= r.maxParallel)).toBe(true);
  });

  it('хибні параметри — 400, давня дата гостю — 404 history-not-public', async () => {
    const status = async (query: Record<string, string>) => {
      try {
        await api.get('/public/rooms/free', query, { auth: false });
        return 200;
      } catch (error) {
        return isApiError(error) ? error.status : -1;
      }
    };
    expect(await status({ pair: '9' })).toBe(400);
    expect(await status({ date: '18.11.2026' })).toBe(400);
    expect(await status({ date: '2026-10-01', pair: '1' })).toBe(404);
  });
});
