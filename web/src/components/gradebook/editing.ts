/**
 * Редагування журналу як у таблицях (PHASE-1-JOURNAL §7, §11.11), без React: що означає набраний текст, які
 * позначки підказати, виділений прямокутник, копіювання й вставка TSV, заповнення вниз і очищення. Сітка лише
 * збирає з цього список змін клітинок і віддає його на запис одним пакетом.
 *
 * Значення клітинки в тексті — оцінка й код позначки разом: «5», «н», «5в», «5 в» (так само сітка їх і показує,
 * тож скопійоване вставляється назад без змін). Коментар і мітка клітинки від тексту не залежать: набір, вставка,
 * заповнення й Delete міняють лише оцінку й позначку.
 */
import type { GradebookColumnDto, GradebookEntryDto, GradebookMarkDto, GradebookStudentDto, Uuid } from '@/api/types';
import { entryKey } from '@/api/gradebook';
import { cellScope, columnLabel, READ_ONLY_REASON_TEXT, SCOPE_TEXT, studentShort } from './grid-model';

// ───────────────────────── Значення клітинки ─────────────────────────

/** Усе, що може стояти в клітинці (без версії й авторства). */
export interface CellValue {
  grade: number | null;
  markCode: string | null;
  comment: string | null;
  labelId: Uuid | null;
  /** Коментар бачить студент (DEC-16); без коментаря завжди false. Відсутнє — false. */
  commentPublic?: boolean;
}

/** Які поля змінити; відсутнє поле лишається як є. */
export type CellPatch = Partial<CellValue>;

/** Зміна однієї клітинки: `patch` null — прибрати клітинку цілком. */
export interface CellChange {
  columnId: Uuid;
  studentId: Uuid;
  patch: CellPatch | null;
}

export const EMPTY_VALUE: CellValue = { grade: null, markCode: null, comment: null, labelId: null };

const lower = (text: string) => text.toLocaleLowerCase('uk');

/** Значення клітинки з запису сервера; null — клітинки немає. */
export function cellValueOf(entry: GradebookEntryDto | undefined, marks: ReadonlyMap<Uuid, GradebookMarkDto>): CellValue | null {
  if (!entry) return null;
  const markCode = entry.markId ? (marks.get(entry.markId)?.code ?? null) : null;
  return { grade: entry.grade, markCode, comment: entry.comment, labelId: entry.labelId, commentPublic: Boolean(entry.commentPublic && entry.comment) };
}

const isEmptyValue = (value: CellValue) => value.grade === null && value.markCode === null && value.comment === null && value.labelId === null;

/** Значення після зміни; null — клітинка стане порожньою (сервер її прибере). */
export function applyPatch(value: CellValue | null, patch: CellPatch | null): CellValue | null {
  if (patch === null) return null;
  const next: CellValue = { ...(value ?? EMPTY_VALUE), ...patch };
  // як core: без коментаря показувати студентові нічого
  if (next.comment === null && next.commentPublic) next.commentPublic = false;
  return isEmptyValue(next) ? null : next;
}

export function sameValue(a: CellValue | null, b: CellValue | null): boolean {
  if (a === null || b === null) return a === b;
  return (
    a.grade === b.grade &&
    lower(a.markCode ?? '') === lower(b.markCode ?? '') &&
    (a.comment ?? null) === (b.comment ?? null) &&
    Boolean(a.commentPublic && a.comment) === Boolean(b.commentPublic && b.comment) &&
    (a.labelId ?? null) === (b.labelId ?? null)
  );
}

/** «8 в», «н», «5» або порожньо — як у сітці й у TSV. */
export function valueText(value: Pick<CellValue, 'grade' | 'markCode'> | null): string {
  if (!value) return '';
  return [value.grade === null ? null : String(value.grade), value.markCode].filter((part) => part !== null && part !== '').join(' ');
}

// ───────────────────────── Набраний текст ─────────────────────────

/** Позначку можна ввести: активна й з довідника викладача (коледжу чи своя), а не чужа з клітинки. */
export const selectableMark = (mark: GradebookMarkDto) => mark.active && !mark.foreign;

/**
 * Позначка за кодом без огляду на регістр: «Н» = «н» (§11.6). Вводити можна лише активні позначки викладача;
 * `kept` — код, що вже стоїть у клітинці: його приймаємо й тоді, коли позначку вимкнено чи вона іншого викладача
 * (незмінне значення, F2 → Enter, скасування). Без `kept` — будь-яка позначка з довідника журналу (для показу).
 */
export function markByCode(marks: Iterable<GradebookMarkDto>, code: string, kept?: string | null): GradebookMarkDto | undefined {
  const wanted = lower(code.trim());
  const keep = kept === undefined ? undefined : lower(kept ?? '');
  let fallback: GradebookMarkDto | undefined;
  for (const mark of marks) {
    if (lower(mark.code) !== wanted) continue;
    if (selectableMark(mark)) return mark;
    if (keep === undefined || keep === wanted) fallback ??= mark;
  }
  return fallback;
}

export type ParsedInput = { ok: true; patch: Pick<CellValue, 'grade' | 'markCode'> } | { ok: false; error: string };

/** «5в» → оцінка 5 і «в»; «н» → лише позначка; «» → очистити оцінку й позначку. */
const INPUT = /^(\d+)?\s*(\D\S*)?$/u;

/**
 * Текст з редактора чи з вставки → оцінка й позначка. Оцінка — ціле число (межі шкали перевіряє сервер: це його
 * налаштування), позначка — код з довідника без огляду на регістр; записується код довідника, а не набраний.
 * `kept` — код позначки, що вже стоїть у клітинці: він приймається, навіть якщо позначку вимкнено.
 */
export function parseCellInput(text: string, marks: Iterable<GradebookMarkDto>, kept: string | null = null): ParsedInput {
  const trimmed = text.trim().replace(/\s+/gu, ' ');
  if (trimmed === '') return { ok: true, patch: { grade: null, markCode: null } };
  const match = INPUT.exec(trimmed);
  if (!match) return { ok: false, error: `«${trimmed}» — не оцінка й не позначка: напишіть, наприклад, «5», «н» або «5 в».` };
  const [, digits, code] = match;
  const grade = digits === undefined ? null : Number(digits);
  if (grade !== null && !Number.isSafeInteger(grade)) return { ok: false, error: `«${digits}» — не оцінка.` };
  if (code === undefined) return { ok: true, patch: { grade, markCode: null } };
  const mark = markByCode(marks, code, kept);
  if (!mark) return { ok: false, error: `Позначки «${code}» немає в довіднику.` };
  return { ok: true, patch: { grade, markCode: mark.code } };
}

/** Набрана частина коду позначки (після оцінки): «5 н» → «н», «12» → null. */
export function markPart(text: string): string | null {
  const match = /^\s*\d*\s*(\D\S*)$/u.exec(text);
  return match?.[1] ?? null;
}

/**
 * Підказки позначок до набраного: точний збіг першим, далі ті, що з нього починаються, у порядку довідника.
 * Без літер (лише оцінка чи порожньо) підказок немає.
 */
export function markSuggestions(text: string, marks: readonly GradebookMarkDto[]): GradebookMarkDto[] {
  const part = markPart(text);
  if (part === null) return [];
  const wanted = lower(part);
  const active = marks.filter((mark) => selectableMark(mark) && lower(mark.code).startsWith(wanted));
  return [...active].sort((a, b) => Number(lower(b.code) === wanted) - Number(lower(a.code) === wanted));
}

/** Набраний текст з дописаним кодом позначки: «5 д» + «доп» → «5 доп». */
export function completeInput(text: string, mark: GradebookMarkDto): string {
  const match = /^\s*(\d*)\s*\D\S*$/u.exec(text);
  const digits = match?.[1] ?? '';
  return digits ? `${digits} ${mark.code}` : mark.code;
}

// ───────────────────────── Виділення ─────────────────────────

/** Клітинка студента: рядок 1..N (як у фокусі сітки), стовпець 0..M-1. */
export interface CellPosition {
  row: number;
  col: number;
}

export interface CellRange {
  anchor: CellPosition;
  focus: CellPosition;
}

export interface CellRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export function rectOf(range: CellRange): CellRect {
  return {
    top: Math.min(range.anchor.row, range.focus.row),
    bottom: Math.max(range.anchor.row, range.focus.row),
    left: Math.min(range.anchor.col, range.focus.col),
    right: Math.max(range.anchor.col, range.focus.col),
  };
}

export const rectRows = (rect: CellRect) => rect.bottom - rect.top + 1;
export const rectCols = (rect: CellRect) => rect.right - rect.left + 1;
export const rectSize = (rect: CellRect) => rectRows(rect) * rectCols(rect);
export const inRect = (rect: CellRect, row: number, col: number) => row >= rect.top && row <= rect.bottom && col >= rect.left && col <= rect.right;

// ───────────────────────── TSV ─────────────────────────

/** Прямокутник рядків у TSV, як його кладуть у буфер Google Таблиці й Excel: табуляція, \n між рядками. */
export function toTsv(rows: readonly (readonly string[])[]): string {
  const quote = (value: string) => (/[\t\n"]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value);
  return rows.map((row) => row.map(quote).join('\t')).join('\n');
}

/**
 * TSV з буфера → рядки клітинок. Розуміє лапки (клітинка з табуляцією чи переносом), CRLF і завершальний
 * перенос рядка, який додають таблиці. Рядки вирівнюються за найширшим (порожні клітинки — '').
 */
export function parseTsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const source = text.replace(/\r\n?/g, '\n');
  for (let index = 0; index < source.length; index += 1) {
    const char = source[index] as string;
    if (quoted) {
      if (char === '"' && source[index + 1] === '"') {
        cell += '"';
        index += 1;
      } else if (char === '"') quoted = false;
      else cell += char;
    } else if (char === '"' && cell === '') quoted = true;
    else if (char === '\t') {
      row.push(cell);
      cell = '';
    } else if (char === '\n') {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = '';
    } else cell += char;
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  const width = Math.max(0, ...rows.map((r) => r.length));
  return rows.map((r) => [...r, ...Array.from({ length: width - r.length }, () => '')]);
}

// ───────────────────────── Плани змін ─────────────────────────

/** «1 клітинку», «3 клітинки», «12 клітинок» (знахідний відмінок). */
export function cellsCount(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const noun = mod10 === 1 && mod100 !== 11 ? 'клітинку' : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'клітинки' : 'клітинок';
  return `${count} ${noun}`;
}

/** «Вставлено 12 клітинок», «Очищено 1 клітинку» — підпис дії й кроку скасування. */
export function planLabel(verb: string, count: number): string {
  return `${verb} ${cellsCount(count)}`;
}

/** Що бачить сітка: відфільтровані стовпці й студенти, клітинки, довідник позначок. */
export interface GridSnapshot {
  columns: readonly GradebookColumnDto[];
  students: readonly GradebookStudentDto[];
  entries: ReadonlyMap<string, GradebookEntryDto>;
  marks: ReadonlyMap<Uuid, GradebookMarkDto>;
}

/** Чому клітинку не змінено: показується до запису (вставка, заповнення). */
export interface CellProblem {
  row: number;
  col: number;
  /** «Студент01 І., 01.09 пара 1». */
  cell: string;
  text: string;
  reason: string;
}

export interface ChangePlan {
  changes: CellChange[];
  problems: CellProblem[];
}

/** Чому в клітинку КП не пишуть з клавіатури. */
export const CONTROL_PERIOD_BLOCKER = 'КП рахується сам: Enter покаже, як вийшло, і дасть поставити своє значення з причиною.';

/** Чому в клітинку не можна писати (null — можна). */
export function cellBlocker(row: GradebookStudentDto, column: GradebookColumnDto): string | null {
  // КП рахується сам; своє значення з причиною ставлять у розрахунку КП (ROADMAP 1-1a, `overrides`)
  if (column.kind === 'CONTROL_PERIOD') return CONTROL_PERIOD_BLOCKER;
  if (!column.writable) return READ_ONLY_REASON_TEXT[column.readOnlyReason ?? ''] ?? 'Цей стовпець лише для перегляду.';
  const scope = cellScope(row, column);
  if (scope !== 'ok') return `Клітинка ${SCOPE_TEXT[scope]}.`;
  return null;
}

const cellName = (row: GradebookStudentDto, column: GradebookColumnDto) => `${studentShort(row.student)}, ${columnLabel(column)}`;

/**
 * Оцінки й позначки з тексту в клітинки (`targets` — пари рядок/стовпець і текст). Незмінні клітинки
 * пропускаються; порожній текст у клітинці, куди писати не можна, — теж (так вставка діапазону через стовпець
 * чужої підгрупи не спотикається). Решта перешкод — `problems`.
 */
export function planValues(snapshot: GridSnapshot, targets: ReadonlyArray<{ row: number; col: number; text: string }>): ChangePlan {
  const marks = [...snapshot.marks.values()];
  const changes: CellChange[] = [];
  const problems: CellProblem[] = [];
  for (const { row: rowIndex, col, text } of targets) {
    const row = snapshot.students[rowIndex - 1];
    const column = snapshot.columns[col];
    if (!row || !column) continue;
    const current = cellValueOf(snapshot.entries.get(entryKey(column.id, row.student.id)), snapshot.marks);
    const parsed = parseCellInput(text, marks, current?.markCode ?? null);
    if (!parsed.ok) {
      problems.push({ row: rowIndex, col, cell: cellName(row, column), text, reason: parsed.error });
      continue;
    }
    const next = applyPatch(current, parsed.patch);
    if (sameValue(current, next)) continue;
    const blocker = cellBlocker(row, column);
    if (blocker) {
      if (text.trim() !== '' || current !== null) problems.push({ row: rowIndex, col, cell: cellName(row, column), text, reason: blocker });
      continue;
    }
    changes.push({ columnId: column.id, studentId: row.student.id, patch: parsed.patch });
  }
  return { changes, problems };
}

/**
 * Вставка TSV у виділення: одна клітинка заповнює все виділення; прямокутник — з лівого верхнього кута
 * виділення (якщо виділення кратне йому за обома сторонами — повторюється, як у Google Таблицях). Що виходить
 * за край сітки, відкидається.
 */
export function planPaste(snapshot: GridSnapshot, rect: CellRect, matrix: readonly (readonly string[])[]): ChangePlan & { rect: CellRect } {
  const height = matrix.length;
  const width = Math.max(0, ...matrix.map((r) => r.length));
  if (height === 0 || width === 0) return { changes: [], problems: [], rect };
  const single = height === 1 && width === 1;
  const tiles = rectRows(rect) % height === 0 && rectCols(rect) % width === 0;
  const rows = single || tiles ? rectRows(rect) : height;
  const cols = single || tiles ? rectCols(rect) : width;
  const bottom = Math.min(snapshot.students.length, rect.top + rows - 1);
  const right = Math.min(snapshot.columns.length - 1, rect.left + cols - 1);
  const targets: Array<{ row: number; col: number; text: string }> = [];
  for (let row = rect.top; row <= bottom; row += 1) {
    for (let col = rect.left; col <= right; col += 1) {
      const text = matrix[(row - rect.top) % height]?.[(col - rect.left) % width] ?? '';
      targets.push({ row, col, text });
    }
  }
  return { ...planValues(snapshot, targets), rect: { top: rect.top, left: rect.left, bottom, right } };
}

/** Текст клітинки сітки (оцінка й позначка) за позицією. */
export function textAt(snapshot: GridSnapshot, row: number, col: number): string {
  const student = snapshot.students[row - 1];
  const column = snapshot.columns[col];
  if (!student || !column) return '';
  return valueText(cellValueOf(snapshot.entries.get(entryKey(column.id, student.student.id)), snapshot.marks));
}

/** Виділення як TSV (Ctrl+C): клітинки поза підгрупою — порожні. */
export function copyRect(snapshot: GridSnapshot, rect: CellRect): string {
  const rows: string[][] = [];
  for (let row = rect.top; row <= rect.bottom; row += 1) {
    const line: string[] = [];
    for (let col = rect.left; col <= rect.right; col += 1) {
      const student = snapshot.students[row - 1];
      const column = snapshot.columns[col];
      line.push(student && column && cellScope(student, column) === 'ok' ? textAt(snapshot, row, col) : '');
    }
    rows.push(line);
  }
  return toTsv(rows);
}

/**
 * Ctrl+D: верхній рядок виділення — у рядки під ним, у кожному стовпці; одна клітинка (чи один рядок) бере
 * значення з рядка над виділенням, як у таблицях.
 */
export function planFillDown(snapshot: GridSnapshot, rect: CellRect): ChangePlan {
  const sourceRow = rect.top === rect.bottom ? rect.top - 1 : rect.top;
  const firstTarget = rect.top === rect.bottom ? rect.top : rect.top + 1;
  if (sourceRow < 1) return { changes: [], problems: [] };
  const targets: Array<{ row: number; col: number; text: string }> = [];
  for (let col = rect.left; col <= rect.right; col += 1) {
    const text = textAt(snapshot, sourceRow, col);
    for (let row = firstTarget; row <= rect.bottom; row += 1) targets.push({ row, col, text });
  }
  return planValues(snapshot, targets);
}

/** Delete: прибрати оцінки й позначки виділення (коментар і мітка лишаються). */
export function planClear(snapshot: GridSnapshot, rect: CellRect): ChangePlan {
  const targets: Array<{ row: number; col: number; text: string }> = [];
  for (let row = rect.top; row <= rect.bottom; row += 1) {
    for (let col = rect.left; col <= rect.right; col += 1) targets.push({ row, col, text: '' });
  }
  const plan = planValues(snapshot, targets);
  return plan;
}

/** Той самий текст у всі клітинки виділення (Ctrl+Enter у редакторі). */
export function planFillRect(snapshot: GridSnapshot, rect: CellRect, text: string): ChangePlan {
  const targets: Array<{ row: number; col: number; text: string }> = [];
  for (let row = rect.top; row <= rect.bottom; row += 1) {
    for (let col = rect.left; col <= rect.right; col += 1) targets.push({ row, col, text });
  }
  return planValues(snapshot, targets);
}

/** Інше поле (коментар, мітка) у клітинки виділення, куди можна писати; незмінні пропускаються. */
export function planField(snapshot: GridSnapshot, rect: CellRect, patch: Pick<CellPatch, 'comment' | 'labelId' | 'commentPublic'>): ChangePlan {
  const changes: CellChange[] = [];
  const problems: CellProblem[] = [];
  for (let row = rect.top; row <= rect.bottom; row += 1) {
    for (let col = rect.left; col <= rect.right; col += 1) {
      const student = snapshot.students[row - 1];
      const column = snapshot.columns[col];
      if (!student || !column) continue;
      const current = cellValueOf(snapshot.entries.get(entryKey(column.id, student.student.id)), snapshot.marks);
      const next = applyPatch(current, patch);
      if (sameValue(current, next)) continue;
      const blocker = cellBlocker(student, column);
      if (blocker) {
        if (cellScope(student, column) === 'ok') problems.push({ row, col, cell: cellName(student, column), text: '', reason: blocker });
        continue;
      }
      changes.push({ columnId: column.id, studentId: student.student.id, patch });
    }
  }
  return { changes, problems };
}
