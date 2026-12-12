/**
 * Модель сітки журналу (PHASE-1-JOURNAL §7, §11.1): які стовпці й студенти видно у фільтрі підгрупи, чи
 * стосується клітинка студента, що в ній написано, як її прочитати вголос, і куди веде клавіша. Без React,
 * тож усе це перевіряють звичайні модульні тести.
 */
import type {
  ColumnColour,
  GradebookColorToken,
  GradebookColumnDto,
  GradebookColumnKind,
  GradebookDto,
  GradebookEntryDto,
  GradebookLabelDto,
  GradebookLessonLogDto,
  GradebookMarkDto,
  GradebookRole,
  GradebookStudentDto,
  GradebookSubgroupSpan,
  GradebookSummaryDto,
  GradeScale,
  IsoDate,
  StudentRef,
  Uuid,
} from '@/api/types';
import { compareIsoDates, formatInstantTime, formatNumericDate, formatWeekdayDate, timeToMinutes, todayInKyiv, type KyivClock } from '@/lib/date';
import { CHANGE_KIND_LABEL } from '@/lib/labels';

// ───────────────────────── Підписи ─────────────────────────

export const ROLE_LABEL: Record<GradebookRole, string> = {
  OWNER: 'Мій журнал',
  SUBSTITUTE: 'Заміна',
  CURATOR: 'Куратор',
  ADMIN: 'Адміністратор',
  VIEWER: 'Перегляд',
};

/** Тон бейджа ролі: заміна — бурштин, як заміни в розкладі; решта тихі. */
export const ROLE_TONE: Record<GradebookRole, 'neutral' | 'change' | 'room'> = {
  OWNER: 'neutral',
  SUBSTITUTE: 'change',
  CURATOR: 'room',
  ADMIN: 'neutral',
  VIEWER: 'room',
};

/** Ролі, що лише дивляться журнал: куратор і викладач групи з іншої дисципліни (D-F2). */
export const isReadOnlyRole = (role: GradebookRole | undefined): boolean => role === 'CURATOR' || role === 'VIEWER';

/** Невідома серверу роль (новіший бекенд) не ламає бейдж: показуємо «Перегляд». */
export const roleLabel = (role: GradebookRole): string => ROLE_LABEL[role] ?? ROLE_LABEL.VIEWER;
export const roleTone = (role: GradebookRole): 'neutral' | 'change' | 'room' => ROLE_TONE[role] ?? 'room';

// ───────────────────────── Шкала оцінок (D-F1) ─────────────────────────

export interface GradeScaleRange {
  scale: GradeScale;
  min: number;
  max: number;
}

export const GRADE_SCALES: Readonly<Record<GradeScale, GradeScaleRange>> = {
  FIVE: { scale: 'FIVE', min: 1, max: 5 },
  TWELVE: { scale: 'TWELVE', min: 1, max: 12 },
  HUNDRED: { scale: 'HUNDRED', min: 0, max: 100 },
};

/** Шкали в порядку вибору, з назвою для людини. */
export const GRADE_SCALE_LABEL: Readonly<Record<GradeScale, string>> = {
  FIVE: '5 балів (1–5)',
  TWELVE: '12 балів (1–12)',
  HUNDRED: '100 балів (0–100)',
};

/** Найвища незадовільна оцінка шкали (як `GradeScale.unsatisfactoryMax` у core): 2 з 5, 3 з 12, 59 зі 100. */
export const UNSATISFACTORY_MAX: Readonly<Record<GradeScale, number>> = { FIVE: 2, TWELVE: 3, HUNDRED: 59 };

/**
 * Шкала журналу: з журналу, інакше з рядка списку. null — сервер шкали не віддав (старіший бекенд): тоді межі
 * перевіряє лише сервер, а клієнт не вигадує їх.
 */
export function gradeScaleOf(gradebook: Pick<GradebookDto, 'scale' | 'gradebook'>): GradeScaleRange | null {
  if (gradebook.scale) return { scale: gradebook.scale.scale, min: gradebook.scale.min, max: gradebook.scale.max };
  const scale = gradebook.gradebook.gradeScale;
  return scale ? (GRADE_SCALES[scale] ?? null) : null;
}

/** «1–12» — у шапці журналу й у підказці редактора. */
export const scaleText = (range: GradeScaleRange): string => `${range.min}–${range.max}`;

/** Чому оцінка не входить у шкалу журналу (null — входить або шкала невідома). */
export function gradeOutOfScale(grade: number | null | undefined, range: GradeScaleRange | null): string | null {
  if (grade === null || grade === undefined || !range) return null;
  if (Number.isInteger(grade) && grade >= range.min && grade <= range.max) return null;
  return `Оцінка в цьому журналі — від ${range.min} до ${range.max}.`;
}

// ───────────────────────── Колір стовпця ─────────────────────────

/** Палітра кольорів стовпця в порядку вибору (як рядок кольорів у Sheets). */
export const COLUMN_COLOURS: readonly ColumnColour[] = ['red', 'orange', 'yellow', 'green', 'teal', 'blue', 'violet', 'pink'];

export const COLUMN_COLOUR_LABEL: Readonly<Record<ColumnColour, string>> = {
  red: 'Червоний',
  orange: 'Помаранчевий',
  yellow: 'Жовтий',
  green: 'Зелений',
  teal: 'Бірюзовий',
  blue: 'Синій',
  violet: 'Фіолетовий',
  pink: 'Рожевий',
};

/** Пояснення кольору в легенді — не довше за це (як `colourMeaning` на сервері). */
export const COLOUR_MEANING_MAX = 100;

/** Колір стовпця, який сітка вміє малювати; невідома назва (новіша палітра сервера) — як без кольору. */
export function columnColour(column: Pick<GradebookColumnDto, 'colour'>): ColumnColour | null {
  const colour = column.colour ?? null;
  return colour && (COLUMN_COLOURS as readonly string[]).includes(colour) ? colour : null;
}

export interface ColourLegendItem {
  colour: ColumnColour;
  /** Різні пояснення цього кольору (зазвичай одне). */
  meanings: string[];
}

/**
 * Кольори стовпців для легенди: лише ті, яким викладач дав пояснення (колір без пояснення — просто заливка,
 * як у Sheets), у порядку палітри.
 */
export function colourLegendOf(columns: readonly GradebookColumnDto[]): ColourLegendItem[] {
  const meanings = new Map<ColumnColour, Set<string>>();
  for (const column of columns) {
    const colour = columnColour(column);
    const meaning = column.colourMeaning?.trim();
    if (!colour || !meaning) continue;
    const set = meanings.get(colour) ?? new Set<string>();
    set.add(meaning);
    meanings.set(colour, set);
  }
  return COLUMN_COLOURS.filter((colour) => meanings.has(colour)).map((colour) => ({ colour, meanings: [...(meanings.get(colour) ?? [])] }));
}

/** Пояснення, яке цей колір уже має в журналі (щоб не набирати його вдруге для наступного стовпця). */
export function knownColourMeaning(columns: readonly GradebookColumnDto[], colour: ColumnColour): string | null {
  for (const column of columns) if (columnColour(column) === colour && column.colourMeaning?.trim()) return column.colourMeaning.trim();
  return null;
}

// ───────────────────────── Тема пари (D-F3) ─────────────────────────

/** Найдовша тема пари (`lesson_log.topic`). */
export const TOPIC_MAX = 500;

/** Тема пари (вільний текст, D-F3); порожня — null. */
export function lessonTopic(log: Pick<GradebookLessonLogDto, 'topic'> | undefined): string | null {
  const topic = log?.topic?.trim();
  return topic ? topic : null;
}

/**
 * Причини «лише читання» клітинок, які тему не зупиняють (як `LessonLogService.TOPIC_ALLOWED` у core): тему
 * планують наперед, ще до початку пари, і вона лишається в прихованому стовпці.
 */
const TOPIC_DESPITE: readonly string[] = ['PAIR_NOT_STARTED', 'COLUMN_HIDDEN'];

/**
 * Тему має лише пара (LESSON); змінює її той, хто пише в стовпець, — і до початку пари, — поки пара в розкладі.
 * Куратор, викладач-глядач, заміна поза своєю парою чи після строку теми не змінюють.
 */
export const topicEditable = (column: GradebookColumnDto): boolean =>
  column.kind === 'LESSON' && column.state !== 'ORPHANED' && (column.writable || TOPIC_DESPITE.includes(column.readOnlyReason ?? ''));

export const COLUMN_KIND_LABEL: Record<GradebookColumnKind, string> = {
  LESSON: 'Пара',
  CONTROL_PERIOD: 'Контрольний період',
  SEMESTER_FINAL: 'Підсумкова за семестр',
  EXAM: 'Екзамен',
  MODULE: 'Модуль',
  CONTROL: 'Контрольна робота',
  LAB: 'Лабораторна робота',
  COURSE_PROJECT: 'Курсовий проєкт',
  OTHER: 'Інший стовпець',
};

/** Чому стовпець лише для перегляду (коди `readOnlyReason` сервера). */
export const READ_ONLY_REASON_TEXT: Readonly<Record<string, string>> = {
  PAIR_NOT_STARTED: 'Пара ще не почалася: оцінки можна ставити з її початку.',
  COLUMN_ORPHANED: 'Пари вже немає в розкладі, а оцінки лишилися, тому стовпець не видалено.',
  READ_ONLY_ROLE: 'Цей стовпець ви можете лише переглядати.',
  SUBSTITUTE_EXPIRED: 'Строк, коли заміна може вносити оцінки, минув.',
  COLUMN_HIDDEN: 'Стовпець приховано.',
  OTHER_SUBGROUP: 'Це пара іншої підгрупи: оцінки ставить її викладач.',
  FINALS_LOCKED: 'Відомість закрито: оцінки вже не змінюються. Відкрити її знову може адміністратор.',
};

/** Колір довідника → клас тексту (`bg-current` на позначці бере той самий колір). */
export const TOKEN_TEXT: Record<GradebookColorToken, string> = {
  neutral: 'text-secondary',
  accent: 'text-accent',
  change: 'text-change',
  cancel: 'text-cancel',
  add: 'text-add',
  room: 'text-room',
  danger: 'text-danger',
};

export const tokenText = (token: GradebookColorToken | null | undefined): string => TOKEN_TEXT[token ?? 'neutral'];

/** Літера мітки (перша літера назви): друга ознака мітки, крім кольору, у сітці й легенді (WCAG 1.4.1). */
export const labelGlyph = (label: Pick<GradebookLabelDto, 'name'>): string => (label.name.trim()[0] ?? '•').toLocaleUpperCase('uk');

// ───────────────────────── Список журналів ─────────────────────────

const UK = new Intl.Collator('uk');

export interface GradebookGroupSection {
  code: string;
  course: number;
  gradebooks: GradebookSummaryDto[];
}

/** Журнали за групами: групи за курсом і кодом, у групі — дисципліни за абеткою. */
export function groupGradebooks(list: readonly GradebookSummaryDto[]): GradebookGroupSection[] {
  const byGroup = new Map<string, GradebookGroupSection>();
  for (const gradebook of list) {
    const section = byGroup.get(gradebook.group.id) ?? { code: gradebook.group.code, course: gradebook.group.course, gradebooks: [] };
    section.gradebooks.push(gradebook);
    byGroup.set(gradebook.group.id, section);
  }
  const sections = [...byGroup.values()].sort((a, b) => a.course - b.course || UK.compare(a.code, b.code));
  for (const section of sections) section.gradebooks.sort((a, b) => UK.compare(a.discipline.name, b.discipline.name));
  return sections;
}

// ───────────────────────── Фільтр підгрупи ─────────────────────────

/** 0 — уся група; N — підгрупа N. */
/** Вид списку журналів куратора: «Мої журнали» чи «Моя група». */
export type GradebookListView = 'mine' | 'group';

/**
 * Журнали куратора за видом (J-09): «Мої журнали» — де я веду пари чи замінюю; «Моя група» — усі журнали груп,
 * де я куратор (хоч би яка моя роль у журналі). `curated` — id груп кураторства; порожньо — з ролі CURATOR.
 */
export function gradebooksForView(list: readonly GradebookSummaryDto[], view: GradebookListView, curated: ReadonlySet<string>): GradebookSummaryDto[] {
  const groups = curated.size > 0 ? curated : new Set(list.filter((g) => g.role === 'CURATOR').map((g) => g.group.id));
  return view === 'group' ? list.filter((g) => groups.has(g.group.id)) : list.filter((g) => g.role !== 'CURATOR');
}

export type SubgroupFilter = number;

/** Номер підгрупи студента на дату; null — поза поділом. */
export function subgroupOn(spans: readonly GradebookSubgroupSpan[], date: IsoDate): number | null {
  const span = spans.find((s) => compareIsoDates(s.validFrom, date) <= 0 && (s.validTo === null || compareIsoDates(date, s.validTo) <= 0));
  return span?.number ?? null;
}

/** Фільтр з адреси: лише підгрупа, що є в журналі, інакше вся група. */
export function parseSubgroupFilter(raw: string | null, subgroups: readonly number[]): SubgroupFilter {
  const value = Number(raw);
  return Number.isInteger(value) && subgroups.includes(value) ? value : 0;
}

/**
 * Стовпці сітки: без прихованих і без підсумкової семестру (її сітка закріплює праворуч окремо), за датою, місцем у
 * дні й підгрупою; у фільтрі — свої й усієї групи.
 */
export function gridColumns(columns: readonly GradebookColumnDto[], filter: SubgroupFilter): GradebookColumnDto[] {
  return columns
    .filter((column) => column.state !== 'HIDDEN' && column.kind !== 'SEMESTER_FINAL')
    .filter((column) => filter === 0 || column.subgroupNumber === 0 || column.subgroupNumber === filter)
    .sort((a, b) => compareIsoDates(a.date, b.date) || a.position - b.position || a.subgroupNumber - b.subgroupNumber);
}

/** Студенти сітки за номером у списку; у фільтрі — ті, хто хоч день був у цій підгрупі. */
export function gridStudents(students: readonly GradebookStudentDto[], filter: SubgroupFilter): GradebookStudentDto[] {
  return students
    .filter((row) => filter === 0 || row.subgroups.some((span) => span.number === filter))
    .sort((a, b) => a.position - b.position);
}

// ───────────────────────── Клітинка ─────────────────────────

/** `other-subgroup` — пара іншої підгрупи; `not-member` — студента в групі на цю дату не було. */
export type CellScope = 'ok' | 'other-subgroup' | 'not-member';

export function cellScope(row: GradebookStudentDto, column: GradebookColumnDto): CellScope {
  if (!memberOn(row, column.date)) return 'not-member';
  if (column.subgroupNumber > 0 && subgroupOn(row.subgroups, column.date) !== column.subgroupNumber) return 'other-subgroup';
  return 'ok';
}

/** Чи був студент у групі в цей день: між періодами (академвідпустка, переведення туди й назад) — ні. */
export function memberOn(row: GradebookStudentDto, date: string): boolean {
  return row.memberships.some((span) => compareIsoDates(date, span.from) >= 0 && (span.to === null || compareIsoDates(date, span.to) <= 0));
}

export const SCOPE_TEXT: Record<Exclude<CellScope, 'ok'>, string> = {
  'other-subgroup': 'не для цієї підгрупи',
  'not-member': 'не в групі на цю дату',
};

/** Пара ще попереду: день пізніше сьогодні або сьогодні до її початку. Власні стовпці не «майбутні». */
export function isFutureColumn(column: GradebookColumnDto, clock: Pick<KyivClock, 'date' | 'minutes'>): boolean {
  if (column.kind !== 'LESSON') return false;
  const order = compareIsoDates(column.date, clock.date);
  if (order !== 0) return order > 0;
  return column.startsAt !== null && clock.minutes < timeToMinutes(column.startsAt);
}

/** Що стоїть у клітинці: оцінка й код позначки через пробіл («8 в»), або порожньо. */
export function cellText(entry: GradebookEntryDto | undefined, marks: ReadonlyMap<Uuid, GradebookMarkDto>): string {
  if (!entry) return '';
  const mark = entry.markId ? marks.get(entry.markId)?.code : undefined;
  return [entry.grade ?? null, mark ?? null].filter((part) => part !== null).join(' ');
}

/** «Коваленко О.» — як у підписі клітинки для читача екрана. */
export function studentShort(student: StudentRef): string {
  const initial = student.firstName.trim().charAt(0);
  return initial ? `${student.lastName} ${initial}.` : student.lastName;
}

/** «12.11» — дата в шапці стовпця. */
export function shortDate(iso: IsoDate): string {
  return formatNumericDate(iso).slice(0, 5);
}

/** Підпис стовпця: «12.11 пара 3», «12.11 пара 3, підгрупа 1» або «Модуль 1 (20.10)». */
export function columnLabel(column: GradebookColumnDto): string {
  const day = shortDate(column.date);
  if (column.kind !== 'LESSON') return `${column.title ?? COLUMN_KIND_LABEL[column.kind]} (${day})`;
  const subgroup = column.subgroupNumber > 0 ? `, підгрупа ${column.subgroupNumber}` : '';
  return `${day} пара ${column.pair ?? ''}${subgroup}`;
}

export interface CellDescription {
  student: StudentRef;
  column: GradebookColumnDto;
  entry: GradebookEntryDto | undefined;
  scope: CellScope;
  future: boolean;
  marks: ReadonlyMap<Uuid, GradebookMarkDto>;
  labels: ReadonlyMap<Uuid, GradebookLabelDto>;
}

/** «Коваленко О., 12.11 пара 3: 5, в; коментар: …» (§7 «Accessibility»). */
export function cellAriaLabel({ student, column, entry, scope, future, marks, labels }: CellDescription): string {
  const head = `${studentShort(student)}, ${columnLabel(column)}`;
  if (scope !== 'ok') return `${head}: ${SCOPE_TEXT[scope]}`;
  const values: string[] = [];
  if (entry?.grade != null) values.push(String(entry.grade));
  const mark = entry?.markId ? marks.get(entry.markId) : undefined;
  if (mark) values.push(mark.code);
  const extra: string[] = [];
  const label = entry?.labelId ? labels.get(entry.labelId) : undefined;
  if (label) extra.push(`мітка «${label.name}»`);
  if (entry?.comment) extra.push(`${entry.commentPublic ? 'коментар бачить студент' : 'коментар'}: ${entry.comment}`);
  if (column.state === 'ORPHANED') extra.push('пари вже немає');
  else if (future) extra.push('пара ще попереду');
  const value = values.length > 0 ? values.join(', ') : 'порожньо';
  return `${head}: ${[value, ...extra].join('; ')}`;
}

// ───────────────────────── Стовпець словами ─────────────────────────

/** Пара з розпорядження (заміна, перенесення, додаткова, блок), а не з шаблону розкладу. */
export function fromOrder(column: GradebookColumnDto): boolean {
  return column.lesson !== null && column.lesson.origin !== 'TEMPLATE';
}

/** Звідки пара: за розкладом чи за розпорядженням (яким саме). */
export function originText(column: GradebookColumnDto): string | null {
  const lesson = column.lesson;
  if (!lesson) return null;
  if (lesson.origin === 'TEMPLATE') return 'За розкладом';
  return lesson.changeKind ? CHANGE_KIND_LABEL[lesson.changeKind] : 'За розпорядженням';
}

/** Заголовок картки стовпця: «Вівторок, 13 жовтня · 3 пара» або назва власного стовпця. */
export function columnTitle(column: GradebookColumnDto): string {
  if (column.kind !== 'LESSON') return column.title ?? COLUMN_KIND_LABEL[column.kind];
  return `${formatWeekdayDate(column.date)} · ${column.pair ?? ''} пара`;
}

// ───────────────────────── Легенда ─────────────────────────

export interface GradebookLegend {
  marks: GradebookMarkDto[];
  labels: GradebookLabelDto[];
  /** Кольори стовпців з поясненням (порожньо — легенда кольорів не потрібна). */
  colours?: ColourLegendItem[];
}

/** Позначки й мітки, які справді є на екрані (у клітинках, стовпцях і студентів), у порядку довідника. */
export function legendOf(gradebook: GradebookDto, columns: readonly GradebookColumnDto[], students: readonly GradebookStudentDto[]): GradebookLegend {
  const columnIds = new Set(columns.map((column) => column.id));
  const studentIds = new Set(students.map((row) => row.student.id));
  const markIds = new Set<Uuid>();
  const labelIds = new Set<Uuid>();
  for (const entry of gradebook.entries) {
    if (!columnIds.has(entry.columnId) || !studentIds.has(entry.studentId)) continue;
    if (entry.markId) markIds.add(entry.markId);
    if (entry.labelId) labelIds.add(entry.labelId);
  }
  for (const column of columns) if (column.labelId) labelIds.add(column.labelId);
  for (const label of gradebook.studentLabels) if (studentIds.has(label.studentId)) labelIds.add(label.labelId);
  const byPosition = <T extends { position: number }>(a: T, b: T) => a.position - b.position;
  return {
    marks: gradebook.marks.filter((mark) => markIds.has(mark.id)).sort(byPosition),
    labels: gradebook.labels.filter((label) => labelIds.has(label.id)).sort(byPosition),
    colours: colourLegendOf(columns),
  };
}

/** Мітки студента в цьому журналі на дату (типово — сьогодні). */
export function studentLabelIds(gradebook: GradebookDto, studentId: Uuid, date: IsoDate): Uuid[] {
  return gradebook.studentLabels
    .filter(
      (label) =>
        label.studentId === studentId &&
        compareIsoDates(label.validFrom, date) <= 0 &&
        (label.validTo === null || compareIsoDates(date, label.validTo) <= 0),
    )
    .map((label) => label.labelId);
}

// ───────────────────────── Середній бал рядка ─────────────────────────

/** Вбудована позначка «на» (не атестований): у середньому — 0 (`JournalMark.NOT_CERTIFIED` у core). */
export const NOT_CERTIFIED_MARK_ID = 'b1000000-0000-4000-8000-000000000003';

export type MeanRounding = 'HALF_UP' | 'FLOOR' | 'CEIL';

/** Тисячні частки: позначка VALUE має не більше трьох знаків (3,5), оцінки — цілі. */
const MILLI = 1000;

/**
 * Середнє чисел, округлене за `rounding` до `decimals` знаків; null — чисел немає. Рахується цілими (сума в
 * тисячних), тож 4,45 «до найближчого» з одним знаком — 4,5, як `BigDecimal.HALF_UP` у core, а не 4,4.
 */
export function roundedMean(values: readonly number[], rounding: MeanRounding, decimals: number): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((total, value) => total + Math.round(value * MILLI), 0);
  const q = values.length * MILLI;
  const factor = 10 ** decimals;
  const scaled = sum * factor;
  const units = rounding === 'FLOOR' ? Math.floor(scaled / q) : rounding === 'CEIL' ? Math.ceil(scaled / q) : Math.floor((2 * scaled + q) / (2 * q));
  return units / factor;
}

/** Число, яким клітинка рахується в середньому й КП: оцінка, «на» — 0, позначка VALUE — її значення; null — ні. */
export function cellNumber(
  entry: Pick<GradebookEntryDto, 'grade' | 'markId'> | undefined,
  marks: ReadonlyMap<Uuid, Pick<GradebookMarkDto, 'averageMode' | 'numericValue'>>,
): number | null {
  if (!entry) return null;
  if (entry.grade !== null) return entry.grade;
  const mark = entry.markId ? marks.get(entry.markId) : undefined;
  if (!mark) return null;
  if (mark.averageMode === 'ZERO') return 0;
  if (mark.averageMode === 'VALUE' && mark.numericValue !== null && mark.numericValue !== undefined) return Number(mark.numericValue);
  return null;
}

/** Клітинка студента з тим, що її стовпець каже про середнє. */
export interface SummaryCell {
  column: Pick<GradebookColumnDto, 'kind' | 'state' | 'countsInAverage' | 'date' | 'position'>;
  entry: Pick<GradebookEntryDto, 'grade' | 'markId'> | undefined;
}

export interface RowSummary {
  /** Середнє, два знаки HALF_UP; null — нічого не рахується. */
  average: number | null;
  /** Скільки клітинок увійшло в середнє. */
  gradedCount: number;
  /** Оцінка КП з найпізнішою датою (потім місцем у дні); null — немає. */
  lastControlPeriod: number | null;
  /** Незадовільні оцінки в стовпцях, що рахуються. */
  twos: number;
  /** Клітинки «на» в стовпцях, що рахуються. */
  notCertified: number;
}

/** Стовпець рахується в середньому: так позначено, не прихований і не КП (`GradeAverages.counts` у core). */
export const countsInRowAverage = (column: SummaryCell['column']): boolean =>
  column.countsInAverage && column.state !== 'HIDDEN' && column.kind !== 'CONTROL_PERIOD';

/**
 * Підсумок рядка студента в журналі — ті самі правила, що `GradeAverages.summarize` у core (спільний фікстур
 * `testdata/journal-averages.json`): оцінка — сама, позначка без оцінки — за `averageMode`, «на» — 0.
 */
export function rowSummary(
  cells: readonly SummaryCell[],
  marks: ReadonlyMap<Uuid, Pick<GradebookMarkDto, 'averageMode' | 'numericValue'>>,
  unsatisfactoryMax: number = UNSATISFACTORY_MAX.FIVE,
): RowSummary {
  const values: number[] = [];
  let twos = 0;
  let notCertified = 0;
  let last: SummaryCell | null = null;
  for (const cell of cells) {
    const { column, entry } = cell;
    if (column.kind === 'CONTROL_PERIOD' && column.state !== 'HIDDEN' && entry?.grade !== null && entry?.grade !== undefined) {
      if (!last || compareIsoDates(column.date, last.column.date) > 0 || (column.date === last.column.date && column.position > last.column.position)) last = cell;
    }
    if (!countsInRowAverage(column)) continue;
    const value = cellNumber(entry, marks);
    if (value !== null) values.push(value);
    if (entry?.grade !== null && entry?.grade !== undefined && entry.grade <= unsatisfactoryMax) twos += 1;
    if (entry?.markId === NOT_CERTIFIED_MARK_ID) notCertified += 1;
  }
  return {
    average: roundedMean(values, 'HALF_UP', 2),
    gradedCount: values.length,
    lastControlPeriod: last?.entry?.grade ?? null,
    twos,
    notCertified,
  };
}

/** «4,38» — середній бал з двома знаками. */
export const averageText = (average: number): string => average.toFixed(2).replace('.', ',');

// ───────────────────────── Клавіатура ─────────────────────────

/**
 * Позиція фокуса: рядок 0 — шапка з парами (картка пари по Enter), 1..rows — студенти; стовпець 0..cols-1.
 * Стовпець з іменами не фокусується: це заголовок рядка.
 */
export interface GridPosition {
  row: number;
  col: number;
}

export interface GridBounds {
  /** Скільки рядків студентів. */
  rows: number;
  cols: number;
  /** Скільки рядків на PageUp/PageDown. */
  page: number;
}

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

/**
 * Куди веде клавіша (шаблон ARIA grid): стрілки — сусідня клітинка, Home/End — початок і кінець рядка,
 * Ctrl+Home/End — перша й остання клітинка, PageUp/PageDown — на сторінку рядків. null — клавіша не наша;
 * на краю сітки позиція не змінюється, але клавішу все одно оброблено (сторінка не прокручується).
 */
export function nextPosition(position: GridPosition, key: string, bounds: GridBounds, ctrl = false): GridPosition | null {
  if (bounds.cols === 0) return null;
  const lastRow = bounds.rows;
  const lastCol = bounds.cols - 1;
  const { row, col } = position;
  switch (key) {
    case 'ArrowRight':
      return { row, col: clamp(col + 1, 0, lastCol) };
    case 'ArrowLeft':
      return { row, col: clamp(col - 1, 0, lastCol) };
    case 'ArrowDown':
      return { row: clamp(row + 1, 0, lastRow), col };
    case 'ArrowUp':
      return { row: clamp(row - 1, 0, lastRow), col };
    case 'Home':
      return ctrl ? { row: Math.min(1, lastRow), col: 0 } : { row, col: 0 };
    case 'End':
      return ctrl ? { row: lastRow, col: lastCol } : { row, col: lastCol };
    case 'PageDown':
      return { row: clamp(row + Math.max(1, bounds.page), 0, lastRow), col };
    case 'PageUp':
      // з рядків студентів PageUp не виходить у шапку: туди — стрілкою вгору
      return { row: row === 0 ? 0 : clamp(row - Math.max(1, bounds.page), Math.min(1, lastRow), lastRow), col };
    default:
      return null;
  }
}

/** Стовпець, з якого почати: остання пара, що вже почалася (туди викладач і дивиться), інакше перший. */
export function initialColumn(columns: readonly GradebookColumnDto[], clock: Pick<KyivClock, 'date' | 'minutes'>): number {
  for (let index = columns.length - 1; index >= 0; index -= 1) {
    const column = columns[index] as GradebookColumnDto;
    if (column.kind === 'LESSON' && !isFutureColumn(column, clock)) return index;
  }
  return 0;
}

// ───────────────────────── Підписи для діалогів ─────────────────────────

/** «Студент01 І., 01.09 пара 1» за id стовпця й студента (для конфліктів, відмов, аудиту). */
export function cellCaption(gradebook: Pick<GradebookDto, 'columns' | 'students'>, columnId: Uuid, studentId: Uuid): string {
  const column = gradebook.columns.find((c) => c.id === columnId);
  const row = gradebook.students.find((s) => s.student.id === studentId);
  const who = row ? studentShort(row.student) : 'Студент';
  return column ? `${who}, ${columnLabel(column)}` : who;
}

/** Коли сталася подія: сьогодні — «о 10:12», інакше — «14.11 о 10:12» (UI.md «Dated audit lines»). */
export function auditMoment(instant: string, today: IsoDate): string {
  const day = todayInKyiv(new Date(instant));
  const time = formatInstantTime(instant);
  return day === today ? `о ${time}` : `${shortDate(day)} о ${time}`;
}

// ───────────────────────── Друк ─────────────────────────

/** Скільки стовпців на аркуші A4 альбомно поруч зі стовпцем імен (≈ 9 мм на стовпець). */
export const PRINT_COLUMNS_PER_PAGE = 25;

/** Стовпці частинами по аркушу: кожна частина — окрема таблиця з іменами. */
export function printChunks<T>(columns: readonly T[], size = PRINT_COLUMNS_PER_PAGE): T[][] {
  const chunks: T[][] = [];
  for (let start = 0; start < columns.length; start += size) chunks.push(columns.slice(start, start + size));
  return chunks;
}
