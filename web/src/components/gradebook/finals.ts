/**
 * Підсумкова оцінка журналу (ROADMAP 3-1b, J-03, J-13): розрахунок для попереднього перегляду формули, пояснення
 * словами («5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5»), перевірка формули перед збереженням і підказка аномалій під
 * час набору (55 у 5-бальному журналі — мабуть, 5).
 *
 * Правда — у core (`WeightedAverageCalculator`, lane 3-1a): сітка показує його `FinalStudentDto`. Тут — те саме
 * правило, щоб редактор формули показав нові підсумкові ще до збереження.
 */
import type {
  FinalCollegeFormulaDto,
  FinalCredit,
  FinalFormulaDto,
  FinalFormulaRequest,
  FinalPreset,
  FinalRounding,
  FinalsCheckDto,
  FinalSourceDto,
  FinalStudentDto,
  FinalTermDto,
  FinalWeightDto,
} from '@/api/finals';
import type { GradeScale, Uuid } from '@/api/types';
import { GRADE_SCALES, UNSATISFACTORY_MAX } from './grid-model';

/** Похибка дробів з плаваючою комою: 4,4999999 — це 4,5 (core рахує BigDecimal). */
const EPSILON = 1e-9;

/** Типові частки пресета EXAM (DEC-24). */
export const DEFAULT_EXAM_WEIGHTS = { semester: 0.5, exam: 0.5 } as const;

/** Типовий поріг «зар» у шкалі: «задовільно» і вище (3 з 5, 4 з 12, 60 зі 100). */
export const defaultCreditThreshold = (scale: GradeScale): number => UNSATISFACTORY_MAX[scale] + 1;

export const PRESET_LABEL: Readonly<Record<FinalPreset, string>> = {
  KP_AVERAGE: 'Середнє КП',
  WEIGHTED: 'КП з вагами',
  EXAM: 'Семестр і екзамен',
  CREDIT: 'Залік',
};

export const PRESET_HINT: Readonly<Record<FinalPreset, string>> = {
  KP_AVERAGE: 'Усі контрольні періоди важать однаково.',
  WEIGHTED: 'Кожному КП — своя вага, разом 1.',
  EXAM: 'Середнє КП і оцінка за екзамен, кожне зі своєю часткою.',
  CREDIT: 'Середнє КП не нижче порогу — «зар», інакше «нз».',
};

export const FINAL_ROUNDING_LABEL: Readonly<Record<FinalRounding, string>> = {
  HALF_UP: 'До найближчого',
  FLOOR: 'Униз',
  CEIL: 'Угору',
};

export const CREDIT_TEXT: Readonly<Record<FinalCredit, string>> = { PASSED: 'зар', FAILED: 'нз' };

/** Формула, як її редагують (без службових полів). */
export interface FinalFormulaDraft {
  useCollege: boolean;
  preset: FinalPreset;
  rounding: FinalRounding;
  /** Ваги КП за id стовпця (лише WEIGHTED). */
  weights: Readonly<Record<Uuid, number>>;
  semesterWeight: number;
  examWeight: number;
  creditThreshold: number;
}

export function draftOf(formula: FinalFormulaDto, scale: GradeScale): FinalFormulaDraft {
  return {
    useCollege: formula.scope === 'COLLEGE',
    preset: formula.preset,
    rounding: formula.rounding,
    weights: Object.fromEntries(formula.weights.map((w) => [w.columnId, w.weight])),
    semesterWeight: formula.semesterWeight ?? DEFAULT_EXAM_WEIGHTS.semester,
    examWeight: formula.examWeight ?? DEFAULT_EXAM_WEIGHTS.exam,
    creditThreshold: formula.creditThreshold ?? defaultCreditThreshold(scale),
  };
}

/** Тіло PUT …/final-formula з чернетки: поля, що пресет не читає, — null чи порожні. */
export function requestOf(draft: FinalFormulaDraft, version: number, kpColumns: readonly Uuid[], reason: string | null = null): FinalFormulaRequest {
  const weights: FinalWeightDto[] = draft.preset === 'WEIGHTED' ? kpColumns.map((columnId) => ({ columnId, weight: draft.weights[columnId] ?? 0 })) : [];
  return {
    version,
    useCollege: draft.useCollege || undefined,
    preset: draft.preset,
    rounding: draft.rounding,
    weights,
    semesterWeight: draft.preset === 'EXAM' ? draft.semesterWeight : null,
    examWeight: draft.preset === 'EXAM' ? draft.examWeight : null,
    creditThreshold: draft.preset === 'CREDIT' ? draft.creditThreshold : null,
    reason,
  };
}

/** Однакові формули (кнопка «Зберегти» — лише коли є що зберегти). */
export function sameDraft(a: FinalFormulaDraft, b: FinalFormulaDraft, kpColumns: readonly Uuid[]): boolean {
  if (a.useCollege !== b.useCollege) return false;
  if (a.useCollege) return true;
  if (a.preset !== b.preset || a.rounding !== b.rounding) return false;
  if (a.preset === 'WEIGHTED') return kpColumns.every((id) => Math.abs((a.weights[id] ?? 0) - (b.weights[id] ?? 0)) < EPSILON);
  if (a.preset === 'EXAM') return Math.abs(a.semesterWeight - b.semesterWeight) < EPSILON && Math.abs(a.examWeight - b.examWeight) < EPSILON;
  if (a.preset === 'CREDIT') return Math.abs(a.creditThreshold - b.creditThreshold) < EPSILON;
  return true;
}

/** Рівні ваги КП, що разом дають 1 (останній добирає залишок): 0,33 + 0,33 + 0,34. */
export function evenWeights(kpColumns: readonly Uuid[]): Record<Uuid, number> {
  const n = kpColumns.length;
  if (n === 0) return {};
  const share = Math.floor(100 / n) / 100;
  return Object.fromEntries(kpColumns.map((id, index) => [id, index === n - 1 ? round2(1 - share * (n - 1)) : share]));
}

const round2 = (value: number) => Math.round((value + (value >= 0 ? EPSILON : -EPSILON)) * 100) / 100;

/**
 * Чому формулу не можна зберегти (як 400/422 core), або null. `kpColumns` — КП журналу; `hasExam` — є стовпець
 * екзамену.
 */
export function formulaProblem(draft: FinalFormulaDraft, kpColumns: readonly Uuid[], scale: GradeScale): string | null {
  if (draft.useCollege) return null;
  const weightOk = (w: number) => Number.isFinite(w) && w >= 0 && w <= 1;
  if (draft.preset === 'WEIGHTED') {
    if (kpColumns.length === 0) return 'У журналі ще немає контрольних періодів: вагам нема до чого стати.';
    const weights = kpColumns.map((id) => draft.weights[id] ?? 0);
    if (!weights.every(weightOk)) return 'Вага КП — від 0 до 1.';
    const sum = weights.reduce((total, w) => total + w, 0);
    if (Math.abs(sum - 1) > 0.001) return `Ваги КП разом мають дати 1, а зараз ${weightText(round2(sum))}.`;
  }
  if (draft.preset === 'EXAM') {
    if (!weightOk(draft.semesterWeight) || !weightOk(draft.examWeight)) return 'Частка — від 0 до 1.';
    if (Math.abs(draft.semesterWeight + draft.examWeight - 1) > 0.001) return 'Частки семестру й екзамену разом мають дати 1.';
  }
  if (draft.preset === 'CREDIT') {
    const range = GRADE_SCALES[scale];
    if (!Number.isFinite(draft.creditThreshold) || draft.creditThreshold < range.min || draft.creditThreshold > range.max) {
      return `Поріг заліку — від ${range.min} до ${range.max}.`;
    }
  }
  return null;
}

/** Формула, з якою рахувати: чернетка «як у коледжі» — формула коледжу, яку повернув сервер. */
export interface EffectiveFormula {
  preset: FinalPreset;
  rounding: FinalRounding;
  weights: Readonly<Record<Uuid, number>>;
  semesterWeight: number;
  examWeight: number;
  creditThreshold: number;
}

const valueOf = (source: FinalSourceDto | undefined, studentId: Uuid) => source?.values.find((v) => v.studentId === studentId);

/** Число доданка: «на» — 0, інакше значення (null — немає). */
const termNumber = (term: Pick<FinalTermDto, 'value' | 'notCertified'>): number | null => (term.notCertified ? 0 : term.value);

function rounded(exact: number, rounding: FinalRounding): number {
  if (rounding === 'FLOOR') return Math.floor(exact + EPSILON);
  if (rounding === 'CEIL') return Math.ceil(exact - EPSILON);
  return Math.floor(exact + 0.5 + EPSILON);
}

/**
 * Підсумкова студента за формулою з джерел (КП і екзамен): доданки пояснення, зважене середнє, ціла оцінка чи
 * залік, і чи відкриється борг. Бракує значення — «н/а» (`INCOMPLETE`), борг.
 */
export function computeFinal(formula: EffectiveFormula, sources: readonly FinalSourceDto[], studentId: Uuid, scale: GradeScale): FinalStudentDto {
  const kps = sources.filter((s) => s.kind === 'CONTROL_PERIOD');
  const exam = sources.find((s) => s.kind === 'EXAM');
  const kpTerm = (source: FinalSourceDto, weight: number): FinalTermDto => {
    const cell = valueOf(source, studentId);
    return { kind: 'CONTROL_PERIOD', columnId: source.columnId, label: source.label, value: cell?.value ?? null, weight, notCertified: cell?.notCertified ?? false };
  };
  let terms: FinalTermDto[];
  if (formula.preset === 'WEIGHTED') {
    terms = kps.filter((s) => (formula.weights[s.columnId] ?? 0) > 0).map((s) => kpTerm(s, formula.weights[s.columnId] ?? 0));
  } else if (formula.preset === 'EXAM') {
    const parts = kps.map((s) => kpTerm(s, 1 / kps.length));
    const semester = semesterValue(parts);
    const examCell = exam ? valueOf(exam, studentId) : undefined;
    terms = [
      { kind: 'SEMESTER', columnId: null, label: 'Семестр', value: semester, weight: formula.semesterWeight, notCertified: false },
      { kind: 'EXAM', columnId: exam?.columnId ?? null, label: exam?.label ?? 'Екзамен', value: examCell?.value ?? null, weight: formula.examWeight, notCertified: examCell?.notCertified ?? false },
    ];
  } else {
    terms = kps.map((s) => kpTerm(s, 1 / kps.length));
  }
  const numbers = terms.map(termNumber);
  const incomplete = terms.length === 0 || numbers.some((n) => n === null);
  if (incomplete) return { studentId, status: 'INCOMPLETE', value: null, credit: null, exact: null, terms, debt: true };
  const exact = numbers.reduce<number>((total, n, index) => total + (n as number) * (terms[index]?.weight ?? 0), 0);
  const shown = round2(exact);
  if (formula.preset === 'CREDIT') {
    const credit: FinalCredit = exact + EPSILON >= formula.creditThreshold ? 'PASSED' : 'FAILED';
    return { studentId, status: 'COMPUTED', value: null, credit, exact: shown, terms, debt: credit === 'FAILED' };
  }
  const value = rounded(exact, formula.rounding);
  return { studentId, status: 'COMPUTED', value, credit: null, exact: shown, terms, debt: value <= UNSATISFACTORY_MAX[scale] };
}

/** Семестрова для пресета EXAM: середнє КП (null — бракує КП). */
function semesterValue(parts: readonly FinalTermDto[]): number | null {
  if (parts.length === 0) return null;
  const numbers = parts.map(termNumber);
  if (numbers.some((n) => n === null)) return null;
  return (numbers as number[]).reduce((total, n) => total + n, 0) / numbers.length;
}

/** Типова формула коледжу як формула для розрахунку (коледж ваг КП не задає). */
export function collegeEffective(college: FinalCollegeFormulaDto, scale: GradeScale): EffectiveFormula {
  return {
    preset: college.preset,
    rounding: college.rounding,
    weights: {},
    semesterWeight: college.semesterWeight ?? DEFAULT_EXAM_WEIGHTS.semester,
    examWeight: college.examWeight ?? DEFAULT_EXAM_WEIGHTS.exam,
    creditThreshold: college.creditThreshold ?? defaultCreditThreshold(scale),
  };
}

/** Формула для розрахунку: своя з чернетки чи коледжу (`useCollege`). */
export function effectiveOf(draft: FinalFormulaDraft, college: FinalCollegeFormulaDto, scale: GradeScale): EffectiveFormula {
  return draft.useCollege ? collegeEffective(college, scale) : draft;
}

/** Формула журналу, як її рахує сервер зараз. */
export function formulaEffective(formula: FinalFormulaDto, scale: GradeScale): EffectiveFormula {
  return effectiveOf(draftOf(formula, scale), formula.college, scale);
}

// ───────────────────────── Словами ─────────────────────────

/** «4», «4,5», «4,33» — число з комою, без зайвих нулів (щонайбільше два знаки). */
export function numberText(value: number): string {
  const text = round2(value).toFixed(2);
  return text.replace(/\.?0+$/, '').replace('.', ',');
}

/** Зважене середнє: щонайменше один знак («4,0», «4,5», «4,33»), як у розкладі КП. */
export function exactText(value: number): string {
  const text = round2(value).toFixed(2);
  return (text.endsWith('0') ? text.slice(0, -1) : text).replace('.', ',');
}

/** Вага: «0,5», «0,33», «1». */
export const weightText = (weight: number): string => numberText(weight);

/** Що стоїть у клітинці підсумкової: «5», «зар», «нз», «н/а». */
export function finalText(student: Pick<FinalStudentDto, 'status' | 'value' | 'credit'> | undefined): string {
  if (!student) return '';
  if (student.status === 'INCOMPLETE') return 'н/а';
  if (student.credit) return CREDIT_TEXT[student.credit];
  return student.value === null ? '' : String(student.value);
}

/** Доданок: «КП1 4 ×0,5», «КП2 на (0) ×0,5», «Семестр 4,33 ×0,5». */
export function termText(term: FinalTermDto): string {
  const value = term.notCertified ? 'на (0)' : term.value === null ? '—' : numberText(term.value);
  return `${term.label} ${value} ×${weightText(term.weight)}`;
}

/** Чого бракує для підсумкової: «немає КП2», «немає оцінки за екзамен». */
export function missingText(student: Pick<FinalStudentDto, 'terms'>): string {
  const missing = student.terms.filter((t) => termNumber(t) === null);
  if (missing.length === 0) return 'немає контрольних періодів';
  const names = missing.map((t) => (t.kind === 'EXAM' ? 'оцінки за екзамен' : t.kind === 'SEMESTER' ? 'усіх КП для семестрової' : t.label));
  return `немає ${names.join(', ')}`;
}

/**
 * Розрахунок словами: «5 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5»; залік — «зар: КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5, поріг 3»;
 * бракує значення — «н/а — немає КП2».
 */
export function explanationText(student: FinalStudentDto, creditThreshold?: number): string {
  if (student.status === 'INCOMPLETE' || student.exact === null) return `н/а — ${missingText(student)}`;
  const sum = `${student.terms.map(termText).join(' + ')} = ${exactText(student.exact)}`;
  if (student.credit) return `${CREDIT_TEXT[student.credit]}: ${sum}${creditThreshold !== undefined ? `, поріг ${numberText(creditThreshold)}` : ''}`;
  return `${student.value ?? ''} = ${sum} → ${student.value ?? ''}`;
}

/** Короткий підпис підсумкової для читача екрана в клітинці: «Підсумкова 5» / «Підсумкова зар». */
export function finalAria(student: FinalStudentDto | undefined): string {
  if (!student) return 'Підсумкова: немає';
  if (student.status === 'INCOMPLETE') return 'Підсумкова: н/а';
  return `Підсумкова: ${student.credit ? CREDIT_TEXT[student.credit] : (student.value ?? '')}`;
}

/** Розклад семестрової для пресета EXAM: «КП1 4, КП2 5» (за джерелами студента). */
export function semesterParts(sources: readonly FinalSourceDto[], studentId: Uuid): string {
  return sources
    .filter((s) => s.kind === 'CONTROL_PERIOD')
    .map((s) => {
      const cell = valueOf(s, studentId);
      return `${s.label} ${cell?.notCertified ? 'на (0)' : cell?.value === null || cell?.value === undefined ? '—' : numberText(cell.value)}`;
    })
    .join(', ');
}

/** Скільки підсумкових зміниться з новою формулою (порівняння з тими, що зараз на сервері). */
export function changedFinals(current: readonly FinalStudentDto[], next: readonly FinalStudentDto[]): Set<Uuid> {
  const was = new Map(current.map((s) => [s.studentId, finalText(s)]));
  return new Set(next.filter((s) => was.get(s.studentId) !== finalText(s)).map((s) => s.studentId));
}

// ───────────────────────── Закриття відомості ─────────────────────────

/** Порядок рядків чек-листа: що не дає закрити — першим. */
const SEVERITY_ORDER = { BLOCKER: 0, WARNING: 1, INFO: 2, OK: 3 } as const;

export const sortChecklist = (items: readonly FinalsCheckDto[]): FinalsCheckDto[] =>
  [...items].sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]);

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
