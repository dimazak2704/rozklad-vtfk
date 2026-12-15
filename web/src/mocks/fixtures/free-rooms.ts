/**
 * «Вільні аудиторії» для мок-API — так само, як FreeRoomQueryService у core: аудиторію займає заняття дати й пари,
 * що не скасоване (опублікована зміна) і не дистанційне; зал на кілька груп вільний, поки груп менше за
 * `maxParallel`; неактивних аудиторій немає. Порядок — за корпусом (без корпусу наприкінці), далі за назвою.
 */
import type { BellSlotDto, FreeRoomsDto, IsoDate, LessonView, PublicRoomDto } from '@/api/types';

const UK_NATURAL = new Intl.Collator('uk', { numeric: true });

function compareBuildings(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return UK_NATURAL.compare(a, b);
}

/** Пара за дзвінками, що ще не скінчилась о `minutes` (поточна чи наступна); інакше — перша, без дзвінків — 1. */
export function defaultFreeRoomsPair(slots: readonly BellSlotDto[], minutes: number | null): number {
  const toMinutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
  const sorted = [...slots].sort((a, b) => toMinutes(a.startsAt) - toMinutes(b.startsAt));
  const open = minutes === null ? undefined : sorted.find((slot) => toMinutes(slot.endsAt) > minutes);
  return open?.pair ?? sorted[0]?.pair ?? 1;
}

export function freeRoomsAt(input: {
  date: IsoDate;
  pair: number;
  studyDay: boolean;
  slots: readonly BellSlotDto[];
  lessons: readonly LessonView[];
  rooms: readonly PublicRoomDto[];
}): FreeRoomsDto {
  const occupied = new Map<string, number>();
  for (const lesson of input.lessons) {
    if (lesson.pair !== input.pair || lesson.kind === 'CANCELLED' || lesson.online || !lesson.room) continue;
    occupied.set(lesson.room.id, (occupied.get(lesson.room.id) ?? 0) + 1);
  }
  const slot = input.slots.find((s) => s.pair === input.pair);
  return {
    date: input.date,
    pair: input.pair,
    startsAt: slot?.startsAt ?? null,
    endsAt: slot?.endsAt ?? null,
    studyDay: input.studyDay,
    pairs: input.slots.map(({ pair, startsAt, endsAt }) => ({ pair, startsAt, endsAt })),
    rooms: input.rooms
      .map((room) => ({ room, taken: occupied.get(room.id) ?? 0 }))
      .filter(({ room, taken }) => taken < room.maxParallel)
      .sort((a, b) => compareBuildings(a.room.building, b.room.building) || UK_NATURAL.compare(a.room.name, b.room.name))
      .map(({ room, taken }) => ({ ...room, freePlaces: room.maxParallel - taken })),
  };
}
