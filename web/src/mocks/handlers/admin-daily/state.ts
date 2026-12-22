/**
 * Сховище області: один знімок стану (відсутності, зміни, розпорядження), щоб правила бачили його цілим.
 * Скидається разом з іншими сховищами (resetMockStores) — тоді демо-ранок будується заново від «зараз».
 */
import type { AbsenceDto, ChangeDto, Uuid } from '@/api/types';
import { notFound } from '../../kit';
import { createMockStore } from '../../store';
import { successorOf } from './published-day';
import { assignedTeacherAbsent } from './rules';
import { seedWorld } from './seed';
import type { ChangeRecord, OrderRecord, World } from './world';

const store = createMockStore<World>(() => seedWorld(new Date()));

export function world(): World {
  return store.get();
}

export function getChange(id: Uuid): ChangeRecord {
  const change = world().changes.get(id);
  if (!change) throw notFound(`Зміну з id ${id} не знайдено.`);
  return change;
}

export function saveChange(change: ChangeRecord): ChangeRecord {
  world().changes.set(change.id, change);
  return change;
}

/** Зміна для клієнта: як ChangeDto core — з тим, чи відсутній призначений викладач і чи не змінило її виправлення. */
export function toChangeDto(record: ChangeRecord): ChangeDto {
  return {
    ...record,
    supersededBy: successorOf(world(), record),
    assignedTeacherAbsent: assignedTeacherAbsent(world(), record),
    currentRoom: null,
  };
}

/** Відсутність для клієнта: як AbsenceDto core — з тим, чи є рішення щодо неї в опублікованому розпорядженні. */
export function toAbsenceDto(absence: AbsenceDto): AbsenceDto {
  const published = [...world().changes.values()].some(
    (change) => change.absenceId === absence.id && change.status === 'APPLIED' && change.kind !== 'ROOM_CHANGE',
  );
  return { ...absence, hasPublishedChanges: published };
}

export function getOrder(id: Uuid): OrderRecord {
  const order = world().orders.get(id);
  if (!order) throw notFound(`Розпорядження з id ${id} не знайдено.`);
  return order;
}
