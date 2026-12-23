import type { IsoDate, IsoInstant, Nullable, OrderKind, OrderRowType, OrderStatus, Uuid } from './common';

// ───────────────────────── 2. Admin: розпорядження ─────────────────────────

/** Рядок списку GET /api/admin/orders (Page) */
export interface OrderSummaryDto {
  id: Uuid;
  number: Nullable<number>;
  date: IsoDate;
  kind: OrderKind;
  status: OrderStatus;
  itemCount: number;
  publishedAt: Nullable<IsoInstant>;
  /** Імпортоване паперове розпорядження: без файлів DOCX/PDF/PNG. */
  imported: boolean;
  /** Коли розпорядження востаннє виправили під тим самим номером; null — не виправляли. */
  correctedAt: Nullable<IsoInstant>;
}

export interface OrderItemDto {
  id: Uuid;
  groupCode: string;
  pairLabel: string;
  rowType: OrderRowType;
  fromDiscipline: Nullable<string>;
  fromTeacher: Nullable<string>;
  reasonText: Nullable<string>;
  toDiscipline: Nullable<string>;
  toTeacher: Nullable<string>;
  roomText: Nullable<string>;
  changeId: Nullable<Uuid>;
}

export interface OrderDto {
  id: Uuid;
  number: Nullable<number>;
  date: IsoDate;
  kind: OrderKind;
  parentId: Nullable<Uuid>;
  status: OrderStatus;
  /**
   * «РОЗПОРЯДЖЕННЯ» (чернетка), «РОЗПОРЯДЖЕННЯ №35», «ДОПОВНЕННЯ до розпорядження №35» (власний номер — `number`);
   * у чернетці виправлення — заголовок розпорядження, яке виправляють («РОЗПОРЯДЖЕННЯ №35»).
   */
  title: string;
  weekdayLabel: string;
  parityLabel: string;
  items: OrderItemDto[];
  roomChanges: OrderItemDto[];
  notes: string[];
  signatoryPosition: string;
  signatoryName: string;
  /** Адитивні поля core: рядок під заголовком («По коледжу про деякі зміни в розкладі занять»). */
  subtitle: string;
  /** «На 19 жовтня 2026 р.» */
  dateLabel: string;
  publishedAt: Nullable<IsoInstant>;
  publishedBy: Nullable<string>;
  version: number;
  /** Імпортоване паперове розпорядження (лише текст): файлів DOCX/PDF/PNG немає. */
  imported: boolean;
  /** 1 — перша публікація; кожне опубліковане виправлення під тим самим номером додає 1. */
  revision: number;
  /** Коли й хто востаннє виправив розпорядження; null — не виправляли. */
  correctedAt: Nullable<IsoInstant>;
  correctedBy: Nullable<string>;
}

/** Рядок попередньої версії: як його тоді надрукували; `id` — null, бо такого рядка в розпорядженні вже немає. */
export type PrintedOrderItem = Omit<OrderItemDto, 'id'> & { id: Nullable<Uuid> };

/** GET /api/admin/orders/{id}/revisions — попередні версії виправленого розпорядження, найновіша першою. */
export interface OrderRevisionDto {
  revision: number;
  title: string;
  items: PrintedOrderItem[];
  roomChanges: PrintedOrderItem[];
  notes: string[];
  signatoryPosition: Nullable<string>;
  signatoryName: Nullable<string>;
  /** Коли ця версія вийшла (перша публікація чи попереднє виправлення) і хто її опублікував. */
  publishedAt: IsoInstant;
  publishedBy: Nullable<string>;
  /** Коли й хто замінив її виправленням. */
  replacedAt: IsoInstant;
  replacedBy: Nullable<string>;
}

/** GET /api/admin/orders/numbering?semesterId — наступний номер = max(останній + 1, перший). */
export interface OrderNumberingDto {
  semesterId: Uuid;
  firstNumber: number;
  lastNumber: Nullable<number>;
  nextNumber: number;
}

export interface UpdateOrderNotesRequest {
  notes: string[];
  /** `version` чернетки, яку редагував диспетчер: застаріла → 409 `stale-data` (примітки друкуються в розпорядженні). */
  version: number;
}
