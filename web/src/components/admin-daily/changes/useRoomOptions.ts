import { useMemo } from 'react';
import { useCatalogOptions } from '@/api/catalog';
import { useFreeRoomIds } from '@/api/free-rooms';
import type { IsoDate, Uuid } from '@/api/types';
import type { ComboboxOption } from '@/components/ui';
import { roomLabel } from '@/lib/schedule';

interface RoomOptionsInput {
  enabled?: boolean;
  /** День і пари, на яких потрібна аудиторія; пар не обрано — зайнятості ще не показуємо. */
  date: IsoDate | null;
  pairs: readonly number[];
  /** Аудиторія самої пари: її займає та сама пара, яку змінюємо. */
  ownRoomId?: Uuid | null;
  /** Аудиторія, яку займає сама ця зміна (чи пара, яку вона заміняє): теж не «зайнята». */
  heldRoomId?: Uuid | null;
}

/**
 * Аудиторії для вибору: спершу вільні на всіх обраних парах, решта — з підписом «зайнята». Обрати можна й зайняту:
 * список знає лише опублікований розклад, а вирішує сервер. Поки зайнятість не прийшла (чи не прийде) — звичайний список.
 */
export function useRoomOptions({ enabled = true, date, pairs, ownRoomId, heldRoomId }: RoomOptionsInput) {
  const rooms = useCatalogOptions('rooms', {}, { enabled });
  const free = useFreeRoomIds(enabled ? date : null, pairs);
  const options = useMemo(() => {
    const isBusy = (id: Uuid) => free !== null && id !== ownRoomId && id !== heldRoomId && !free.has(id);
    const note = (id: Uuid) => (id === ownRoomId ? 'аудиторія цієї пари' : isBusy(id) ? 'зайнята' : undefined);
    return (rooms.items ?? [])
      .filter((room) => room.active)
      .map((room): ComboboxOption => ({
        value: room.id,
        label: roomLabel(room.name) ?? room.name,
        keywords: [room.name],
        description: note(room.id),
      }))
      .sort((a, b) => Number(isBusy(a.value)) - Number(isBusy(b.value)));
  }, [rooms.items, free, ownRoomId, heldRoomId]);
  return { options, loading: rooms.isPending };
}
