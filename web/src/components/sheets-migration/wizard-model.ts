/**
 * Pure rules of the Sheets migration wizard (A-01): how a sheet column and a student row read, what the teacher's
 * changes send, and what the tinted preview holds. The server stays the source of truth (every change is re-checked
 * with `dryRun`); these helpers only make the change visible at once.
 */
import {
  SURE_CONFIDENCE,
  type SheetsCellDto,
  type SheetsCellState,
  type SheetsColumnDto,
  type SheetsOverrides,
  type SheetsPreviewDto,
  type SheetsStudentRowDto,
  type SheetsSummaryDto,
  type SheetsTargetDto,
} from '@/api/sheets-migration';
import type { Uuid } from '@/api/types';
import { COLUMN_KIND_LABEL } from '@/components/gradebook/grid-model';
import { formatNumericDate, formatShortWeekdayDate } from '@/lib/date';
import { countLabel, plural } from '@/lib/labels';

export type WizardStep = 'file' | 'columns' | 'students' | 'check' | 'done';
export const WIZARD_STEPS: ReadonlyArray<{ step: Exclude<WizardStep, 'done'>; label: string }> = [
  { step: 'file', label: 'Файл' },
  { step: 'columns', label: 'Стовпці' },
  { step: 'students', label: 'Студенти' },
  { step: 'check', label: 'Перевірка' },
];

export const CELL_FORMS = ['клітинка', 'клітинки', 'клітинок'] as const;
export const CELL_FORMS_ACC = ['клітинку', 'клітинки', 'клітинок'] as const;
export const COLUMN_FORMS = ['стовпець', 'стовпці', 'стовпців'] as const;
export const STUDENT_FORMS = ['студент', 'студенти', 'студентів'] as const;
const GRADE_FORMS = ['оцінку', 'оцінки', 'оцінок'] as const;
const MARK_FORMS = ['позначку', 'позначки', 'позначок'] as const;

/** The teacher's changes: sheet column index → target (null: leave out); sheet row → student (null: leave out). */
export interface WizardOverrides {
  columns: ReadonlyMap<number, Uuid | null>;
  students: ReadonlyMap<number, Uuid | null>;
}

export const NO_OVERRIDES: WizardOverrides = { columns: new Map(), students: new Map() };

export function toRequestOverrides(overrides: WizardOverrides): SheetsOverrides {
  return {
    columns: [...overrides.columns].map(([index, targetColumnId]) => ({ index, targetColumnId })),
    students: [...overrides.students].map(([row, studentId]) => ({ row, studentId })),
  };
}

/** A stable key of the changes: a different key means the last server check is stale. */
export function overridesKey(overrides: WizardOverrides, overwrite: boolean): string {
  const columns = [...overrides.columns].sort(([a], [b]) => a - b);
  const students = [...overrides.students].sort(([a], [b]) => a - b);
  return JSON.stringify([columns, students, overwrite]);
}

// ───────────────────────── Columns ─────────────────────────

export const isPlaced = (column: Pick<SheetsColumnDto, 'status' | 'targetColumnId'>): boolean =>
  column.targetColumnId !== null && column.status !== 'SKIPPED' && column.status !== 'UNRESOLVED';

/** How sure the placement is, as a word and a shape (DESIGN §3.3: shape and word first, colour second). */
export type ColumnTone = 'sure' | 'check' | 'moved' | 'missing' | 'skipped' | 'manual';

export function columnTone(column: SheetsColumnDto): ColumnTone {
  if (column.status === 'MANUAL') return 'manual';
  if (column.status === 'SKIPPED') return 'skipped';
  if (column.status === 'UNRESOLVED' || column.targetColumnId === null) return 'missing';
  if (column.confidence < SURE_CONFIDENCE) return 'check';
  if (column.status === 'TIMETABLE') return 'moved';
  return 'sure';
}

export const TONE_WORD: Readonly<Record<ColumnTone, string>> = {
  sure: 'Напевно',
  check: 'Перевірте',
  moved: 'Зсунуто за розкладом',
  missing: 'Пару не знайдено',
  skipped: 'Не переносимо',
  manual: 'Ваш вибір',
};

/** Columns the teacher should look at: not placed, or placed without certainty. */
export const needsLook = (column: SheetsColumnDto): boolean => {
  const tone = columnTone(column);
  return tone === 'missing' || tone === 'check';
};

/**
 * The preview's columns with the teacher's changes applied right away (the server confirms them on the next
 * check): a target makes the column MANUAL, `null` makes it SKIPPED.
 */
export function effectiveColumns(columns: readonly SheetsColumnDto[], targets: readonly SheetsTargetDto[], overrides: WizardOverrides): SheetsColumnDto[] {
  const byId = new Map(targets.map((t) => [t.id, t]));
  return columns.map((column) => {
    if (!overrides.columns.has(column.index)) return column;
    const targetId = overrides.columns.get(column.index) ?? null;
    if (column.status === 'MANUAL' && column.targetColumnId === targetId) return column;
    if (targetId === null) return { ...column, status: 'SKIPPED', targetColumnId: null, date: null, pair: null, note: null };
    const target = byId.get(targetId);
    return { ...column, status: 'MANUAL', targetColumnId: targetId, date: target?.kind === 'LESSON' ? target.date : null, pair: target?.pair ?? null, confidence: 1, note: null };
  });
}

/**
 * Points sheet column `index` at `targetId`. A gradebook column takes one sheet column, so the column that held
 * the target before is left out (its letter comes back to say so).
 */
export function assignTarget(
  overrides: WizardOverrides,
  columns: readonly SheetsColumnDto[],
  targets: readonly SheetsTargetDto[],
  index: number,
  targetId: Uuid | null,
): { overrides: WizardOverrides; displaced: string | null } {
  const next = new Map(overrides.columns);
  next.set(index, targetId);
  let displaced: string | null = null;
  if (targetId !== null) {
    const holder = effectiveColumns(columns, targets, overrides).find((c) => c.index !== index && isPlaced(c) && c.targetColumnId === targetId);
    if (holder) {
      next.set(holder.index, null);
      displaced = holder.letter;
    }
  }
  return { overrides: { ...overrides, columns: next }, displaced };
}

/** «Чт, 24.09 · 2 пара», «Модуль 1 · 29.10», with the subgroup when the column belongs to one. */
export function targetLabel(target: Pick<SheetsTargetDto, 'kind' | 'date' | 'pair' | 'title' | 'subgroup'>): string {
  const parts: string[] = [];
  if (target.kind === 'LESSON' && target.date) {
    parts.push(formatShortWeekdayDate(target.date));
    if (target.pair !== null) parts.push(`${target.pair} пара`);
  } else {
    parts.push(target.title?.trim() || KIND_TITLE[target.kind] || 'Стовпець журналу');
    if (target.date) parts.push(formatShortWeekdayDate(target.date).split(', ')[1] ?? '');
  }
  if (target.subgroup > 0) parts.push(`${target.subgroup} п/г`);
  return parts.filter(Boolean).join(' · ');
}

const KIND_TITLE: Readonly<Record<string, string>> = COLUMN_KIND_LABEL;

/** What the column of the sheet is, for its row: «C · 24.вер.». */
export const sheetColumnName = (column: Pick<SheetsColumnDto, 'letter' | 'header'>): string =>
  column.header.trim() ? `${column.letter} · ${column.header.trim()}` : column.letter;

/**
 * Targets for the picker: writable ones, nearest to the sheet's own date first (so the right lesson is on top),
 * then in journal order.
 */
export function rankedTargets(targets: readonly SheetsTargetDto[], column: Pick<SheetsColumnDto, 'sheetDate' | 'date' | 'kind'>): SheetsTargetDto[] {
  const anchor = column.sheetDate ?? column.date;
  const distance = (t: SheetsTargetDto) => (anchor && t.date ? Math.abs(Date.parse(t.date) - Date.parse(anchor)) / 86_400_000 : Number.POSITIVE_INFINITY);
  const wantsOwn = column.kind === 'CONTROL_PERIOD' || column.kind === 'MODULE' || column.kind === 'EXAM' || column.kind === 'SEMESTER';
  return targets
    .filter((t) => t.writable)
    .map((t, order) => ({ t, order }))
    .sort((a, b) => {
      if (wantsOwn) {
        const own = Number(a.t.kind === 'LESSON') - Number(b.t.kind === 'LESSON');
        if (own !== 0) return own;
      }
      const d = distance(a.t) - distance(b.t);
      return Number.isFinite(d) && d !== 0 ? d : a.order - b.order;
    })
    .map(({ t }) => t);
}

/** One sentence over the columns: «Розставили 9 з 13 стовпців. 2 варто перевірити.» */
export function columnsSentence(columns: readonly SheetsColumnDto[]): string {
  const dataColumns = columns.filter((c) => c.kind !== 'NUMBER' && c.kind !== 'AVERAGE' && c.filled > 0);
  const placed = dataColumns.filter(isPlaced).length;
  const look = columns.filter(needsLook).length;
  const head = `Розставили ${placed} з ${countLabel(dataColumns.length, ['стовпця', 'стовпців', 'стовпців'])} з оцінками.`;
  if (look === 0) return `${head} Усе на своїх місцях — можна йти далі.`;
  return `${head} ${look === 1 ? 'Один варто перевірити' : `${look} варто перевірити`}: натисніть на стовпець, щоб вибрати пару.`;
}

// ───────────────────────── Students ─────────────────────────

export type RowDecision = 'sure' | 'confirm' | 'missing' | 'chosen' | 'skipped' | 'merged';

/** How a sheet row ends up, with the teacher's change applied. */
export function rowDecision(row: SheetsStudentRowDto, overrides: WizardOverrides): { decision: RowDecision; studentId: Uuid | null } {
  if (row.mergedInto !== null) return { decision: 'merged', studentId: row.studentId };
  if (overrides.students.has(row.row)) {
    const studentId = overrides.students.get(row.row) ?? null;
    return { decision: studentId ? 'chosen' : 'skipped', studentId };
  }
  if (row.match === 'SKIPPED') return { decision: 'skipped', studentId: null };
  if (row.match === 'MANUAL') return { decision: 'chosen', studentId: row.studentId };
  if (row.needsConfirmation || row.match === 'FUZZY') return { decision: 'confirm', studentId: row.studentId };
  if (row.match === 'NONE' || row.studentId === null) return { decision: 'missing', studentId: null };
  return { decision: 'sure', studentId: row.studentId };
}

export interface StudentSections {
  /** Rows the teacher decides: fuzzy and unmatched ones, and those already decided by hand (so they can change). */
  attention: SheetsStudentRowDto[];
  sure: SheetsStudentRowDto[];
  merged: SheetsStudentRowDto[];
  /** Roster students no row goes to. */
  absent: Array<{ id: Uuid; name: string }>;
  /** Rows still waiting for a decision (fuzzy, not confirmed). */
  open: number;
}

export function studentSections(preview: { students: readonly SheetsStudentRowDto[]; roster: readonly SheetsPreviewDto['roster'][number][] }, overrides: WizardOverrides): StudentSections {
  const attention: SheetsStudentRowDto[] = [];
  const sure: SheetsStudentRowDto[] = [];
  const merged: SheetsStudentRowDto[] = [];
  const used = new Set<Uuid>();
  let open = 0;
  for (const row of preview.students) {
    const { decision, studentId } = rowDecision(row, overrides);
    if (decision === 'merged') merged.push(row);
    else if (decision === 'sure' && !overrides.students.has(row.row)) sure.push(row);
    else attention.push(row);
    if (decision === 'confirm') open += 1;
    if (studentId && decision !== 'confirm') used.add(studentId);
  }
  const absent = preview.roster.filter((s) => !used.has(s.id));
  return { attention, sure, merged, absent, open };
}

// ───────────────────────── The tinted preview ─────────────────────────

export interface PreviewGrid {
  columns: SheetsColumnDto[];
  rows: Array<{ row: number; name: string; studentName: string | null }>;
  cell: (row: number, index: number) => SheetsCellDto | undefined;
}

/** Placed columns in journal order and the rows that have at least one cell. */
export function previewGrid(preview: Pick<SheetsPreviewDto, 'columns' | 'students' | 'cells' | 'roster'>): PreviewGrid {
  const cells = new Map(preview.cells.map((c) => [`${c.row}:${c.index}`, c]));
  const withCells = new Set(preview.cells.map((c) => c.index));
  const columns = preview.columns
    .filter((c) => isPlaced(c) && withCells.has(c.index))
    .sort((a, b) => (a.date ?? '9999').localeCompare(b.date ?? '9999') || (a.pair ?? 0) - (b.pair ?? 0) || a.index - b.index);
  const rowsWithCells = new Set(preview.cells.map((c) => c.row));
  const names = new Map(preview.roster.map((s) => [s.id, s.name]));
  const rows = preview.students
    .filter((s) => rowsWithCells.has(s.row))
    .map((s) => ({ row: s.row, name: s.name, studentName: s.studentId ? (names.get(s.studentId) ?? null) : null }));
  return { columns, rows, cell: (row, index) => cells.get(`${row}:${index}`) };
}

export const CELL_STATE_WORD: Readonly<Record<SheetsCellState, string>> = {
  NEW: 'нова',
  OVERWRITE: 'замінить наявну',
  SAME: 'вже є в журналі',
  KEPT: 'у журналі інше значення, лишаємо його',
  INVALID: 'не підходить для журналу',
  SKIPPED: 'не переносимо',
};

/** «Перенесемо 112 оцінок і 18 позначок, 4 з них замінять наявні.» */
export function writesSentence(summary: Pick<SheetsSummaryDto, 'writes' | 'grades' | 'marks' | 'overwrites'>): string {
  if (summary.writes === 0) return 'Нічого переносити: усе вже є в журналі або пропущено.';
  const parts = [summary.grades > 0 ? countLabel(summary.grades, GRADE_FORMS) : null, summary.marks > 0 ? countLabel(summary.marks, MARK_FORMS) : null].filter(Boolean);
  const head = `Перенесемо ${parts.join(' і ')}`;
  return summary.overwrites > 0 ? `${head}, ${summary.overwrites} з них ${plural(summary.overwrites, ['замінить', 'замінять', 'замінять'])} наявні.` : `${head}.`;
}

const SKIP_WORDS: Readonly<Record<string, readonly [string, string, string]>> = {
  INVALID: ['має значення, якого журнал не знає', 'мають значення, яких журнал не знає', 'мають значення, яких журнал не знає'],
  UNCHANGED: ['вже є в журналі', 'вже є в журналі', 'вже є в журналі'],
  KEPT_EXISTING: ['має в журналі інше значення', 'мають у журналі інші значення', 'мають у журналі інші значення'],
  NOT_MEMBER: ['припадає на час поза групою', 'припадають на час поза групою', 'припадають на час поза групою'],
  OTHER_SUBGROUP: ['належить іншій підгрупі', 'належать іншій підгрупі', 'належать іншій підгрупі'],
  NOT_STARTED: ['припадає на пару, що ще не почалася', 'припадають на пари, що ще не почалися', 'припадають на пари, що ще не почалися'],
  DUPLICATE_CONFLICT: ['суперечить повтору рядка', 'суперечать повторам рядків', 'суперечать повторам рядків'],
};

/** «3 клітинки мають у журналі інші значення» per reason, biggest first; unknown reasons are named generically. */
export function skippedLines(skipped: Readonly<Record<string, number>>): string[] {
  return Object.entries(skipped)
    .filter(([, count]) => count > 0)
    .sort(([, a], [, b]) => b - a)
    .map(([reason, count]) => {
      const words = SKIP_WORDS[reason];
      return words ? `${countLabel(count, CELL_FORMS)} ${plural(count, words)}` : `${countLabel(count, CELL_FORMS)} пропущено`;
    });
}

// ───────────────────────── Time ─────────────────────────

const timeFormat = new Intl.DateTimeFormat('uk-UA', { timeZone: 'Europe/Kyiv', hour: '2-digit', minute: '2-digit' });
const dateFormat = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv', year: 'numeric', month: '2-digit', day: '2-digit' });

/** «12.12.2026 о 18:20» in Kyiv time. */
export function whenText(instant: string): string {
  const date = new Date(instant);
  return `${formatNumericDate(dateFormat.format(date))} о ${timeFormat.format(date)}`;
}
