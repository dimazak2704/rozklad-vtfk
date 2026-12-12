/**
 * Журнал на телефоні (J-09, lane 2-2) без React: що можна поставити в клітинку, як дотик до оцінки чи позначки
 * міняє значення, підписи «каруселі» стовпців і хронологія одного студента. Сторінка лише збирає з цього зміни
 * клітинок і віддає їх тому самому записувачу, що й сітка (`useGradebookWriter`, джерело PHONE).
 */
import type {
  GradebookColumnDto,
  GradebookControlPeriodRef,
  GradebookDto,
  GradebookEntryDto,
  GradebookMarkDto,
  GradebookStudentDto,
  Uuid,
} from '@/api/types';
import { entryKey } from '@/api/gradebook';
import { formatShortWeekdayDate, type KyivClock } from '@/lib/date';
import { controlPeriodLabel } from '../control-period';
import { cellBlocker, cellValueOf, selectableMark, valueText, type CellPatch, type CellValue } from '../editing';
import { cellScope, isFutureColumn, rowSummary, subgroupOn, type GradeScaleRange, type RowSummary } from '../grid-model';

// ───────────────────────── Подання ─────────────────────────

/** `?view=col` (типово) — один стовпець списком студентів; `?view=student` — усі стовпці одного студента. */
export type PhoneView = 'col' | 'student';

export function parsePhoneView(raw: string | null): PhoneView {
  return raw === 'student' ? 'student' : 'col';
}

/** Студент з адреси (`?student=`), якщо він є серед рядків; інакше перший. */
export function pickStudent(students: readonly GradebookStudentDto[], raw: string | null): GradebookStudentDto | undefined {
  return students.find((row) => row.student.id === raw) ?? students[0];
}

// ───────────────────────── Чи можна писати ─────────────────────────

/** Текст, коли студент поза підгрупами, які я веду (D-F2, як `EntryBatchService` у core). */
export const OTHER_SUBGROUP_TEXT = 'Студент в іншій підгрупі: його оцінки ставить викладач тієї підгрупи.';

/**
 * Чому в клітинку не пишуть з телефона (null — можна): ті самі перешкоди, що в сітці (`cellBlocker`), плюс правило
 * підгруп (D-F2): хто веде лише підгрупу N, не пише студентам поза нею навіть у стовпець усієї групи. Сервер
 * однаково перевіряє все сам; тут — щоб не відкривати шторку, яка закінчиться відмовою.
 */
export function phoneBlocker(row: GradebookStudentDto, column: GradebookColumnDto, writeSubgroups: readonly number[] | undefined): string | null {
  const blocker = cellBlocker(row, column);
  if (blocker) return blocker;
  if (writeSubgroups && writeSubgroups.length > 0 && column.subgroupNumber === 0) {
    const subgroup = subgroupOn(row.subgroups, column.date);
    if (subgroup === null || !writeSubgroups.includes(subgroup)) return OTHER_SUBGROUP_TEXT;
  }
  return null;
}

// ───────────────────────── Оцінки й позначки ─────────────────────────

/** Найбільша шкала, оцінки якої ще вміщаються кнопками (12 — сітка 4 × 3); 100-бальну набирають числом. */
const BUTTONS_MAX = 12;

/**
 * Оцінки кнопками для шкали журналу, від найвищої (її ставлять найчастіше, вона ближче до великого пальця):
 * 5…1 чи 12…1. null — шкала завелика (0–100) або невідома: тоді оцінку набирають числом.
 */
export function gradeButtons(scale: GradeScaleRange | null): number[] | null {
  if (!scale || scale.max - scale.min + 1 > BUTTONS_MAX) return null;
  const values: number[] = [];
  for (let grade = scale.max; grade >= scale.min; grade -= 1) values.push(grade);
  return values;
}

/** Позначки для вибору: активні мої й коледжу; спершу пропуски («н»), далі решта, у порядку довідника. */
export function pickerMarks(marks: readonly GradebookMarkDto[]): GradebookMarkDto[] {
  return marks.filter(selectableMark).sort((a, b) => Number(b.absence) - Number(a.absence) || a.position - b.position);
}

const isAbsence = (marks: readonly GradebookMarkDto[], code: string | null): boolean =>
  code !== null && marks.some((mark) => mark.code === code && mark.absence);

/**
 * Дотик до оцінки. Пропуск і оцінка взаємовиключні: оцінка прибирає «н», але лишає не-пропускову позначку
 * («5 доп»). Повторний дотик до тієї самої оцінки знімає її.
 */
export function gradePatch(current: CellValue | null, grade: number, marks: readonly GradebookMarkDto[]): CellPatch {
  if (current?.grade === grade) return { grade: null };
  const mark = current?.markCode ?? null;
  return { grade, markCode: mark !== null && !isAbsence(marks, mark) ? mark : null };
}

/**
 * Дотик до позначки. Пропуск прибирає оцінку (студента не було), інша позначка стає поруч з оцінкою.
 * Повторний дотик до тієї самої позначки знімає її.
 */
export function markPatch(current: CellValue | null, code: string, marks: readonly GradebookMarkDto[]): CellPatch {
  if (current?.markCode === code) return { markCode: null };
  return isAbsence(marks, code) ? { grade: null, markCode: code } : { markCode: code };
}

/** Набране число → оцінка шкали або текст помилки. */
export function parseTypedGrade(text: string, scale: GradeScaleRange | null): { ok: true; grade: number } | { ok: false; error: string } {
  const trimmed = text.trim();
  if (!/^\d{1,3}$/u.test(trimmed)) return { ok: false, error: 'Напишіть оцінку числом.' };
  const grade = Number(trimmed);
  if (scale && (grade < scale.min || grade > scale.max)) return { ok: false, error: `Оцінка в цьому журналі — від ${scale.min} до ${scale.max}.` };
  return { ok: true, grade };
}

/**
 * Клавіатура в шторці (планшет з клавіатурою, читач екрана): цифри набирають оцінку. Набране вже не може
 * стати більшою оцінкою шкали (на «5» з 1–5 чи на «12») — ставимо одразу, інакше чекаємо наступну цифру.
 */
export function typedGradeComplete(buffer: string, scale: GradeScaleRange | null): boolean {
  if (!scale) return false;
  return Number(`${buffer}0`) > scale.max;
}

/** «Студент01 І.: 5», «…: н», «…: порожньо» — підпис кроку скасування й сповіщення. */
export function writeLabel(studentName: string, value: CellValue | null): string {
  const text = valueText(value);
  return `${studentName}: ${text || 'порожньо'}`;
}

// ───────────────────────── Карусель стовпців ─────────────────────────

export interface ColumnChip {
  id: Uuid;
  /** Велике: «19.11», «КП1», «Модуль 1». */
  title: string;
  /** Мале під ним: «3 пара», «1 пг», «до 31.10». */
  caption: string;
  today: boolean;
  future: boolean;
  orphaned: boolean;
  /** Повна назва для читача екрана: «Чт, 19.11, 3 пара, сьогодні». */
  label: string;
}

const dayMonth = (iso: string) => `${iso.slice(8, 10)}.${iso.slice(5, 7)}`;

export function columnChip(column: GradebookColumnDto, ref: GradebookControlPeriodRef | undefined, clock: Pick<KyivClock, 'date' | 'minutes'>): ColumnChip {
  const today = column.date === clock.date;
  const future = isFutureColumn(column, clock);
  const orphaned = column.state === 'ORPHANED';
  let title: string;
  let caption: string;
  if (column.kind === 'LESSON') {
    title = dayMonth(column.date);
    caption = `${column.pair ?? ''} пара${column.subgroupNumber > 0 ? ` · ${column.subgroupNumber} пг` : ''}`;
  } else if (column.kind === 'CONTROL_PERIOD') {
    title = controlPeriodLabel(column, ref);
    caption = `до ${dayMonth(column.date)}`;
  } else {
    title = column.shortTitle ?? column.title ?? 'Стовпець';
    caption = dayMonth(column.date);
  }
  // спершу видимий текст чипа (title, caption), щоб голосове керування знаходило чип за тим, що на ньому написано
  const parts = [`${title}, ${caption}`];
  if (column.kind === 'LESSON') parts.push(formatShortWeekdayDate(column.date).split(',')[0] ?? '');
  if (today) parts.push('сьогодні');
  if (orphaned) parts.push('пари немає');
  else if (future) parts.push('попереду');
  return { id: column.id, title, caption, today, future, orphaned, label: parts.join(', ') };
}

/** Горизонтальний зсув, щоб чип опинився посередині смуги (не виходячи за її межі). */
export function centredScrollLeft(chipLeft: number, chipWidth: number, viewportWidth: number, scrollWidth: number): number {
  const wanted = chipLeft - (viewportWidth - chipWidth) / 2;
  return Math.max(0, Math.min(wanted, Math.max(0, scrollWidth - viewportWidth)));
}

/**
 * Свайп по списку → сусідній стовпець: −1 (праворуч, попередній), 1 (ліворуч, наступний) або 0. Рахується лише
 * виразно горизонтальний рух, щоб прокрутка списку вгору-вниз не перегортала стовпці.
 */
export function swipeDirection(dx: number, dy: number, threshold = 64): -1 | 0 | 1 {
  if (Math.abs(dx) < threshold || Math.abs(dx) < Math.abs(dy) * 2) return 0;
  return dx < 0 ? 1 : -1;
}

// ───────────────────────── Студент ─────────────────────────

export interface StudentAbsences {
  /** Скільки пар з позначкою пропуску. */
  pairs: number;
  /** Скільки академічних годин (позначка зі своїми годинами — її години, інакше години пари). */
  hours: number;
}

/** Пропуски студента серед показаних стовпців (лише пари, без прихованих). */
export function studentAbsences(gradebook: Pick<GradebookDto, 'entries' | 'marks' | 'hoursPerPair'>, columns: readonly GradebookColumnDto[], studentId: Uuid): StudentAbsences {
  const marks = new Map(gradebook.marks.map((mark) => [mark.id, mark]));
  const lessons = new Set(columns.filter((c) => c.kind === 'LESSON' && c.state !== 'HIDDEN').map((c) => c.id));
  let pairs = 0;
  let hours = 0;
  for (const entry of gradebook.entries) {
    if (entry.studentId !== studentId || !lessons.has(entry.columnId) || !entry.markId) continue;
    const mark = marks.get(entry.markId);
    if (!mark?.absence) continue;
    pairs += 1;
    hours += mark.absenceHours ?? gradebook.hoursPerPair;
  }
  return { pairs, hours };
}

/** Підсумок рядка студента — та сама функція, що й у сітці (`rowSummary`). */
export function studentSummary(
  gradebook: Pick<GradebookDto, 'entries' | 'marks'>,
  columns: readonly GradebookColumnDto[],
  studentId: Uuid,
  unsatisfactoryMax?: number,
): RowSummary {
  const entries = new Map(gradebook.entries.filter((e) => e.studentId === studentId).map((e) => [e.columnId, e]));
  const marks = new Map(gradebook.marks.map((mark) => [mark.id, mark]));
  return rowSummary(
    columns.map((column) => ({ column, entry: entries.get(column.id) })),
    marks,
    unsatisfactoryMax,
  );
}

export interface TimelineItem {
  column: GradebookColumnDto;
  entry: GradebookEntryDto | undefined;
  value: CellValue | null;
}

/**
 * Хронологія студента, новіші зверху: стовпці, що вже настали, у підгрупі студента й поки він у групі. Пари
 * попереду не показуємо — там ще нічого немає.
 */
export function studentTimeline(
  gradebook: Pick<GradebookDto, 'entries' | 'marks'>,
  columns: readonly GradebookColumnDto[],
  row: GradebookStudentDto,
  clock: Pick<KyivClock, 'date' | 'minutes'>,
): TimelineItem[] {
  const marks = new Map(gradebook.marks.map((mark) => [mark.id, mark]));
  const entries = new Map(gradebook.entries.filter((e) => e.studentId === row.student.id).map((e) => [entryKey(e.columnId, e.studentId), e]));
  const items: TimelineItem[] = [];
  for (const column of columns) {
    if (isFutureColumn(column, clock) || cellScope(row, column) !== 'ok') continue;
    const entry = entries.get(entryKey(column.id, row.student.id));
    items.push({ column, entry, value: cellValueOf(entry, marks) });
  }
  return items.reverse();
}

/** «4 пари, 8 год» з правильними відмінками. */
export function pairsText(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word = mod10 === 1 && mod100 !== 11 ? 'пара' : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'пари' : 'пар';
  return `${count} ${word}`;
}

/** «12 оцінок», «1 оцінка», «3 оцінки». */
export function gradesText(count: number): string {
  const mod10 = count % 10;
  const mod100 = count % 100;
  const word = mod10 === 1 && mod100 !== 11 ? 'оцінка' : mod10 >= 2 && mod10 <= 4 && (mod100 < 12 || mod100 > 14) ? 'оцінки' : 'оцінок';
  return `${count} ${word}`;
}
