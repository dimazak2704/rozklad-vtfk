/** «Вільні аудиторії»: групування за корпусами, підписи аудиторій і пар, параметри адреси. */
import type { FreeRoomDto, FreeRoomsPairDto, IsoDate } from '@/api/types';
import { isIsoDate } from '@/lib/date';
import { capitalize, countLabel, ROOM_TYPE_LABEL } from '@/lib/labels';

/** Пари 1..8 (DOMAIN §2), коли дзвінків на дату немає. */
export const ALL_PAIRS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8];
export const NO_BUILDING = 'Корпус не вказано';
const ROOM_FORMS_NOM = ['аудиторія', 'аудиторії', 'аудиторій'] as const;
const SEAT_FORMS = ['місце', 'місця', 'місць'] as const;

export interface BuildingGroup {
  /** Ключ і заголовок: назва корпусу або «Корпус не вказано». */
  label: string;
  rooms: FreeRoomDto[];
}

/** Корпуси в порядку сервера (за назвою, без корпусу — наприкінці), аудиторії всередині — як прийшли. */
export function groupByBuilding(rooms: readonly FreeRoomDto[]): BuildingGroup[] {
  const groups = new Map<string, FreeRoomDto[]>();
  for (const room of rooms) {
    const label = room.building?.trim() || NO_BUILDING;
    const list = groups.get(label);
    if (list) list.push(room);
    else groups.set(label, [room]);
  }
  return [...groups].map(([label, list]) => ({ label, rooms: list }));
}

/** «Аудиторія 304», «Спортзал» (с.з.), інші текстові назви — як є з великої. */
export function roomTitle(room: Pick<FreeRoomDto, 'name' | 'type'>): string {
  if (/^\d/.test(room.name)) return `Аудиторія ${room.name}`;
  if (room.type !== 'CLASSROOM' && room.type !== 'OTHER') return `${capitalize(ROOM_TYPE_LABEL[room.type])} (${room.name})`;
  return capitalize(room.name);
}

/** «компʼютерний клас · 30 місць»: тип (крім звичайної аудиторії, бо це видно з назви) і місткість, якщо відома. */
export function roomDetails(room: Pick<FreeRoomDto, 'type' | 'capacity'>): string | null {
  const parts: string[] = [];
  if (room.type !== 'CLASSROOM') parts.push(ROOM_TYPE_LABEL[room.type]);
  if (room.capacity !== null && room.capacity > 0) parts.push(countLabel(room.capacity, SEAT_FORMS));
  return parts.length > 0 ? capitalize(parts.join(' · ')) : null;
}

/** Для залу на кілька груп — скільки ще груп він прийме; для звичайної аудиторії нічого. */
export function placesLabel(room: Pick<FreeRoomDto, 'maxParallel' | 'freePlaces'>): string | null {
  return room.maxParallel > 1 ? `вільно місць для груп: ${room.freePlaces}` : null;
}

/** «2 пара, 09:40–10:40» або «2 пара», якщо дзвінків немає. */
export function pairLabel(pair: number, slot: FreeRoomsPairDto | undefined): string {
  return slot ? `${pair} пара, ${slot.startsAt}–${slot.endsAt}` : `${pair} пара`;
}

/** «Вільно 3 аудиторії» / «Вільна 1 аудиторія». */
export function freeCountLabel(count: number): string {
  const verb = count % 10 === 1 && count % 100 !== 11 ? 'Вільна' : 'Вільно';
  return `${verb} ${countLabel(count, ROOM_FORMS_NOM)}`;
}

/** Параметри адреси `?date=&pair=`: хибні значення відкидаємо (тоді сервер бере типові). */
export function readFreeRoomsParams(params: URLSearchParams): { date: IsoDate | null; pair: number | null } {
  const rawDate = params.get('date');
  const rawPair = Number(params.get('pair'));
  return {
    date: isIsoDate(rawDate) ? rawDate : null,
    pair: Number.isInteger(rawPair) && rawPair >= 1 && rawPair <= 8 ? rawPair : null,
  };
}
