/**
 * Контрольні періоди (КП) у сітці журналу (ROADMAP 1-1b, J-01): які стовпці бере КП і як рахується значення —
 * ті самі правила, що `ControlPeriodCalculator` у core (lane 1-1a), — як прочитати розрахунок словами
 * («4 = (5+4+3+4)/4 = 4,0 → 4») і фільтр сітки «КП1 / КП2 / увесь семестр». Без React — модульні тести.
 *
 * Числа рахуються точно, цілими (сума в тисячних частках), без похибки дробів: 4,45 «до найближчого» з одним
 * знаком — 4,5, як `BigDecimal` з `HALF_UP` у core, а не 4,4.
 */
import type {
  ControlPeriodBreakdownDto,
  ControlPeriodConfigDto,
  ControlPeriodMarkedColumn,
  ControlPeriodRounding,
  ControlPeriodSkipReason,
  ControlPeriodSourceKind,
  ControlPeriodStatus,
  GradebookColumnDto,
  GradebookControlPeriodRef,
  GradebookDerivedDto,
  GradebookEntryDto,
  GradebookMarkDto,
  IsoDate,
  Uuid,
} from '@/api/types';
import { addDays, compareIsoDates } from '@/lib/date';
import { cellNumber, roundedMean } from './grid-model';

/** Ключ клітинки, як `entryKey` в api/gradebook (без імпорту API: модель читає й мок). */
const entryKey = (columnId: Uuid, studentId: Uuid): string => `${columnId}:${studentId}`;

// ───────────────────────── Налаштування ─────────────────────────

/** Види стовпців, які може брати КП (сам КП — ні), у порядку для людини. */
export const SOURCE_KINDS: readonly ControlPeriodSourceKind[] = ['LESSON', 'MODULE', 'CONTROL', 'LAB', 'COURSE_PROJECT', 'OTHER'];

/** Назви видів у множині — для перемикачів «що бере КП». */
export const SOURCE_KIND_LABEL: Readonly<Record<ControlPeriodSourceKind, string>> = {
  LESSON: 'Пари',
  MODULE: 'Модулі',
  CONTROL: 'Контрольні',
  LAB: 'Лабораторні',
  COURSE_PROJECT: 'Курсові',
  OTHER: 'Інше',
};

export const ROUNDING_LABEL: Readonly<Record<ControlPeriodRounding, string>> = {
  HALF_UP: 'До найближчого',
  FLOOR: 'Завжди вниз',
  CEIL: 'Завжди вгору',
};

/** Приклад округлення на 4,5 — щоб різниця була видна без пояснень. */
export const ROUNDING_HINT: Readonly<Record<ControlPeriodRounding, string>> = {
  HALF_UP: '4,5 → 5, 4,4 → 4',
  FLOOR: '4,9 → 4',
  CEIL: '4,1 → 5',
};

export const SKIP_LABEL: Readonly<Record<ControlPeriodSkipReason, string>> = {
  MARK_IGNORED: 'позначка без оцінки',
  NO_VALUE: 'лише коментар чи мітка',
};

/** Межі «мінімуму оцінок», як `ControlPeriodSettings` у core. */
export const MIN_GRADES_MIN = 1;
export const MIN_GRADES_MAX = 50;

/** Чому стовпець не береться в КП (`ControlPeriodCalculator.Exclusion` у core). */
export type ControlPeriodExclusion = 'CONTROL_PERIOD' | 'HIDDEN' | 'OUTSIDE_PERIOD' | 'KIND_EXCLUDED' | 'NOT_COUNTED' | 'UNTICKED' | 'NOT_TICKED';

export const EXCLUSION_LABEL: Readonly<Record<ControlPeriodExclusion, string>> = {
  CONTROL_PERIOD: 'інший КП',
  HIDDEN: 'стовпець приховано',
  OUTSIDE_PERIOD: 'поза періодом',
  KIND_EXCLUDED: 'цей вид не береться',
  NOT_COUNTED: 'не рахується в середньому',
  UNTICKED: 'знято вручну',
  NOT_TICKED: 'не позначено',
};

/** Що з налаштування визначає джерела й значення (без версії). */
export type ControlPeriodRules = Pick<ControlPeriodConfigDto, 'sourceMode' | 'includeKinds' | 'rounding' | 'decimals' | 'minGrades' | 'marked'>;

/** Типові налаштування нового КП (як `ControlPeriodSettings.defaults` у core): усе з періоду, до цілого, від однієї оцінки. */
export function defaultRules(): ControlPeriodRules {
  return { sourceMode: 'PERIOD_AUTO', includeKinds: [...SOURCE_KINDS], rounding: 'HALF_UP', decimals: 0, minGrades: 1, marked: [] };
}

/** Межі періоду для правил: з календаря, інакше з дат стовпців (`controlPeriodSpans`). */
export interface PeriodBounds {
  startsOn: IsoDate | null;
  endsOn: IsoDate;
}

type SourceColumn = Pick<GradebookColumnDto, 'id' | 'kind' | 'state' | 'date' | 'countsInAverage'>;

/** Чому стовпець не джерело КП; null — джерело. Порядок перевірок — як у core. */
export function exclusionOf(rules: Pick<ControlPeriodRules, 'sourceMode' | 'includeKinds' | 'marked'>, bounds: PeriodBounds, column: SourceColumn): ControlPeriodExclusion | null {
  if (column.kind === 'CONTROL_PERIOD') return 'CONTROL_PERIOD';
  if (column.state === 'HIDDEN') return 'HIDDEN';
  const ticked = rules.marked.find((item) => item.columnId === column.id)?.included;
  if (rules.sourceMode === 'EXPLICIT') return ticked === true ? null : 'NOT_TICKED';
  if (ticked !== undefined) return ticked ? null : 'UNTICKED';
  if ((bounds.startsOn !== null && compareIsoDates(column.date, bounds.startsOn) < 0) || compareIsoDates(column.date, bounds.endsOn) > 0) return 'OUTSIDE_PERIOD';
  if (!rules.includeKinds.includes(column.kind as ControlPeriodSourceKind)) return 'KIND_EXCLUDED';
  return column.countsInAverage ? null : 'NOT_COUNTED';
}

/** Стовпці-джерела КП серед `columns` (у їхньому порядку). */
export function sourceColumns<T extends SourceColumn>(rules: ControlPeriodRules, bounds: PeriodBounds, columns: readonly T[]): T[] {
  return columns.filter((column) => exclusionOf(rules, bounds, column) === null);
}

/**
 * Позначити чи зняти стовпець. У PERIOD_AUTO поправка лишається, лише коли вона щось змінює: зняти прапорець зі
 * стовпця, що й так входить, — `included: false`; повернути його — поправку прибрано. В EXPLICIT перелік —
 * це позначені стовпці.
 */
export function toggleSource(rules: ControlPeriodRules, bounds: PeriodBounds, column: SourceColumn, on: boolean): ControlPeriodRules {
  const rest = rules.marked.filter((item) => item.columnId !== column.id);
  if (rules.sourceMode === 'EXPLICIT') return { ...rules, marked: on ? [...rest, { columnId: column.id, included: true }] : rest };
  const automatic = exclusionOf({ ...rules, marked: rest }, bounds, column) === null;
  return { ...rules, marked: automatic === on ? rest : [...rest, { columnId: column.id, included: on }] };
}

/**
 * Інший спосіб вибору. До EXPLICIT — позначено те, що й так бралося (видно, що змінилось лише спосіб); назад до
 * PERIOD_AUTO — поправки прибрано.
 */
export function switchMode<T extends SourceColumn>(rules: ControlPeriodRules, bounds: PeriodBounds, columns: readonly T[], mode: ControlPeriodRules['sourceMode']): ControlPeriodRules {
  if (mode === rules.sourceMode) return rules;
  if (mode === 'PERIOD_AUTO') return { ...rules, sourceMode: mode, marked: [] };
  const marked: ControlPeriodMarkedColumn[] = sourceColumns(rules, bounds, columns).map((column) => ({ columnId: column.id, included: true }));
  return { ...rules, sourceMode: mode, marked };
}

/** Однакові правила (порядок поправок і видів не важить). */
export function sameRules(a: ControlPeriodRules, b: ControlPeriodRules): boolean {
  const kinds = (rules: ControlPeriodRules) => [...rules.includeKinds].sort().join(',');
  const marks = (rules: ControlPeriodRules) =>
    rules.marked
      .map((item) => `${item.columnId}=${item.included}`)
      .sort()
      .join(',');
  return (
    a.sourceMode === b.sourceMode &&
    a.rounding === b.rounding &&
    a.decimals === b.decimals &&
    a.minGrades === b.minGrades &&
    kinds(a) === kinds(b) &&
    marks(a) === marks(b)
  );
}

// ───────────────────────── Розрахунок ─────────────────────────

export interface ControlPeriodInput {
  rules: ControlPeriodRules;
  /** Стовпці-джерела (`sourceColumns`), за датою. */
  sources: readonly Pick<GradebookColumnDto, 'id'>[];
  studentId: Uuid;
  entries: ReadonlyMap<string, Pick<GradebookEntryDto, 'grade' | 'markId' | 'overrideReason'>>;
  marks: ReadonlyMap<Uuid, Pick<GradebookMarkDto, 'averageMode' | 'numericValue'>>;
  /** Ручне значення КП (клітинка стовпця КП з оцінкою й причиною); null — немає. */
  override?: { grade: number; reason: string | null } | null;
}

export type ControlPeriodResult = Omit<ControlPeriodBreakdownDto, 'studentId'>;

/**
 * КП одного студента (`ControlPeriodCalculator.compute` у core): оцінка — сама, позначка без оцінки — за своїм
 * режимом («н» не рахується, «на» — 0, VALUE — значення); порожня клітинка не рахується й не згадується. Менше
 * за `minGrades` — «н/а», жодної — нічого. Ручне значення виграє, розрахунок під ним лишається.
 */
export function computeControlPeriod({ rules, sources, studentId, entries, marks, override = null }: ControlPeriodInput): ControlPeriodResult {
  const used: ControlPeriodResult['used'] = [];
  const skipped: ControlPeriodResult['skipped'] = [];
  for (const column of sources) {
    const entry = entries.get(entryKey(column.id, studentId));
    if (!entry) continue;
    const value = cellNumber(entry, marks);
    if (value === null) {
      const mark = entry.markId ? marks.get(entry.markId) : undefined;
      skipped.push({ columnId: column.id, reason: mark?.averageMode === 'IGNORE' ? 'MARK_IGNORED' : 'NO_VALUE' });
      continue;
    }
    used.push({ columnId: column.id, value });
  }
  const values = used.map((part) => part.value);
  const average = roundedMean(values, 'HALF_UP', 2);
  let status: ControlPeriodStatus = 'NO_GRADES';
  let computed: number | null = null;
  if (used.length > 0) {
    status = used.length < rules.minGrades ? 'TOO_FEW_GRADES' : 'COMPUTED';
    computed = status === 'COMPUTED' ? roundedMean(values, rules.rounding, rules.decimals) : null;
  }
  if (override) return { status: 'OVERRIDDEN', value: override.grade, computed, average, used, skipped, overrideReason: override.reason };
  return { status, value: computed, computed, average, used, skipped, overrideReason: null };
}

/** Ручне значення КП у клітинці: оцінка з причиною. */
export function overrideOf(entry: Pick<GradebookEntryDto, 'grade' | 'overrideReason'> | undefined): { grade: number; reason: string | null } | null {
  return entry && entry.grade !== null && entry.overrideReason ? { grade: entry.grade, reason: entry.overrideReason } : null;
}

// ───────────────────────── Словами ─────────────────────────

/** «4,5» — число з комою й `decimals` знаками. */
export function formatDecimal(value: number, decimals: number): string {
  return value.toFixed(decimals).replace('.', ',');
}

/** Середнє в розкладі: два знаки без зайвого нуля, але щонайменше один («4,0», «4,5», «4,33»). */
export function formatAverage(value: number): string {
  const text = value.toFixed(2);
  return (text.endsWith('0') ? text.slice(0, -1) : text).replace('.', ',');
}

/** Значення КП: «4», «4,5» (з одним знаком, якщо так налаштовано). */
export function formatControlValue(value: number, decimals = 0): string {
  return formatDecimal(value, decimals > 0 || !Number.isInteger(value) ? Math.max(1, decimals) : 0);
}

/** Число частини розкладу: «5», «0» за «на», «3,5» за позначку VALUE. */
const partText = (value: number) => (Number.isInteger(value) ? String(value) : String(value).replace('.', ','));

/**
 * Розрахунок словами: «4 = (5+4+3+4)/4 = 4,0 → 4»; одна оцінка — «5 = 5 → 5»; замало — «н/а — замало оцінок:
 * 1 з 2»; жодної — «оцінок у періоді немає». Ручне значення описує окремо `overrideText`.
 */
export function breakdownText(result: Pick<ControlPeriodResult, 'computed' | 'average' | 'used'>, rules: Pick<ControlPeriodRules, 'decimals' | 'minGrades'>): string {
  if (result.used.length === 0 || result.average === null) return 'оцінок у періоді немає';
  if (result.computed === null) return `н/а — замало оцінок: ${result.used.length} з ${rules.minGrades}`;
  const parts = result.used.map((part) => partText(part.value));
  const value = formatControlValue(result.computed, rules.decimals);
  const formula = parts.length === 1 ? parts[0] : `(${parts.join('+')})/${parts.length}`;
  return `${value} = ${formula} = ${formatAverage(result.average)} → ${value}`;
}

/** Ручне значення словами: «Своє значення 5 замість 4: перездав модуль». */
export function overrideText(result: Pick<ControlPeriodResult, 'value' | 'computed' | 'overrideReason'>, decimals = 0): string {
  const own = result.value === null ? '—' : formatControlValue(result.value, decimals);
  const instead = result.computed === null ? '' : ` замість ${formatControlValue(result.computed, decimals)}`;
  return `Своє значення ${own}${instead}${result.overrideReason ? `: ${result.overrideReason}` : ''}`;
}

// ───────────────────────── Значення в сітці ─────────────────────────

/** Клітинка КП у сітці. */
export interface ControlCell {
  /** Що видно: ручне значення або розрахунок; null — «н/а» (`tooFew`) чи порожньо. */
  value: number | null;
  /** Оцінок замало: «н/а». */
  tooFew: boolean;
  /** Ручне значення викладача (з причиною). */
  overridden: boolean;
  reason: string | null;
  /** Сервер віддав розрахунок (інакше видно лише ручні значення клітинок). */
  known: boolean;
}

/** Пораховані значення КП за ключем `columnId:studentId`. */
export function derivedByKey(derived: readonly GradebookDerivedDto[] | undefined): Map<string, GradebookDerivedDto> {
  return new Map((derived ?? []).map((item) => [entryKey(item.columnId, item.studentId), item]));
}

/**
 * Клітинка КП: ручне значення з причиною (клітинка) поверх розрахунку (`derived`). Без `status` (старіший
 * сервер) null вважається «н/а», як у ROADMAP 1-1a; NO_GRADES — порожньо.
 */
export function controlCell(entry: Pick<GradebookEntryDto, 'grade' | 'overrideReason'> | undefined, derived: GradebookDerivedDto | undefined): ControlCell {
  const manual = overrideOf(entry);
  if (manual) return { value: manual.grade, tooFew: false, overridden: true, reason: manual.reason, known: true };
  if (derived?.overridden && derived.value !== null) return { value: derived.value, tooFew: false, overridden: true, reason: derived.reason, known: true };
  if (!derived) return { value: entry?.grade ?? null, tooFew: false, overridden: false, reason: null, known: false };
  const tooFew = derived.value === null && (derived.status === undefined || derived.status === 'TOO_FEW_GRADES');
  return { value: derived.value, tooFew, overridden: false, reason: null, known: true };
}

/** Текст клітинки КП: «4», «4,5», «н/а», «» (порожньо). */
export function controlCellText(cell: ControlCell): string {
  if (cell.value !== null) return formatControlValue(cell.value, Number.isInteger(cell.value) ? 0 : 1);
  return cell.tooFew ? 'н/а' : '';
}

// ───────────────────────── Періоди й фільтр сітки ─────────────────────────

export interface ControlPeriodSpan {
  /** «kp1», «kp2» — як `?range=` у core. */
  id: string;
  /** «КП1». */
  label: string;
  column: GradebookColumnDto;
  /** Перший день періоду; null — з початку семестру. */
  from: IsoDate | null;
  to: IsoDate;
}

/** Назва КП у сітці: «КП1» з номера періоду, інакше коротка назва стовпця. */
export function controlPeriodLabel(column: Pick<GradebookColumnDto, 'shortTitle' | 'title'> & { controlPeriod?: GradebookControlPeriodRef | null }, fallbackNumber = 1): string {
  if (column.controlPeriod) return `КП${column.controlPeriod.number}`;
  return column.shortTitle ?? column.title ?? `КП${fallbackNumber}`;
}

/**
 * Періоди КП журналу за датою стовпців КП: межі з календаря (`controlPeriod`), а без них — КП1 від початку
 * семестру до своєї дати, кожен наступний — від дня після попереднього.
 */
export function controlPeriodSpans(columns: readonly GradebookColumnDto[]): ControlPeriodSpan[] {
  const periods = columns
    .filter((column) => column.kind === 'CONTROL_PERIOD' && column.state !== 'HIDDEN')
    .sort((a, b) => compareIsoDates(a.date, b.date) || a.position - b.position);
  return periods.map((column, index) => {
    const previous = periods[index - 1];
    const bounds = column.controlPeriod;
    return {
      id: `kp${bounds?.number ?? index + 1}`,
      label: controlPeriodLabel(column, index + 1),
      column,
      from: bounds?.startsOn ?? (previous ? addDays(previous.controlPeriod?.endsOn ?? previous.date, 1) : null),
      to: bounds?.endsOn ?? column.date,
    };
  });
}

/** Межі періоду стовпця КП для правил. */
export function boundsOf(span: Pick<ControlPeriodSpan, 'from' | 'to'>): PeriodBounds {
  return { startsOn: span.from, endsOn: span.to };
}

/** Чи стовпець у періоді (сам КП — так, інші КП — ні). */
export function inSpan(span: Pick<ControlPeriodSpan, 'from' | 'to' | 'column'>, column: GradebookColumnDto): boolean {
  if (column.id === span.column.id) return true;
  if (column.kind === 'CONTROL_PERIOD') return false;
  return (span.from === null || compareIsoDates(column.date, span.from) >= 0) && compareIsoDates(column.date, span.to) <= 0;
}

/** `?range=` з адреси: лише період, який є в журналі; інакше «увесь семестр» (null). */
export function parseRange(raw: string | null, spans: readonly ControlPeriodSpan[]): ControlPeriodSpan | null {
  return spans.find((span) => span.id === raw) ?? null;
}

/** Стовпці сітки в межах вибраного періоду; null — усі. */
export function rangeColumns<T extends GradebookColumnDto>(columns: readonly T[], span: ControlPeriodSpan | null): T[] {
  return span ? columns.filter((column) => inSpan(span, column)) : [...columns];
}

/**
 * Стовпці для переліку джерел у розрахунку: усі, крім КП, за датою — спершу ті, що в періоді чи позначені
 * вручну; решта (поза періодом) — окремим списком, щоб додати стовпець з іншого місяця.
 */
export function candidateColumns(columns: readonly GradebookColumnDto[], span: Pick<ControlPeriodSpan, 'from' | 'to' | 'column'>, rules: Pick<ControlPeriodRules, 'marked'>): {
  inPeriod: GradebookColumnDto[];
  outside: GradebookColumnDto[];
} {
  const sorted = columns
    .filter((column) => column.kind !== 'CONTROL_PERIOD' && column.state !== 'HIDDEN')
    .sort((a, b) => compareIsoDates(a.date, b.date) || a.position - b.position || a.subgroupNumber - b.subgroupNumber);
  const marked = new Set(rules.marked.map((item) => item.columnId));
  const inPeriod = sorted.filter((column) => inSpan(span, column) || marked.has(column.id));
  return { inPeriod, outside: sorted.filter((column) => !inPeriod.includes(column)) };
}
