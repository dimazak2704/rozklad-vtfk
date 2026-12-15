import { describe, expect, it } from 'vitest';
import type { FreeRoomDto } from '@/api/types';
import { freeCountLabel, groupByBuilding, NO_BUILDING, pairLabel, placesLabel, readFreeRoomsParams, roomDetails, roomTitle } from './free-rooms';

const room = (over: Partial<FreeRoomDto>): FreeRoomDto => ({
  id: over.name ?? 'id',
  name: '304',
  type: 'CLASSROOM',
  capacity: null,
  building: null,
  maxParallel: 1,
  freePlaces: 1,
  ...over,
});

describe('вільні аудиторії: підписи й групування', () => {
  it('групує за корпусами в порядку сервера, без корпусу — окремою групою', () => {
    const groups = groupByBuilding([
      room({ name: '101', building: 'Корпус 1' }),
      room({ name: '102', building: 'Корпус 1' }),
      room({ name: '201', building: 'Корпус 2' }),
      room({ name: 'с.з.', building: null }),
    ]);
    expect(groups.map((g) => [g.label, g.rooms.map((r) => r.name)])).toEqual([
      ['Корпус 1', ['101', '102']],
      ['Корпус 2', ['201']],
      [NO_BUILDING, ['с.з.']],
    ]);
  });

  it('назва, тип і місткість: номер — «Аудиторія», зал — тип із назвою; місця з відмінком', () => {
    expect(roomTitle({ name: '304', type: 'CLASSROOM' })).toBe('Аудиторія 304');
    expect(roomTitle({ name: 'с.з.', type: 'GYM' })).toBe('Спортзал (с.з.)');
    expect(roomDetails({ type: 'CLASSROOM', capacity: null })).toBeNull();
    expect(roomDetails({ type: 'COMPUTER_LAB', capacity: 30 })).toBe('Компʼютерний клас · 30 місць');
    expect(roomDetails({ type: 'CLASSROOM', capacity: 22 })).toBe('22 місця');
  });

  it('зал на кілька груп показує вільні місця для груп, звичайна аудиторія — ні', () => {
    expect(placesLabel({ maxParallel: 3, freePlaces: 1 })).toBe('вільно місць для груп: 1');
    expect(placesLabel({ maxParallel: 1, freePlaces: 1 })).toBeNull();
  });

  it('пара з часом і без; підсумок з узгодженням', () => {
    expect(pairLabel(2, { pair: 2, startsAt: '09:40', endsAt: '11:00' })).toBe('2 пара, 09:40–11:00');
    expect(pairLabel(7, undefined)).toBe('7 пара');
    expect(freeCountLabel(1)).toBe('Вільна 1 аудиторія');
    expect(freeCountLabel(3)).toBe('Вільно 3 аудиторії');
    expect(freeCountLabel(11)).toBe('Вільно 11 аудиторій');
  });

  it('параметри адреси: хибні дата чи пара відкидаються (тоді беруться типові сервера)', () => {
    expect(readFreeRoomsParams(new URLSearchParams('date=2026-11-18&pair=3'))).toEqual({ date: '2026-11-18', pair: 3 });
    expect(readFreeRoomsParams(new URLSearchParams('date=18.11.2026&pair=9'))).toEqual({ date: null, pair: null });
    expect(readFreeRoomsParams(new URLSearchParams('pair=2.5'))).toEqual({ date: null, pair: null });
    expect(readFreeRoomsParams(new URLSearchParams(''))).toEqual({ date: null, pair: null });
  });
});
