/**
 * Рішення щодо назв імпорту (CONTRACTS §5 `mappings[]`): які рядки звіту потребують рішення і як
 * рішення інтерфейсу перетворюється на тіло PUT …/mappings.
 */
import { isEntityRow, needsDecision, typedDraft, type ImportJob, type ImportReportRow } from '@/api/import';
import type { ImportKind, ImportMapping, MappingType } from '@/api/types';

/** existing — зіставити; alias — зіставити й додати написання псевдонімом; create — новий запис. */
export type MappingAction = 'existing' | 'alias' | 'create';

export interface Decision {
  action: MappingAction | null;
  targetId: string | null;
}

export type EntityReportRow = ImportReportRow & { type: MappingType; raw: string };

export const decisionKey = (row: Pick<ImportReportRow, 'type' | 'raw'>): string => `${row.type}|${row.raw}`;

/**
 * Рядки, де рішення потрібне чи можливе: можливі дублікати, нові записи, уже вирішені раніше. Зауваження розбору
 * (`mappable: false` — описку об'єднано чи виправлено, такої назви в чернетці немає) лишаються у «Звіті»: рішення
 * щодо них сервер відхилив би, і «Зберегти рішення» падало б з 400 для всіх рядків.
 */
export function decisionRows(job: Pick<ImportJob, 'report' | 'mappings'>): EntityReportRow[] {
  const decided = new Set((job.mappings ?? []).map(decisionKey));
  return job.report
    .filter(isEntityRow)
    .filter((row) => row.mappable !== false)
    .filter((row) => needsDecision(row) || !row.matched || decided.has(decisionKey(row)));
}

/**
 * Чи застосування цього виду створює новий запис каталогу (як ImportHandler.creates importer):
 * розпорядження зберігається як текст і не створює нічого; графік освітнього процесу пише періоди наявним групам
 * (невідому групу зіставляють або пропускають); програма й навчальний план додають навантаження наявним групам і
 * можуть створити лише дисципліну; розклад створює все.
 */
export function creates(kind: ImportKind, type: MappingType): boolean {
  if (kind === 'ORDER_DOCUMENT' || kind === 'ACADEMIC_CALENDAR_XLSX') return false;
  if (kind === 'DISCIPLINE_PROGRAM' || kind === 'CURRICULUM') return type === 'DISCIPLINE';
  return true;
}

/**
 * Початковий стан: збережене раніше рішення, «створити» для нового без кандидатів (якщо цей імпорт
 * взагалі створює такі записи), інакше — не вирішено. Рядок-помилка (новий запис, створення якого
 * треба свідомо підтвердити, як дисципліна навчального плану) теж лишається не вирішеним.
 */
export function initialDecision(row: EntityReportRow, mapping: ImportMapping | undefined, creatable = true): Decision {
  if (mapping?.targetId) return { action: mapping.addAlias ? 'alias' : 'existing', targetId: mapping.targetId };
  if (mapping?.createNew && creatable) return { action: 'create', targetId: null };
  if (needsDecision(row) || row.severity === 'ERROR' || !creatable) return { action: null, targetId: null };
  return { action: 'create', targetId: null };
}

/** Чи рішення повне: дія вибрана, а для зіставлення — ще й запис каталогу. */
export function isComplete(decision: Decision | undefined): boolean {
  if (!decision?.action) return false;
  return decision.action === 'create' || Boolean(decision.targetId);
}

/** Рішення → елемент `mappings[]`; null для неповного рішення. */
export function toMapping(row: EntityReportRow, decision: Decision): ImportMapping | null {
  if (decision.action === 'create') return { type: row.type, raw: row.raw, targetId: null, createNew: {}, addAlias: false };
  if ((decision.action === 'existing' || decision.action === 'alias') && decision.targetId) {
    return { type: row.type, raw: row.raw, targetId: decision.targetId, createNew: null, addAlias: decision.action === 'alias' };
  }
  return null;
}

/** Вкладка перегляду, де виправляють те, що блокує застосування. */
export type ReviewTab = 'decisions' | 'report' | 'draft';

/** Рядок звіту з параметрів імпорту (групи, години на тиждень) — їх виправляють на вкладці «Чернетка». */
export const OPTIONS_LOCATION = 'параметри імпорту';

/**
 * Що блокує застосування і де це виправити: рішення щодо назв — «Рішення»; заголовок і рядки
 * розпорядження, параметри програми чи плану, невідомі коди графіка — «Чернетка»; решта — «Звіт».
 */
export function blockingReason(job: Pick<ImportJob, 'kind' | 'report'>): { decisions: number; errors: ImportReportRow[]; tab: ReviewTab } {
  const decisions = job.report.filter(needsDecision).length;
  const errors = job.report.filter((row) => row.severity === 'ERROR');
  if (decisions > 0) return { decisions, errors, tab: 'decisions' };
  const first = errors[0];
  const tab: ReviewTab =
    !first
      ? 'report'
      : job.kind === 'ORDER_DOCUMENT' || first.location === OPTIONS_LOCATION || first.type === 'PERIOD_KIND'
        ? 'draft'
        : isEntityRow(first)
          ? 'decisions'
          : 'report';
  return { decisions, errors, tab };
}

/**
 * Остання перевірка core каже, що файл нічого не змінить (графік уже в календарі): тоді не обіцяємо перебудувати
 * пари й не кличемо головною кнопкою «Застосувати».
 */
export function nothingToApply(job: Pick<ImportJob, 'kind' | 'draft'> & Partial<Pick<ImportJob, 'summary'>>): boolean {
  const typed = typedDraft(job);
  // у списку чернетки немає: тоді — вердикт importer у підсумку
  if (typed?.kind !== 'ACADEMIC_CALENDAR_XLSX' || !typed.draft.check) return job.summary?.nothingToApply === true;
  const check = typed.draft.check;
  const groups = check.groupSemesters;
  return (
    check.created + check.updated + check.deleted === 0 &&
    check.lessons.added + check.lessons.removed + check.lessons.updated === 0 &&
    (groups ? groups.created + groups.updated === 0 : true)
  );
}
