/**
 * Команди розпоряджень: чернетка на дату, примітки, публікація з номером, архів із пошуком.
 * Публікація вносить у розклад саме ті зміни, що були в чернетці (що бачив диспетчер — те й публікує).
 */
import type { CoreOrderImportResult, OrderDraft } from '@/api/import';
import type { Conflict, OrderItemDto, OrderRevisionDto, OrderStatus, Page, Uuid } from '@/api/types';
import { compareIsoDates, formatNumericDate, isIsoDate, isoWeekday } from '@/lib/date';
import { matchScore } from '@/lib/search';
import { ACTIVE_SEMESTER, findGroupByCode } from '../../fixtures';
import { emitServerEvent } from '../../events';
import { mockId } from '../../ids';
import { badRequest, businessRule, conflict, paginate, problem } from '../../kit';
import { currentSettings } from '../settings';
import { recordOrderDeliveries } from '../telegram';
import { applyChanges } from './change-commands';
import {
  buildDraft,
  correctionRows,
  isWithinActiveSemester,
  itemsFromChanges,
  nextOrderNumber,
  ORDER_SUBTITLE,
  orderDateLabel,
  orderTitle,
  toSummary,
} from './orders';
import { changePairs, isAbsent, substitutesOf } from './rules';
import { getOrder, world } from './state';
import { ADMIN_ACTOR, changesOn, type ChangeRecord, type OrderRecord } from './world';

/** Текст OrderPublication.STALE_DRAFT у core (409 без `conflicts[]`). */
export const STALE_DRAFT =
  'Чернетка застаріла: після її формування змінилися підтверджені зміни. Оновіть чернетку, перевірте її і опублікуйте ще раз.';

const MAX_NOTES = 20;
const MAX_NOTE_LENGTH = 500;

export function draftFor(date: string | null, now: Date): OrderRecord {
  if (!isIsoDate(date)) throw badRequest('Вкажіть дату у форматі РРРР-ММ-ДД.', [{ field: 'date', message: 'Формат РРРР-ММ-ДД' }]);
  // як OrderCalendar.requireOrderDate у core
  if (isoWeekday(date) > 5) throw businessRule('NOT_A_STUDY_DAY', `${formatNumericDate(date)} — вихідний день: розпорядження складають на робочі дні.`);
  if (!isWithinActiveSemester(date)) {
    throw businessRule('DATE_OUTSIDE_SEMESTER', `Дата ${formatNumericDate(date)} не входить у жоден семестр.`);
  }
  return buildDraft(world(), date, currentSettings(), now);
}

/** PUT …/notes `{notes, version}` — як OrderDrafts.editNotes у core: без version → 400, застаріла → 409 `stale-data`. */
export function updateNotes(id: Uuid, notes: unknown, version: unknown): OrderRecord {
  const order = getOrder(id);
  if (typeof version !== 'number') {
    throw badRequest('Перевірте дані.', [{ field: 'version', message: 'Вкажіть версію чернетки (поле version з відповіді).' }]);
  }
  if (order.status === 'PUBLISHED') throw businessRule('ORDER_ALREADY_PUBLISHED', 'Опубліковане розпорядження змінювати не можна.');
  if (version !== order.version) {
    throw problem({
      status: 409,
      slug: 'stale-data',
      title: 'Дані змінилися',
      detail: 'Запис щойно змінив інший користувач. Оновіть сторінку та повторіть дію.',
    });
  }
  if (!Array.isArray(notes) || notes.some((note) => typeof note !== 'string')) {
    throw badRequest('Примітки мають бути списком рядків.', [{ field: 'notes', message: 'Список рядків' }]);
  }
  // як NotesRequest у core: кожна примітка непорожня (@NotBlank) і до 500 символів; зберігаються обрізаними
  const errors = (notes as string[]).flatMap((note, index) =>
    !note.trim()
      ? [{ field: `notes[${index}]`, message: 'Примітка не може бути порожньою' }]
      : note.length > MAX_NOTE_LENGTH
        ? [{ field: `notes[${index}]`, message: `Не довше ${MAX_NOTE_LENGTH} символів` }]
        : [],
  );
  const cleaned = (notes as string[]).map((note) => note.trim());
  if (cleaned.length > MAX_NOTES) errors.push({ field: 'notes', message: `Не більше ${MAX_NOTES} приміток` });
  if (errors.length > 0) throw badRequest('Перевірте примітки.', errors);
  const next = { ...order, notes: cleaned, version: order.version + 1, notesEdited: true };
  world().orders.set(id, next);
  return next;
}

/** Публікувати не можна, коли замінник відсутній: конфлікти називають рядок розпорядження, як у core. */
function requireSubstitutesPresent(changes: readonly ChangeRecord[]): void {
  const conflicts = changes.flatMap((change) =>
    substitutesOf(change).flatMap((teacher) =>
      changePairs(change)
        .filter((pair) => isAbsent(world(), teacher.id, change.date, pair))
        .map((pair): Conflict => ({
          kind: 'UNAVAILABLE',
          severity: 'HARD',
          message: `${change.group.code}, ${pair} пара ${formatNumericDate(change.date)} — замінник ${teacher.shortName} відсутній.`,
          lessonIds: [],
          date: change.date,
          pair,
        })),
    ),
  );
  if (conflicts.length > 0) throw conflict('Розпорядження не опубліковано: у розкладі є конфлікти.', conflicts);
}

/** POST …/publish: номер = останній у семестрі + 1, зміни → APPLIED, події й розсилка. */
/**
 * `POST /api/admin/import/changes` (HistoricOrderImport у core): розпорядження з паперу лягає в архів текстом — нічого не
 * застосовує й не розсилає. Номер, який в архіві вже є, лишається за збереженим документом.
 */
export function importPaperOrder(draft: OrderDraft, now: Date): CoreOrderImportResult {
  const { number, date, kind } = draft;
  if (!number || !isIsoDate(date)) throw businessRule('ORDER_HEADER_MISSING', 'Вкажіть номер і дату розпорядження.');
  const known = [...world().orders.values()].find((order) => order.status === 'PUBLISHED' && order.number === number);
  if (known) return { orderId: known.id, number, date: known.date, kind: known.kind, itemCount: known.items.length + known.roomChanges.length, created: false, replaced: false };
  const id = mockId('order', `imported:${number}`);
  const rows = draft.rows.map((row, index) => ({
    section: row.section,
    item: {
      id: mockId('order-item', `imported:${number}:${index}`),
      groupCode: row.groupCode,
      pairLabel: row.pairLabel,
      rowType: row.rowType,
      fromDiscipline: row.fromDiscipline ?? null,
      fromTeacher: row.fromTeacher ?? null,
      reasonText: row.reasonText ?? null,
      toDiscipline: row.toDiscipline ?? null,
      toTeacher: row.toTeacher ?? null,
      roomText: row.roomText ?? null,
      changeId: null,
    } satisfies OrderItemDto,
  }));
  const parent = draft.parentNumber ? [...world().orders.values()].find((order) => order.number === draft.parentNumber) : undefined;
  world().orders.set(id, {
    id,
    number,
    date,
    kind,
    parentId: parent?.id ?? null,
    status: 'PUBLISHED',
    title: orderTitle(kind, number, draft.parentNumber ?? null),
    weekdayLabel: draft.weekdayLabel ?? '',
    parityLabel: draft.parityLabel ?? '',
    items: rows.filter((row) => row.section === 'CHANGES').map((row) => row.item),
    roomChanges: rows.filter((row) => row.section === 'ROOM_CHANGES').map((row) => row.item),
    notes: draft.notes,
    signatoryPosition: draft.signatoryPosition ?? '',
    signatoryName: draft.signatoryName ?? '',
    subtitle: ORDER_SUBTITLE,
    dateLabel: orderDateLabel(date),
    publishedAt: now.toISOString(),
    publishedBy: ADMIN_ACTOR,
    version: 1,
    imported: true,
    revision: 1,
    correctedAt: null,
    correctedBy: null,
    semesterId: ACTIVE_SEMESTER.id,
    createdAt: now.toISOString(),
  });
  return { orderId: id, number, date, kind, itemCount: rows.length, created: true, replaced: false };
}

export function publishOrder(id: Uuid, now: Date): OrderRecord {
  const order = getOrder(id);
  if (order.status === 'PUBLISHED') throw businessRule('ORDER_ALREADY_PUBLISHED', 'Розпорядження вже опубліковане.');
  if (order.kind === 'CORRECTION') return publishCorrection(order, now);
  // як core: публікується лише те, що бачив диспетчер; рядки, складені з поточних підтверджених змін, мають збігтися
  const confirmed = changesOn(world(), order.date).filter((c) => c.status === 'CONFIRMED');
  const fresh = itemsFromChanges(confirmed);
  if (JSON.stringify(fresh.items) !== JSON.stringify(order.items) || JSON.stringify(fresh.roomChanges) !== JSON.stringify(order.roomChanges)) {
    throw conflict(STALE_DRAFT);
  }
  if (order.kind === 'AMENDMENT' && order.items.length + order.roomChanges.length === 0) {
    throw businessRule('AMENDMENT_EMPTY', 'У доповненні немає нових змін — публікувати нічого.');
  }
  requireSubstitutesPresent(confirmed);
  const number = nextOrderNumber(world(), order.semesterId);
  const parentNumber = order.parentId ? (world().orders.get(order.parentId)?.number ?? null) : null;
  const published: OrderRecord = {
    ...order,
    number,
    title: orderTitle(order.kind, number, parentNumber),
    status: 'PUBLISHED',
    publishedAt: now.toISOString(),
    publishedBy: ADMIN_ACTOR,
    version: order.version + 1,
  };
  world().orders.set(id, published);

  const changeIds = [...order.items, ...order.roomChanges].flatMap((item) => (item.changeId ? [item.changeId] : []));
  const applied = applyChanges(changeIds, id, number, now);
  const groupIds = new Set<Uuid>();
  const teacherIds = new Set<Uuid>();
  for (const change of applied) {
    groupIds.add(change.group.id);
    for (const teacher of [change.original.teacher, change.new.teacher]) if (teacher) teacherIds.add(teacher.id);
  }
  // рядки без звʼязку зі зміною (примітки, імпортовані рядки) — групи знаходимо за кодом
  for (const item of order.items) {
    const group = findGroupByCode(item.groupCode);
    if (group) groupIds.add(group.id);
  }
  // core шле в SSE короткий запис розпорядження (як рядок архіву), а не весь документ
  emitServerEvent('order.published', toSummary(published));
  emitServerEvent('schedule.changed', {
    dates: [order.date],
    groupIds: [...groupIds],
    teacherIds: [...teacherIds],
    reason: 'ORDER_PUBLISHED',
  });
  recordOrderDeliveries(id, [...groupIds]);
  return published;
}

/** Рядок як надрукований (без id): так порівнюють версії, як OrderCorrections у core. */
function printedKey(item: OrderItemDto): string {
  const { id: _id, ...printed } = item;
  return JSON.stringify(printed);
}

/** Рядки `rows`, яких немає в `other` (повтори рахуються). */
function missingFrom(other: readonly OrderItemDto[], rows: readonly OrderItemDto[]): OrderItemDto[] {
  const left = new Map<string, number>();
  for (const row of other) left.set(printedKey(row), (left.get(printedKey(row)) ?? 0) + 1);
  return rows.filter((row) => {
    const count = left.get(printedKey(row)) ?? 0;
    if (count === 0) return true;
    left.set(printedKey(row), count - 1);
    return false;
  });
}

/**
 * Як OrderPublication.publishCorrection у core: виправлення публікується в те саме розпорядження (номер і дата
 * лишаються, `revision` + 1), попередня версія йде в історію, нові підтверджені зміни → APPLIED, а про виправлення
 * дізнаються лише групи рядків, що зʼявилися, змінилися чи зникли.
 */
function publishCorrection(draft: OrderRecord, now: Date): OrderRecord {
  const main = getOrder(draft.parentId ?? '');
  const confirmed = changesOn(world(), draft.date).filter((c) => c.status === 'CONFIRMED');
  const fresh = correctionRows(main, confirmed);
  if (JSON.stringify(fresh.items) !== JSON.stringify(draft.items) || JSON.stringify(fresh.roomChanges) !== JSON.stringify(draft.roomChanges)) {
    throw conflict(STALE_DRAFT);
  }
  const before = [...main.items, ...main.roomChanges];
  const after = [...draft.items, ...draft.roomChanges];
  const added = missingFrom(before, after);
  const removed = missingFrom(after, before);
  if (confirmed.length === 0 && added.length + removed.length === 0 && JSON.stringify(main.notes) === JSON.stringify(draft.notes)) {
    throw businessRule('CORRECTION_EMPTY', 'У виправленні нічого не змінено — публікувати нічого.');
  }
  requireSubstitutesPresent(confirmed);
  const earlier: OrderRevisionDto = {
    revision: main.revision,
    title: main.title,
    items: main.items.map((item) => ({ ...item })),
    roomChanges: main.roomChanges.map((item) => ({ ...item })),
    notes: [...main.notes],
    signatoryPosition: main.signatoryPosition,
    signatoryName: main.signatoryName,
    publishedAt: main.correctedAt ?? main.publishedAt ?? now.toISOString(),
    publishedBy: main.correctedAt ? main.correctedBy : main.publishedBy,
    replacedAt: now.toISOString(),
    replacedBy: ADMIN_ACTOR,
  };
  world().revisions.set(main.id, [earlier, ...(world().revisions.get(main.id) ?? [])]);
  const corrected: OrderRecord = {
    ...main,
    items: draft.items,
    roomChanges: draft.roomChanges,
    notes: draft.notes,
    signatoryPosition: draft.signatoryPosition,
    signatoryName: draft.signatoryName,
    revision: main.revision + 1,
    correctedAt: now.toISOString(),
    correctedBy: ADMIN_ACTOR,
    version: main.version + 1,
  };
  world().orders.set(main.id, corrected);
  world().orders.delete(draft.id);

  const applied = applyChanges(confirmed.map((c) => c.id), main.id, main.number ?? 0, now);
  const groupIds = new Set<Uuid>(applied.map((change) => change.group.id));
  const teacherIds = new Set<Uuid>();
  for (const change of applied) {
    for (const teacher of [change.original.teacher, change.new.teacher]) if (teacher) teacherIds.add(teacher.id);
  }
  for (const item of [...added, ...removed]) {
    const group = findGroupByCode(item.groupCode);
    if (group) groupIds.add(group.id);
  }
  emitServerEvent('order.published', toSummary(corrected));
  if (applied.length > 0) {
    emitServerEvent('schedule.changed', { dates: [main.date], groupIds: [...groupIds], teacherIds: [...teacherIds], reason: 'ORDER_PUBLISHED' });
  }
  recordOrderDeliveries(main.id, [...groupIds]);
  return corrected;
}

/** GET …/{id}/revisions: попередні версії, найновіша першою (порожньо — не виправляли). */
export function orderRevisions(id: Uuid): OrderRevisionDto[] {
  getOrder(id);
  return world().revisions.get(id) ?? [];
}

const STATUSES: readonly OrderStatus[] = ['DRAFT', 'PUBLISHED'];

/** Пошук в архіві: номер («35», «№35»), код групи («4ki1»), прізвище викладача, дисципліна. */
function matchesQuery(order: OrderRecord, query: string): boolean {
  const number = /^№?\s*(\d+)$/.exec(query.trim());
  if (number) return order.number === Number(number[1]);
  const texts = [...order.items, ...order.roomChanges].flatMap((item) => [
    item.groupCode,
    item.fromTeacher,
    item.toTeacher,
    item.fromDiscipline,
    item.toDiscipline,
  ]);
  return matchScore(query, ...texts) >= 60;
}

export function listOrders(url: URL): Page<ReturnType<typeof toSummary>> {
  const params = url.searchParams;
  const from = params.get('from');
  const to = params.get('to');
  const status = params.get('status');
  const query = params.get('q')?.trim() ?? '';
  const errors = [
    ...(from && !isIsoDate(from) ? [{ field: 'from', message: 'Формат РРРР-ММ-ДД' }] : []),
    ...(to && !isIsoDate(to) ? [{ field: 'to', message: 'Формат РРРР-ММ-ДД' }] : []),
    ...(status && !STATUSES.includes(status as OrderStatus) ? [{ field: 'status', message: 'DRAFT або PUBLISHED' }] : []),
  ];
  if (errors.length > 0) throw badRequest('Некоректні параметри пошуку розпоряджень.', errors);
  const [sortField = 'date', sortDirection = 'desc'] = (params.get('sort') ?? 'date,desc').split(',');
  const factor = sortDirection === 'asc' ? 1 : -1;
  const orders = [...world().orders.values()]
    .filter(
      (order) =>
        (!from || compareIsoDates(order.date, from) >= 0) &&
        (!to || compareIsoDates(order.date, to) <= 0) &&
        (!status || order.status === status) &&
        (!query || matchesQuery(order, query)),
    )
    .sort((a, b) => {
      const byNumber = (a.number ?? Number.MAX_SAFE_INTEGER) - (b.number ?? Number.MAX_SAFE_INTEGER);
      if (sortField === 'number') return factor * byNumber || factor * a.date.localeCompare(b.date);
      return factor * a.date.localeCompare(b.date) || factor * byNumber;
    })
    .map(toSummary);
  return paginate(orders, url);
}
