/**
 * Підсумкова оцінка журналу (ROADMAP 3-1b, J-03, J-13): розрахунок для попереднього перегляду формули, пояснення
 * словами («5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5»), перевірка формули перед збереженням і підказка аномалій під
 * час набору (55 у 5-бальному журналі — мабуть, 5).
 *
 * Правда — у core (`FinalCalculator` і `WeightedAverageCalculator`, lane 3-1a): сітка показує його `FinalValueDto`.
 * Тут — ті самі правила, щоб редактор формули показав нові підсумкові ще до збереження:
 * 1. семестрова частина за пресетом: КП порівну, КП з вагами за номером (КП без ваги — поза формулою) чи середній
 *    бал рядка; немає КП (чи жодного з вагою) — середній бал, і пояснення це каже; «на» в клітинці КП — 0 з вагою;
 * 2. з контролем EXAM семестр важить `1 − examWeight`, іспит — `examWeight`;
 * 3. зважене середнє округлюється раз до цілої й тримається в шкалі; бракує частини — `INCOMPLETE`;
 * 4. ручна з причиною, перескладання й «на» в стовпці підсумкової — понад формулою (їх перегляд не змінює);
 * 5. задовільно — вище за межу незадовільних шкали; залік — «зар»/«нз».
 */
import type {
  FinalControl,
  FinalFormulaDto,
  FinalFormulaRequest,
  FinalPreset,
  FinalRounding,
  FinalsCheckDto,
  FinalTermDto,
  FinalTermNote,
  FinalValueDto,
} from '@/api/finals';
import type { GradebookDto, GradeScale, Uuid } from '@/api/types';
import { GRADE_SCALES, rowSummary, UNSATISFACTORY_MAX } from './grid-model';

/**
 * Ключ клітинки (як `entryKey` з api/gradebook). Свій, бо модуль читає й мок (handlers/finals.ts), а api/gradebook тягне
 * клієнт API з налаштуваннями входу, яких немає в тестах без DOM.
 */
const entryKey = (columnId: Uuid, studentId: Uuid): string => `${columnId}:${studentId}`;

/** Похибка дробів з плаваючою комою: 4,4999999 — це 4,5 (core рахує BigDecimal). */
const EPSILON = 1e-9;

/** Типова вага іспиту (DEC-24): 0,5 семестр + 0,5 іспит. */
export const DEFAULT_EXAM_WEIGHT = 0.5;
/** Найбільша відносна вага КП і знаків після коми (як `FinalFormulaService` у core). */
export const KP_WEIGHT_MAX = 100;
const DECIMALS_MAX = 3;

export const PRESET_LABEL: Readonly<Record<FinalPreset, string>> = {
  KP_AVERAGE: 'Середнє КП',
  KP_WEIGHTED: 'КП з вагами',
  GRADES_AVERAGE: 'Середній бал',
};

export const PRESET_HINT: Readonly<Record<FinalPreset, string>> = {
  KP_AVERAGE: 'Усі контрольні періоди важать однаково.',
  KP_WEIGHTED: 'Кожному КП — своя вага; КП без ваги не рахується.',
  GRADES_AVERAGE: 'Середній бал усіх оцінок семестру, без КП.',
};

export const CONTROL_LABEL: Readonly<Record<FinalControl, string>> = {
  EXAM: 'Екзамен',
  CREDIT: 'Залік',
  NONE: 'Без підсумкового контролю',
};

export const FINAL_ROUNDING_LABEL: Readonly<Record<FinalRounding, string>> = {
  HALF_UP: 'До найближчого',
  FLOOR: 'Униз',
  CEIL: 'Угору',
};

// ───────────────────────── Формула ─────────────────────────

/** Формула, як її редагують: `inherit` — як у коледжі; ваги КП — за номером КП. */
export interface FinalFormulaDraft {
  inherit: boolean;
  preset: FinalPreset;
  weights: Readonly<Record<number, number>>;
  examWeight: number;
  rounding: FinalRounding;
  /** Контроль, заданий у формулі журналу; null — з навантаження. */
  controlForm: FinalControl | null;
}

export function draftOf(formula: FinalFormulaDto): FinalFormulaDraft {
  return {
    inherit: formula.scope === 'COLLEGE',
    preset: formula.preset,
    weights: Object.fromEntries(formula.kpWeights.map((w) => [w.number, w.weight])),
    examWeight: formula.examWeight,
    rounding: formula.rounding,
    controlForm: formula.controlForm,
  };
}

/** Тіло PUT …/final-formula: ваги — лише KP_WEIGHTED і лише ненульові (КП без ваги поза формулою). */
export function requestOf(draft: FinalFormulaDraft, version: number, kpNumbers: readonly number[], reason: string | null = null): FinalFormulaRequest {
  return {
    preset: draft.preset,
    kpWeights:
      draft.preset === 'KP_WEIGHTED' && !draft.inherit
        ? kpNumbers.filter((n) => (draft.weights[n] ?? 0) > 0).map((number) => ({ number, weight: draft.weights[number] as number }))
        : [],
    examWeight: draft.examWeight,
    rounding: draft.rounding,
    controlForm: draft.inherit ? null : draft.controlForm,
    inherit: draft.inherit || undefined,
    version,
    reason,
  };
}

const same = (a: number, b: number) => Math.abs(a - b) < EPSILON;

/** Однакові формули (кнопка «Зберегти» — лише коли є що зберегти). */
export function sameDraft(a: FinalFormulaDraft, b: FinalFormulaDraft, kpNumbers: readonly number[]): boolean {
  if (a.inherit !== b.inherit) return false;
  if (a.inherit) return true;
  if (a.preset !== b.preset || a.rounding !== b.rounding || a.controlForm !== b.controlForm || !same(a.examWeight, b.examWeight)) return false;
  return a.preset !== 'KP_WEIGHTED' || kpNumbers.every((n) => same(a.weights[n] ?? 0, b.weights[n] ?? 0));
}

/** Рівні ваги КП: по 1 кожному (ваги відносні, core їх нормує). */
export const evenWeights = (kpNumbers: readonly number[]): Record<number, number> => Object.fromEntries(kpNumbers.map((n) => [n, 1]));

const decimals = (value: number) => (String(value).split('.')[1] ?? '').length;

/** Чому формулу не можна зберегти (ті самі правила, що 400 core), або null. `control` — з яким рахуватиметься. */
export function formulaProblem(draft: FinalFormulaDraft, kpNumbers: readonly number[], control: FinalControl): string | null {
  if (draft.inherit) return null;
  if (draft.preset === 'KP_WEIGHTED') {
    if (kpNumbers.length === 0) return 'У журналі ще немає контрольних періодів: вагам нема до чого стати.';
    const weights = kpNumbers.map((n) => draft.weights[n] ?? 0);
    if (weights.some((w) => !Number.isFinite(w) || w < 0 || w > KP_WEIGHT_MAX || decimals(w) > DECIMALS_MAX)) {
      return `Вага КП — від 0 до ${KP_WEIGHT_MAX}, до трьох знаків після коми.`;
    }
    if (weights.every((w) => w === 0)) return 'Для зваженого середнього вкажіть вагу хоча б одного КП.';
  }
  if (control === 'EXAM') {
    const w = draft.examWeight;
    if (!Number.isFinite(w) || w <= 0 || w > 1 || decimals(w) > DECIMALS_MAX) return 'Вага іспиту — більше 0 і не більше 1, до трьох знаків після коми.';
  }
  return null;
}

/** Формула, з якою рахувати перегляд. */
export interface EffectiveFormula {
  preset: FinalPreset;
  weights: Readonly<Record<number, number>>;
  examWeight: number;
  rounding: FinalRounding;
  control: FinalControl;
}

/**
 * Формула для перегляду чернетки. null — правил не знати: «як у коледжі» для журналу, що зараз має свою формулу
 * (формулу коледжу викладачеві сервер не віддає; її покаже збережена відповідь).
 */
export function effectiveOf(draft: FinalFormulaDraft, formula: FinalFormulaDto): EffectiveFormula | null {
  if (draft.inherit) {
    if (formula.scope !== 'COLLEGE') return null;
    return { ...draftOf(formula), control: formula.loadControl ?? 'NONE' };
  }
  return { ...draft, control: draft.controlForm ?? formula.loadControl ?? 'NONE' };
}

/** Формула журналу, як її рахує сервер зараз. */
export const formulaEffective = (formula: FinalFormulaDto): EffectiveFormula => ({
  ...draftOf(formula),
  control: formula.control ?? formula.loadControl ?? 'NONE',
});

// ───────────────────────── Що рахує формула ─────────────────────────

/** КП журналу (не прихований стовпець) за номером. */
export interface FinalKp {
  number: number;
  columnId: Uuid;
}

/** Значення КП студента: null — замало (`tooFew`) чи немає оцінок; «на» в клітинці КП — `notCertified`. */
export interface FinalKpValue {
  value: number | null;
  tooFew: boolean;
  notCertified: boolean;
}

/** Що формула бере в одного студента: КП за стовпцем, клітинка іспиту (null — немає), середній бал рядка. */
export interface FinalStudentInputs {
  kps: ReadonlyMap<Uuid, FinalKpValue>;
  exam: { value: number | null; notCertified: boolean } | null;
  average: number | null;
}

export interface FinalInputs {
  kps: readonly FinalKp[];
  examColumnId: Uuid | null;
  students: ReadonlyMap<Uuid, FinalStudentInputs>;
}

/**
 * Що формула бере з прочитаного журналу (усього семестру): значення КП (`derived`), «на» в клітинці КП, оцінка
 * чи позначка в стовпці іспиту, середній бал рядка (ті самі правила, що «Сер.» у сітці).
 */
export function finalInputs(book: Pick<GradebookDto, 'students' | 'columns' | 'entries' | 'marks' | 'derived' | 'controlPeriods'>): FinalInputs {
  const columns = new Map(book.columns.map((c) => [c.id, c]));
  const marks = new Map(book.marks.map((m) => [m.id, m]));
  const entries = new Map(book.entries.map((e) => [entryKey(e.columnId, e.studentId), e]));
  const derived = new Map((book.derived ?? []).map((d) => [entryKey(d.columnId, d.studentId), d]));
  const kps = (book.controlPeriods ?? [])
    .filter((kp) => {
      const column = columns.get(kp.columnId);
      return column !== undefined && column.state !== 'HIDDEN';
    })
    .map((kp) => ({ number: kp.number, columnId: kp.columnId }))
    .sort((a, b) => a.number - b.number);
  const exam = book.columns.find((c) => c.kind === 'EXAM' && c.state !== 'HIDDEN') ?? null;
  const zero = (markId: Uuid | null) => (markId ? marks.get(markId)?.averageMode === 'ZERO' : false);
  const students = new Map<Uuid, FinalStudentInputs>();
  for (const row of book.students) {
    const id = row.student.id;
    const kpValues = new Map<Uuid, FinalKpValue>();
    for (const kp of kps) {
      const cell = entries.get(entryKey(kp.columnId, id));
      const value = derived.get(entryKey(kp.columnId, id));
      const notCertified = cell !== undefined && cell.grade === null && zero(cell.markId);
      kpValues.set(kp.columnId, { value: notCertified ? null : (value?.value ?? null), tooFew: value?.status === 'TOO_FEW_GRADES', notCertified });
    }
    let examCell: FinalStudentInputs['exam'] = null;
    const examEntry = exam ? entries.get(entryKey(exam.id, id)) : undefined;
    if (examEntry) {
      const mark = examEntry.markId ? marks.get(examEntry.markId) : undefined;
      if (examEntry.grade !== null) examCell = { value: examEntry.grade, notCertified: false };
      else if (mark?.averageMode === 'ZERO') examCell = { value: 0, notCertified: true };
      else if (mark?.averageMode === 'VALUE' && mark.numericValue !== null) examCell = { value: Number(mark.numericValue), notCertified: false };
      else examCell = { value: null, notCertified: false };
    }
    const cells = book.columns.map((column) => ({ column, entry: entries.get(entryKey(column.id, id)) }));
    students.set(id, { kps: kpValues, exam: examCell, average: rowSummary(cells, marks).average });
  }
  return { kps, examColumnId: exam?.id ?? null, students };
}

interface RawTerm {
  key: string;
  label: string;
  columnId: Uuid | null;
  value: number | null;
  weight: number;
  note: FinalTermNote;
}

function semesterTerms(formula: EffectiveFormula, inputs: FinalInputs, student: FinalStudentInputs | undefined): { terms: RawTerm[]; fallback: boolean } {
  const average: RawTerm = {
    key: 'AVERAGE',
    label: 'Середній бал',
    columnId: null,
    value: student?.average ?? null,
    weight: 1,
    note: student?.average === null || student?.average === undefined ? 'MISSING' : 'NONE',
  };
  if (formula.preset === 'GRADES_AVERAGE') return { terms: [average], fallback: false };
  const kps = formula.preset === 'KP_WEIGHTED' ? inputs.kps.filter((kp) => (formula.weights[kp.number] ?? 0) > 0) : inputs.kps;
  if (kps.length === 0) return { terms: [average], fallback: true };
  const terms = kps.map((kp): RawTerm => {
    const weight = formula.preset === 'KP_WEIGHTED' ? (formula.weights[kp.number] ?? 0) : 1;
    const cell = student?.kps.get(kp.columnId);
    const base = { key: `KP${kp.number}`, label: `КП${kp.number}`, columnId: kp.columnId, weight };
    if (cell?.notCertified) return { ...base, value: 0, note: 'NOT_CERTIFIED' };
    if (!cell || cell.value === null) return { ...base, value: null, note: cell?.tooFew ? 'TOO_FEW_GRADES' : 'MISSING' };
    return { ...base, value: cell.value, note: 'NONE' };
  });
  return { terms, fallback: false };
}

function examTerm(inputs: FinalInputs, student: FinalStudentInputs | undefined, weight: number): RawTerm {
  const base = { key: 'EXAM', label: 'Іспит', columnId: inputs.examColumnId, weight };
  const exam = student?.exam;
  if (!exam || exam.value === null) return { ...base, value: null, note: 'MISSING' };
  return { ...base, value: exam.value, note: exam.notCertified ? 'NOT_CERTIFIED' : 'NONE' };
}

const roundTo = (value: number, places: number) => {
  const factor = 10 ** places;
  return Math.floor(value * factor + 0.5 + EPSILON) / factor;
};

function rounded(exact: number, rounding: FinalRounding): number {
  if (rounding === 'FLOOR') return Math.floor(exact + EPSILON);
  if (rounding === 'CEIL') return Math.ceil(exact - EPSILON);
  return Math.floor(exact + 0.5 + EPSILON);
}

/** Точне середнє з двома знаками, або більше, якщо два прочиталися б як інша оцінка (4,495 → «4,495», не «4,50»). */
function shownExact(sum: number, value: number, rounding: FinalRounding): number {
  let places = 2;
  let shown = roundTo(sum, places);
  while (rounded(shown, rounding) !== value && places < 8) {
    places += 1;
    shown = roundTo(sum, places);
  }
  return shown;
}

/**
 * Підсумкова студента за формулою, як `FinalCalculator` у core (без ручної, перескладання й «на» в стовпці
 * підсумкової — їх додає {@link previewFinal}).
 */
export function computeFinal(formula: EffectiveFormula, inputs: FinalInputs, studentId: Uuid, scale: GradeScale): FinalValueDto {
  const student = inputs.students.get(studentId);
  const { terms: semester, fallback } = semesterTerms(formula, inputs, student);
  let raw = semester;
  if (formula.control === 'EXAM') {
    const share = 1 - formula.examWeight;
    const total = semester.reduce((sum, term) => sum + term.weight, 0);
    raw = semester.map((term) => ({ ...term, weight: total === 0 ? 0 : (term.weight * share) / total }));
    raw.push(examTerm(inputs, student, formula.examWeight));
  }
  const weighted = raw.filter((term) => term.weight > 0);
  const total = weighted.reduce((sum, term) => sum + term.weight, 0);
  const terms: FinalTermDto[] = weighted.map((term) => ({ ...term, weight: roundTo(term.weight / total, 3) }));
  const empty: FinalValueDto = {
    studentId,
    columnId: null,
    value: null,
    display: null,
    status: 'INCOMPLETE',
    passed: null,
    computed: null,
    exact: null,
    explanation: null,
    terms,
    missing: terms.filter((t) => t.value === null).map((t) => t.key),
    reason: null,
    fallback,
    debt: null,
  };
  if (weighted.length === 0) return { ...empty, explanation: 'Немає з чого рахувати.' };
  if (weighted.some((term) => term.value === null)) return { ...empty, explanation: weightedText(terms, null, null) };
  const sum = weighted.reduce((acc, term) => acc + (term.value as number) * (term.weight / total), 0);
  const range = GRADE_SCALES[scale];
  const formulaValue = rounded(sum, formula.rounding);
  const value = Math.min(range.max, Math.max(range.min, formulaValue));
  const exact = shownExact(sum, formulaValue, formula.rounding);
  const passed = value > UNSATISFACTORY_MAX[scale];
  return {
    ...empty,
    value,
    display: formula.control === 'CREDIT' ? (passed ? 'зар' : 'нз') : String(value),
    status: 'COMPUTED',
    passed,
    computed: value,
    exact,
    explanation: weightedText(terms, exact, formulaValue),
    missing: [],
  };
}

/** Ручна з причиною, перескладання й «на» в стовпці підсумкової — понад формулою: інша формула їх не змінює. */
const KEPT: ReadonlySet<FinalValueDto['status']> = new Set(['OVERRIDDEN', 'RETAKEN', 'NOT_CERTIFIED']);

/** Підсумкова з новою формулою для перегляду: те, що понад формулою, лишається, змінюється лише її розрахунок. */
export function previewFinal(formula: EffectiveFormula, inputs: FinalInputs, current: FinalValueDto, scale: GradeScale): FinalValueDto {
  const next = computeFinal(formula, inputs, current.studentId, scale);
  if (!KEPT.has(current.status)) return next;
  return { ...current, computed: next.value, exact: next.exact, explanation: next.explanation, terms: next.terms, missing: next.missing, fallback: next.fallback };
}

// ───────────────────────── Словами ─────────────────────────

/** «4», «4,5», «0,333» — число з комою без зайвих нулів, як пише коледж (`WeightedAverageCalculator.number`). */
export function numberText(value: number | null): string {
  if (value === null) return '—';
  return String(roundTo(value, 8)).replace('.', ',');
}

/** Значення доданка в поясненні: «4», «на (0)», «—». */
const termValue = (term: Pick<FinalTermDto, 'value' | 'note'>) => (term.note === 'NOT_CERTIFIED' ? 'на (0)' : numberText(term.value));

/** «КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5»; один доданок — «Середній бал 3,67 → 4»; бракує — «Ще немає: КП2.». */
function weightedText(terms: readonly FinalTermDto[], exact: number | null, value: number | null): string {
  if (exact === null || value === null) {
    return `Ще немає: ${terms
      .filter((t) => t.value === null)
      .map((t) => t.label)
      .join(', ')}.`;
  }
  const [only] = terms;
  if (terms.length === 1 && only) return `${only.label} ${termValue(only)} → ${numberText(value)}`;
  return `${terms.map((t) => `${t.label} ${termValue(t)} ×${numberText(t.weight)}`).join(' + ')} = ${numberText(exact)} → ${numberText(value)}`;
}

/** Що стоїть у клітинці підсумкової: «5», «зар», «нз», «на», «н/а» (бракує частини формули). */
export function finalText(final: Pick<FinalValueDto, 'display'> | undefined): string {
  if (!final) return '';
  return final.display ?? 'н/а';
}

/** Значення доданка в стрічці: «4», «на», «н/а» (замало оцінок), «—» (ще немає). */
export function termShort(term: Pick<FinalTermDto, 'value' | 'note'>): string {
  if (term.note === 'NOT_CERTIFIED') return 'на';
  if (term.note === 'TOO_FEW_GRADES') return 'н/а';
  return numberText(term.value);
}

/** Чого бракує: «ще немає КП2, Іспит»; КП із замалою кількістю оцінок — «КП2 (замало оцінок)». */
export function missingText(final: Pick<FinalValueDto, 'terms'>): string {
  const missing = final.terms.filter((t) => t.value === null).map((t) => (t.note === 'TOO_FEW_GRADES' ? `${t.label} (замало оцінок)` : t.label));
  return missing.length === 0 ? 'немає з чого рахувати' : `ще немає ${missing.join(', ')}`;
}

const CREDIT_DISPLAY: ReadonlySet<string> = new Set(['зар', 'нз']);

/**
 * Розрахунок одним реченням: «5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5»; залік — «зар: … → 4»; ручна —
 * «5 — <причина>; за формулою …»; бракує — «н/а — ще немає КП2».
 */
export function explanationText(final: FinalValueDto): string {
  const formula = final.explanation ?? '';
  if (final.status === 'INCOMPLETE') return `н/а — ${missingText(final)}`;
  if (final.status === 'COMPUTED') return CREDIT_DISPLAY.has(final.display ?? '') ? `${final.display}: ${formula}` : `${finalText(final)} = ${formula}`;
  const why = final.reason ?? (final.status === 'NOT_CERTIFIED' ? 'не атестовано' : 'виставлено вручну');
  return `${finalText(final)} — ${why}${formula && final.computed !== null ? `; за формулою ${formula}` : ''}`;
}

/** Короткий підпис підсумкової для читача екрана в клітинці: «Підсумкова: 5». */
export function finalAria(final: FinalValueDto | undefined): string {
  return `Підсумкова: ${final ? finalText(final) : 'немає'}`;
}

/** Формула одним рядком: «Середнє КП, округлення до найближчого», з іспитом — «…; іспит 0,5». */
export function formulaText(formula: EffectiveFormula): string {
  const exam = formula.control === 'EXAM' ? `; іспит ${numberText(formula.examWeight)}` : '';
  const credit = formula.control === 'CREDIT' ? '; залік' : '';
  return `${PRESET_LABEL[formula.preset]}, округлення ${FINAL_ROUNDING_LABEL[formula.rounding].toLowerCase()}${exam}${credit}`;
}

/** Студенти, у яких підсумкова з новою формулою інша, ніж зараз на сервері. */
export function changedFinals(current: readonly FinalValueDto[], next: readonly FinalValueDto[]): Set<Uuid> {
  const was = new Map(current.map((s) => [s.studentId, finalText(s)]));
  return new Set(next.filter((s) => was.get(s.studentId) !== finalText(s)).map((s) => s.studentId));
}

// ───────────────────────── Закриття відомості ─────────────────────────

/** Що не дає закрити — першим. */
export const sortChecklist = (items: readonly FinalsCheckDto[]): FinalsCheckDto[] =>
  [...items].sort((a, b) => (a.severity === b.severity ? 0 : a.severity === 'BLOCKER' ? -1 : 1));

export const checklistBlocked = (items: readonly FinalsCheckDto[]): boolean => items.some((item) => item.severity === 'BLOCKER');

/** «3 академборги», «1 академборг», «5 академборгів». */
export function debtsText(count: number): string {
  const tail = count % 100;
  const last = count % 10;
  const word = tail >= 11 && tail <= 14 ? 'академборгів' : last === 1 ? 'академборг' : last >= 2 && last <= 4 ? 'академборги' : 'академборгів';
  return `${count} ${word}`;
}

// ───────────────────────── Підказка аномалій (J-13) ─────────────────────────

/**
 * Мабуть, інша оцінка: набране — та сама цифра кілька разів і за межею шкали («55» у 5-бальному журналі → 5,
 * «111» у 12-бальному → 11). Повертає найдовше повторення цифри, що входить у шкалу; null — підказки немає.
 */
export function anomalyHint(text: string, range: { min: number; max: number } | null): number | null {
  if (!range) return null;
  const typed = text.trim();
  if (!/^(\d)\1+$/.test(typed)) return null;
  if (Number(typed) <= range.max) return null;
  const digit = typed[0] as string;
  for (let length = typed.length - 1; length >= 1; length -= 1) {
    const candidate = Number(digit.repeat(length));
    if (candidate >= range.min && candidate <= range.max) return candidate;
  }
  return null;
}
