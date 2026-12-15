import type { IsoDate, IsoTime, Nullable, RoomType, Uuid } from './common';

/** Пара дати за дзвінками (для вибору пари). */
export interface FreeRoomsPairDto {
  pair: number;
  startsAt: IsoTime;
  endsAt: IsoTime;
}

/** Вільна аудиторія: `freePlaces` — скільки ще груп вона прийме на цій парі (звичайна — 1). */
export interface FreeRoomDto {
  id: Uuid;
  name: string;
  type: RoomType;
  capacity: Nullable<number>;
  /** Назва корпусу; null — корпус не вказано. */
  building: Nullable<string>;
  maxParallel: number;
  freePlaces: number;
}

/**
 * GET /api/public/rooms/free?date=&pair= — аудиторії, вільні на парі. `date` і `pair` — ті, що взяв сервер
 * (без параметрів: сьогодні й поточна чи наступна пара); `startsAt`/`endsAt` — null без дзвінків (вихідний);
 * `studyDay: false` — занять немає, вільні всі.
 */
export interface FreeRoomsDto {
  date: IsoDate;
  pair: number;
  startsAt: Nullable<IsoTime>;
  endsAt: Nullable<IsoTime>;
  studyDay: boolean;
  pairs: FreeRoomsPairDto[];
  rooms: FreeRoomDto[];
}
