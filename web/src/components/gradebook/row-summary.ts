/**
 * Підсумки рядків журналу на клієнті (J-08): середній бал, скільки оцінок, години пропусків і запізнення — для
 * закріплених стовпців праворуч, сортування за ними, правил підсвітки й пошуку студента (Ctrl+F). Середнє — ті
 * самі правила, що `rowSummary` (спільний фікстур з core); пропуски — як `JournalQueriesService.absenceHours`.
 */
import { entryKey } from '@/api/gradebook';
import type { GradebookColumnDto, GradebookEntryDto, GradebookMarkDto, GradebookStudentDto, Uuid } from '@/api/types';
import { memberOn, rowSummary, UNSATISFACTORY_MAX, type RowSummary } from './grid-model';

/** Вбудована позначка «в» (запізнився), `V2_200__journal_dictionaries`. */
export const LATE_MARK_ID = 'b1000000-0000-4000-8000-000000000002';

export interface RowStats extends RowSummary {
  /** Години пропусків (позначки-пропуски в активних парах, поки студент у групі). */
  absenceHours: number;
  /** З них — з поважної причини (позначка `excused`). */
  excusedHours: number;
  /** Запізнення («в»). */
  lates: number;
}

/** Стовпець рахує пропуски: пара (не власний стовпець і не КП), що є в розкладі (не прихована, не без пари). */
const countsAbsence = (column: Pick<GradebookColumnDto, 'kind' | 'state'>) => column.kind === 'LESSON' && column.state === 'ACTIVE';

/** Підсумок одного рядка за стовпцями, що зараз на екрані (діапазон КП і підгрупа вже застосовані). */
export function rowStats(
  row: GradebookStudentDto,
  columns: readonly GradebookColumnDto[],
  entries: ReadonlyMap<string, Pick<GradebookEntryDto, 'grade' | 'markId'>>,
  marks: ReadonlyMap<Uuid, Pick<GradebookMarkDto, 'absence' | 'absenceHours' | 'excused' | 'averageMode' | 'numericValue'>>,
  hoursPerPair: number,
  unsatisfactoryMax: number = UNSATISFACTORY_MAX.FIVE,
): RowStats {
  const id = row.student.id;
  const cells = columns.map((column) => ({ column, entry: entries.get(entryKey(column.id, id)) }));
  let absenceHours = 0;
  let excusedHours = 0;
  let lates = 0;
  for (const { column, entry } of cells) {
    if (!entry?.markId || !countsAbsence(column) || !memberOn(row, column.date)) continue;
    if (entry.markId === LATE_MARK_ID) lates += 1;
    const mark = marks.get(entry.markId);
    if (!mark?.absence) continue;
    const hours = mark.absenceHours ?? hoursPerPair;
    absenceHours += hours;
    if (mark.excused) excusedHours += hours;
  }
  return { ...rowSummary(cells, marks, unsatisfactoryMax), absenceHours, excusedHours, lates };
}

/** Підсумки всіх рядків: studentId → підсумок. */
export function statsByStudent(
  students: readonly GradebookStudentDto[],
  columns: readonly GradebookColumnDto[],
  entries: ReadonlyMap<string, GradebookEntryDto>,
  marks: readonly GradebookMarkDto[],
  hoursPerPair: number,
  unsatisfactoryMax?: number,
): Map<Uuid, RowStats> {
  const byId = new Map(marks.map((mark) => [mark.id, mark]));
  return new Map(students.map((row) => [row.student.id, rowStats(row, columns, entries, byId, hoursPerPair, unsatisfactoryMax)]));
}

// ───────────────────────── Сортування ─────────────────────────

export type SummaryKey = 'average' | 'graded' | 'absences' | 'lates';
export type SortDirection = 'asc' | 'desc';
export interface SummarySort {
  key: SummaryKey;
  direction: SortDirection;
}

export const SUMMARY_KEYS: readonly SummaryKey[] = ['average', 'graded', 'absences', 'lates'];

/** Заголовок стовпця (коротко) і повна назва для читача екрана й підказки. */
export const SUMMARY_TEXT: Readonly<Record<SummaryKey, { short: string; full: string }>> = {
  average: { short: 'Сер.', full: 'Середній бал' },
  graded: { short: 'Оцін.', full: 'Скільки оцінок' },
  absences: { short: 'Пр., год', full: 'Пропуски, годин' },
  lates: { short: 'Зап.', full: 'Запізнення' },
};

/** Перший клік: пропуски й запізнення — спершу найбільші, середній і кількість — спершу найменші (ризик угорі). */
const FIRST_DIRECTION: Readonly<Record<SummaryKey, SortDirection>> = { average: 'asc', graded: 'asc', absences: 'desc', lates: 'desc' };

/** `?sort=absences-desc` → сортування; щось інше — null (порядок списку групи). */
export function parseSort(raw: string | null): SummarySort | null {
  const [key, direction] = (raw ?? '').split('-');
  if (!SUMMARY_KEYS.includes(key as SummaryKey) || (direction !== 'asc' && direction !== 'desc')) return null;
  return { key: key as SummaryKey, direction };
}

export const sortParam = (sort: SummarySort | null): string | null => (sort ? `${sort.key}-${sort.direction}` : null);

/** Клік по заголовку: перший напрямок → протилежний → без сортування (порядок списку). */
export function nextSort(current: SummarySort | null, key: SummaryKey): SummarySort | null {
  const first = FIRST_DIRECTION[key];
  if (current?.key !== key) return { key, direction: first };
  return current.direction === first ? { key, direction: first === 'asc' ? 'desc' : 'asc' } : null;
}

function valueOf(stats: RowStats | undefined, key: SummaryKey): number | null {
  if (!stats) return null;
  switch (key) {
    case 'average':
      return stats.average;
    case 'graded':
      return stats.gradedCount;
    case 'absences':
      return stats.absenceHours;
    case 'lates':
      return stats.lates;
  }
}

/** Рядки в порядку сортування; рівні й без середнього — за списком групи, без середнього завжди внизу. */
export function sortStudents(students: readonly GradebookStudentDto[], stats: ReadonlyMap<Uuid, RowStats>, sort: SummarySort | null): GradebookStudentDto[] {
  if (!sort) return [...students];
  const sign = sort.direction === 'asc' ? 1 : -1;
  return [...students].sort((a, b) => {
    const left = valueOf(stats.get(a.student.id), sort.key);
    const right = valueOf(stats.get(b.student.id), sort.key);
    if (left === null || right === null) {
      if (left !== right) return left === null ? 1 : -1;
    } else if (left !== right) return (left - right) * sign;
    return a.position - b.position;
  });
}

// ───────────────────────── Підсвітка рядків ─────────────────────────

export type HighlightRule = 'risk' | 'absences';

/** Частка годин пар періоду, з якої пропуски підсвічуються: чверть, як «увага» у кураторських правилах. */
export const ABSENCE_HIGHLIGHT_SHARE = 0.25;

/** Чому рядок підсвічено; правила в порядку важливості (тло рядка — за першим). */
export function highlightRules(stats: RowStats | undefined, unsatisfactoryMax: number, passedHours: number): HighlightRule[] {
  if (!stats) return [];
  const rules: HighlightRule[] = [];
  // середній нижче «задовільно»: на п'ятибальній — менше 3,00
  if (stats.average !== null && stats.average < unsatisfactoryMax + 1) rules.push('risk');
  if (passedHours > 0 && stats.absenceHours > 0 && stats.absenceHours >= passedHours * ABSENCE_HIGHLIGHT_SHARE) rules.push('absences');
  return rules;
}

/** Години пар, що вже минули (до сьогодні включно), серед стовпців на екрані: основа правила пропусків. */
export function passedLessonHours(columns: readonly GradebookColumnDto[], today: string, hoursPerPair: number): number {
  return columns.filter((column) => countsAbsence(column) && column.date <= today).length * hoursPerPair;
}

export const HIGHLIGHT_TEXT: Readonly<Record<HighlightRule, { swatch: string; sample: string; text: (threshold: string) => string }>> = {
  risk: { swatch: 'bg-danger-subtle text-danger', sample: '!', text: (threshold) => `червоний рядок — середній бал нижче ${threshold}` },
  absences: {
    swatch: 'bg-change-subtle text-change',
    sample: 'н',
    text: () => `жовтий рядок — пропущено чверть і більше годин пар, що вже минули`,
  },
};

/** «4,38», «12», «0» — число підсумку для клітинки. */
export function summaryText(stats: RowStats | undefined, key: SummaryKey): string {
  const value = valueOf(stats, key);
  if (value === null) return '—';
  return key === 'average' ? value.toFixed(2).replace('.', ',') : String(value);
}

// ───────────────────────── Пошук (Ctrl+F) ─────────────────────────

const fold = (text: string) => text.toLocaleLowerCase('uk').replace(/ʼ|’|'/gu, '').replace(/\s+/gu, ' ').trim();

/** Рядки, де ім'я (повне чи коротке) містить запит без огляду на регістр і апостроф; порожній запит — нічого. */
export function searchStudents(students: readonly GradebookStudentDto[], query: string): Uuid[] {
  const wanted = fold(query);
  if (wanted === '') return [];
  return students.filter((row) => fold(row.student.fullName).includes(wanted) || fold(row.student.shortName).includes(wanted)).map((row) => row.student.id);
}
