import type { OrderDto, OrderItemDto } from '@/api/types';

/**
 * Щільність таблиці розпорядження — те саме правило, що й у DOCX (OrderDocxRenderer.Density), щоб аркуш
 * на сайті й надрукований документ мали однаковий кегль. Таблиця має 12 pt і рядки від 16 pt, як №70
 * коледжу, доки все розпорядження вміщається на одну сторінку A4; довше — 11 pt, далі 10 pt (так робить
 * і коледж у довгих розпорядженнях). Висоту оцінюємо в twips (1 pt = 20 twips) за грубою шириною тексту.
 * Якщо в Java змінюються константи чи оцінка ширини — змініть їх і тут (density.test.ts тримає приклади).
 */
export type OrderDensity = 'normal' | 'compact' | 'dense';

export interface OrderDensityMetrics {
  /** Кегль тіла таблиці, pt. */
  fontPt: number;
  /** Мінімальна висота рядка таблиці, twips. */
  rowTwips: number;
  /** Кегль приміток (жирний), pt: на 2 pt більший за таблицю, як у №70 (12/14) і №105 (10/12). */
  notesPt: number;
  /** Кегль підпису (жирний), pt: на 1 pt більший за таблицю. */
  signaturePt: number;
}

/** Розміри для кожної щільності, від найпросторішої. */
export const ORDER_DENSITY_METRICS: Record<OrderDensity, OrderDensityMetrics> = {
  normal: { fontPt: 12, rowTwips: 320, notesPt: 14, signaturePt: 13 },
  compact: { fontPt: 11, rowTwips: 300, notesPt: 13, signaturePt: 12 },
  dense: { fontPt: 10, rowTwips: 280, notesPt: 12, signaturePt: 11 },
};
const ORDER: readonly OrderDensity[] = ['normal', 'compact', 'dense'];

/** Ширини колонок у twips — ті самі, що COLUMNS у DOCX (разом 10205, 18 см). */
export const COLUMN_TWIPS = [1000, 760, 1300, 1900, 1250, 1300, 1900, 795] as const;
const TABLE_WIDTH = COLUMN_TWIPS.reduce((sum, width) => sum + width, 0);
const CELL_PADDING_X = 108;
const PAGE_HEIGHT = 16838;
const MARGIN = 850;
/** Корисна висота сторінки з запасом 5 % на оцінку. */
const PAGE_BUDGET = Math.trunc(((PAGE_HEIGHT - 2 * MARGIN) * 95) / 100);
/** Мінімальна висота шапки таблиці (twips): два рядки 11 pt з повітрям згори й знизу. */
export const HEADER_TWIPS = 640;
/** Заголовок (чотири рядки й відступ під ним), шапка таблиці і рядок підпису, без відступу над підписом. */
const FIXED_HEIGHT = 1300 + HEADER_TWIPS + 300;
/** Відступ над підписом (twips): 16 pt під примітками, 24 pt одразу під таблицею — як SIGNATURE_GAP_* у DOCX. */
export const SIGNATURE_GAP_AFTER_NOTES = 320;
export const SIGNATURE_GAP_AFTER_TABLE = 480;
/** Ще один рядок заголовка в доповненні («до розпорядження №N»). */
const AMENDMENT_LINE = 280;
/** Word малює рядок 12 pt на 10 twips вищим за мінімальну висоту (лінії). */
const ROW_BORDER = 10;
const NOTES_WIDTH = TABLE_WIDTH - MARGIN - 567;

const PUNCTUATION = ".,:;()/-–—'’";
const WIDE_LOWER = 'мшщжюфМШЩЖЮФ';

/** Груба ширина рядка в Times New Roman 12 pt, у twips, трохи з запасом («Михальчишина» ≈ 1594). */
export function textWidth(text: string): number {
  let width = 0;
  for (const c of text) {
    if (c === ' ') width += 60;
    else if (PUNCTUATION.includes(c)) width += 80;
    else if (/\p{Nd}/u.test(c)) width += 120;
    else if ((c !== c.toLowerCase() && c === c.toUpperCase()) || WIDE_LOWER.includes(c)) width += 175;
    else width += 125;
  }
  return width;
}

/**
 * Рядки тексту в комірці. Як у DOCX: у комірках викладача й аудиторії «/» теж переносить рядок
 * («Крисак Л./Можаровська», «304/309» друкуються одне під одним).
 */
export function cellLines(value: string | null | undefined, slashSeparatesLines = false): string[] {
  if (!value?.trim()) return [];
  const pattern = slashSeparatesLines ? /\r\n|\r|\n|\// : /\r\n|\r|\n/;
  return value
    .trim()
    .split(pattern)
    .map((line) => line.trim())
    .filter(Boolean);
}

interface Cell {
  text: string | null;
  from: number;
  span: number;
  slash: boolean;
}

/** Комірки рядка так, як їх друкує DOCX (rowCells): обʼєднані «ДОДАТКОВО», «Пари не буде» тощо. */
function rowCells(item: OrderItemDto): Cell[] {
  const cells: Cell[] = [
    { text: item.groupCode, from: 0, span: 1, slash: false },
    { text: item.pairLabel, from: 1, span: 1, slash: false },
  ];
  if (item.rowType === 'ADDITIONAL') cells.push({ text: 'ДОДАТКОВО', from: 2, span: 2, slash: false });
  else if (item.rowType === 'AS_SCHEDULED') cells.push({ text: 'За розкладом', from: 2, span: 2, slash: false });
  else
    cells.push({ text: item.fromDiscipline, from: 2, span: 1, slash: false }, { text: item.fromTeacher, from: 3, span: 1, slash: true });
  cells.push({ text: orderReasonText(item), from: 4, span: 1, slash: false });
  if (item.rowType === 'CANCELLATION') cells.push({ text: 'Пари не буде', from: 5, span: 2, slash: false });
  else if (item.rowType === 'MERGE_SUBGROUPS') cells.push({ text: mergedText(item), from: 5, span: 2, slash: false });
  else cells.push({ text: item.toDiscipline, from: 5, span: 1, slash: false }, { text: item.toTeacher, from: 6, span: 1, slash: true });
  cells.push({ text: item.roomText, from: 7, span: 1, slash: true });
  return cells;
}

/** Причина заміни так, як її друкує DOCX: вичитаний предмет без причини — «Вичит.» (як у №70, №105). */
export function orderReasonText(item: Pick<OrderItemDto, 'rowType' | 'reasonText'>): string | null {
  return item.rowType === 'FINISHED' && !item.reasonText?.trim() ? 'Вичит.' : item.reasonText;
}

/**
 * Текст обʼєднаної комірки, як у DOCX (OrderDocxRenderer.merged): «Об’єднання підгруп: Ін.мова (Можаровська) —
 * обидві підгрупи»; без дисципліни — «: Можаровська», без обох — без двокрапки. Апостроф типографський (U+2019).
 */
export function mergedText(item: Pick<OrderItemDto, 'toDiscipline' | 'toTeacher'>): string {
  const discipline = item.toDiscipline?.trim();
  const teacher = item.toTeacher?.trim();
  let text = 'Об’єднання підгруп';
  if (discipline || teacher) text += ':';
  if (discipline) text += ` ${discipline}`;
  if (teacher) text += discipline ? ` (${teacher})` : ` ${teacher}`;
  return `${text} — обидві підгрупи`;
}

function linesOfCell(cell: Cell): number {
  const available = COLUMN_TWIPS.slice(cell.from, cell.from + cell.span).reduce((sum, width) => sum + width, 0) - 2 * CELL_PADDING_X;
  const lines = cellLines(cell.text, cell.slash).reduce((total, line) => total + Math.max(1, Math.ceil(textWidth(line) / available)), 0);
  return Math.max(1, lines);
}

function rowLines(item: OrderItemDto): number {
  return Math.max(1, ...rowCells(item).map(linesOfCell));
}

/** Скільки рядків друкує таблиця без шапки: рядки змін, роздільник, «ЗАМІНА АУДИТОРІЙ», аудиторії чи заглушка. */
export function orderTableLines(order: Pick<OrderDto, 'items' | 'roomChanges'>): number {
  const sum = (items: readonly OrderItemDto[]) => items.reduce((total, item) => total + rowLines(item), 0);
  return sum(order.items) + 2 + (order.roomChanges.length === 0 ? 1 : sum(order.roomChanges));
}

/**
 * Висота приміток (twips) кеглем notesPt жирним: ширина — оцінка 12 pt × notesPt/12 × 15/14 (жирний ширший;
 * при 14 pt це ×1.25), рядок — 1.15 кегля з невеликим запасом (23 × notesPt + 3). Перед ними 12 pt.
 */
function notesHeight(notes: readonly string[], notesPt: number): number {
  if (notes.length === 0) return 0;
  const lines = notes.reduce(
    (total, note) => total + Math.max(1, Math.ceil(Math.trunc((textWidth(note) * 5 * notesPt) / 56) / NOTES_WIDTH)),
    0,
  );
  return 240 + lines * (23 * notesPt + 3);
}

export function orderDensity(order: Pick<OrderDto, 'items' | 'roomChanges' | 'notes' | 'kind'>): OrderDensity {
  const notes = order.notes.map((note) => note.trim()).filter(Boolean);
  const fixed =
    FIXED_HEIGHT +
    (order.kind === 'AMENDMENT' ? AMENDMENT_LINE : 0) +
    (notes.length === 0 ? SIGNATURE_GAP_AFTER_TABLE : SIGNATURE_GAP_AFTER_NOTES);
  const lines = orderTableLines(order);
  return (
    ORDER.find((density) => {
      const metrics = ORDER_DENSITY_METRICS[density];
      return fixed + notesHeight(notes, metrics.notesPt) + lines * (metrics.rowTwips + ROW_BORDER) <= PAGE_BUDGET;
    }) ?? 'dense'
  );
}
