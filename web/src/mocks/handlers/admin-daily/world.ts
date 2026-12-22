/**
 * Стан області «щоденна робота диспетчера» в мок-API: відсутності, зміни (заміни) і розпорядження.
 * Зміни зберігаються рівно як ChangeDto core; розпорядження — OrderDto плюс внутрішні поля списку.
 */
import type {
  AbsenceDto,
  ChangeDto,
  ChangeStatus,
  IsoDate,
  IsoInstant,
  OrderDto,
  OrderRevisionDto,
  Uuid,
} from '@/api/types';

/** Зміна — рівно ChangeDto core (усі адитивні поля, зокрема `version`, уже в DTO). */
export type ChangeRecord = ChangeDto;

/**
 * Розпорядження з внутрішніми полями (семестр для нумерації, час створення; `notesEdited` — примітки правив
 * диспетчер, як OrderDocument.notesEdited у core: таке виправлення лишається й без нових змін).
 */
export interface OrderRecord extends OrderDto {
  semesterId: Uuid;
  createdAt: IsoInstant;
  notesEdited?: boolean;
}

export interface World {
  absences: Map<Uuid, AbsenceDto>;
  changes: Map<Uuid, ChangeRecord>;
  orders: Map<Uuid, OrderRecord>;
  /** Попередні версії виправлених розпоряджень (core: order_revision), найновіша першою. */
  revisions: Map<Uuid, OrderRevisionDto[]>;
}

export function emptyWorld(): World {
  return { absences: new Map(), changes: new Map(), orders: new Map(), revisions: new Map() };
}

/** Зміни, що «тримають» пару: чернетка, очікування, підтверджена, внесена в розпорядження. */
export const LIVE_STATUSES: ReadonlySet<ChangeStatus> = new Set<ChangeStatus>([
  'DRAFT',
  'PENDING_CONFIRMATION',
  'CONFIRMED',
  'APPLIED',
]);

/** Відкриті зміни (core: `Change.isOpen`): ще не в розпорядженні й не закінчені. */
export const OPEN_STATUSES: ReadonlySet<ChangeStatus> = new Set<ChangeStatus>(['DRAFT', 'PENDING_CONFIRMATION', 'CONFIRMED']);

/** Хто діє від імені диспетчера в мок-API (демо-обліковий запис сервісу входу, ARCHITECTURE §6). */
export const ADMIN_ACTOR = 'admin';

export function toOrderDto(record: OrderRecord): OrderDto {
  const { semesterId: _semester, createdAt: _created, notesEdited: _edited, ...dto } = record;
  return dto;
}

export function changesOn(world: World, date: IsoDate): ChangeRecord[] {
  return [...world.changes.values()].filter((change) => change.date === date);
}
