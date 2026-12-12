/**
 * Client copy of the rating calculator (core `RatingCalculator`, lane 1-7a) for the live sample on the formula
 * page. It must give the same numbers as the server: both are checked against the shared cases
 * (`rating-cases.json`, a copy of `testdata/rating-cases.json`).
 *
 * The college formula (vision «Рейтинг: як рахує коледж зараз»):
 *   academic = Σ(grade × coefficient) / Σ coefficients / scaleMax × academicMax
 *   score    = min(academic + min(extra, extraCap), totalCap)
 * «на» counts as 0 with its coefficient in the denominator; «зар» is left out or counts as the top grade; the
 * points above the extra cap are kept for the tie-break. Limits are shares of the budget students, FLOOR.
 */
import type { LimitRounding, RatingSchemeUpdate } from '@/api/rating';
import { add, ceil, cmp, div, floor, formatDecimal, fraction, isZero, max, min, mul, parseDecimal, sub, ZERO, type Fraction } from './decimal';

/** A final grade on the five-point scale, «на» (not attested) or «зар» (credit without a grade). */
export type RatingGrade = number | 'NA' | 'CREDIT';

export interface RatingDisciplineInput {
  coefficient: number | string;
  grade: RatingGrade;
}

export interface RatingStudentInput {
  disciplines: readonly RatingDisciplineInput[];
  /** Approved extra points (may exceed the cap: the rest goes to the tie-break). */
  extra: number | string;
}

/** The parts of the scheme the calculator reads (the stored DTO or the form draft). */
export type RatingFormula = Pick<
  RatingSchemeUpdate,
  'academicMax' | 'extraCap' | 'totalCap' | 'notAttestedAsZero' | 'creditPolicy' | 'admission' | 'limits' | 'tieBreak'
> & { scaleMax: number };

export type NotAdmittedReason = 'NOT_ATTESTED' | 'FAILING' | 'NO_GRADES';

export interface RatingResult {
  admitted: boolean;
  reasons: NotAdmittedReason[];
  /** Σ(grade × coefficient) over the counted disciplines. */
  weightedSum: Fraction;
  /** Σ coefficients of the counted disciplines (the denominator). */
  coefficientSum: Fraction;
  /** The weighted average on the grade scale (0 when nothing counts). */
  average: Fraction;
  academic: Fraction;
  extraApplied: Fraction;
  /** Extra points above the cap (tie-break only). */
  extraOverflow: Fraction;
  /** The rating score, capped. */
  total: Fraction;
  /** Disciplines with «на» or 2 (they also show as debts in the curator's cabinet). */
  lowGrades: number;
}

export function computeRating(formula: RatingFormula, student: RatingStudentInput): RatingResult {
  let weightedSum = ZERO;
  let coefficientSum = ZERO;
  let notAttested = false;
  let failing = false;
  let lowGrades = 0;
  const top = fraction(BigInt(formula.scaleMax));

  for (const discipline of student.disciplines) {
    const coefficient = parseDecimal(discipline.coefficient);
    if (discipline.grade === 'CREDIT') {
      if (formula.creditPolicy === 'AS_MAX') {
        weightedSum = add(weightedSum, mul(top, coefficient));
        coefficientSum = add(coefficientSum, coefficient);
      }
      continue;
    }
    if (discipline.grade === 'NA') {
      notAttested = true;
      lowGrades += 1;
      // «на» = 0: nothing in the numerator; the coefficient stays in the denominator unless the scheme says no
      if (formula.notAttestedAsZero) coefficientSum = add(coefficientSum, coefficient);
      continue;
    }
    if (discipline.grade <= 2) {
      failing = true;
      lowGrades += 1;
    }
    weightedSum = add(weightedSum, mul(fraction(BigInt(discipline.grade)), coefficient));
    coefficientSum = add(coefficientSum, coefficient);
  }

  const average = isZero(coefficientSum) ? ZERO : div(weightedSum, coefficientSum);
  const academic = div(mul(average, parseDecimal(formula.academicMax)), top);
  const extra = max(ZERO, parseDecimal(student.extra));
  const cap = parseDecimal(formula.extraCap);
  const extraApplied = min(extra, cap);
  const extraOverflow = sub(extra, extraApplied);
  const total = min(add(academic, extraApplied), parseDecimal(formula.totalCap));

  const reasons: NotAdmittedReason[] = [];
  if (isZero(coefficientSum)) reasons.push('NO_GRADES');
  if (notAttested && formula.admission.excludeNotAttested) reasons.push('NOT_ATTESTED');
  if (failing && formula.admission.excludeFailing) reasons.push('FAILING');

  return {
    admitted: reasons.length === 0,
    reasons,
    weightedSum,
    coefficientSum,
    average,
    academic,
    extraApplied,
    extraOverflow,
    total,
    lowGrades,
  };
}

function roundPlaces(value: Fraction, rounding: LimitRounding): number {
  switch (rounding) {
    case 'FLOOR':
      return Number(floor(value));
    case 'CEILING':
      return Number(ceil(value));
    case 'HALF_UP':
      return Number(floor(add(value, fraction(1n, 2n))));
  }
}

export interface RatingLimits {
  /** Places for special success (inside the scholarship places). */
  special: number;
  /** All scholarship places. */
  scholarship: number;
}

/** Places on the list for `budgetStudents` students: 44 → 4 special and 17 in all (FLOOR, 10 % and 40 %). */
export function computeLimits(limits: RatingSchemeUpdate['limits'], budgetStudents: number): RatingLimits {
  const students = fraction(BigInt(Math.max(0, Math.trunc(budgetStudents))));
  const share = (percent: number) => div(mul(students, parseDecimal(percent)), fraction(100n));
  const scholarship = roundPlaces(share(limits.scholarshipPercent), limits.rounding);
  const special = Math.min(roundPlaces(share(limits.specialPercent), limits.rounding), scholarship);
  return { special, scholarship };
}

/** Minimum share of the academic part in the rating score (Cabinet of Ministers order). */
export const MIN_ACADEMIC_SHARE_PERCENT = 90;

export interface SchemeProblem {
  field: string;
  message: string;
}

const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/**
 * Why a formula cannot be saved, as the server would answer (400 `RATING_SCHEME_INVALID`). Empty: valid. The
 * page shows these as the admin types, the server checks the same rules again.
 */
export function schemeProblems(formula: Omit<RatingFormula, 'scaleMax'>): SchemeProblem[] {
  const problems: SchemeProblem[] = [];
  const { academicMax, extraCap, totalCap, limits, tieBreak } = formula;

  if (!isNumber(totalCap) || totalCap <= 0) problems.push({ field: 'totalCap', message: 'Найбільший рейтинговий бал має бути більшим за нуль.' });
  if (!isNumber(academicMax) || academicMax <= 0) problems.push({ field: 'academicMax', message: 'Бал за успішність має бути більшим за нуль.' });
  if (!isNumber(extraCap) || extraCap < 0) problems.push({ field: 'extraCap', message: 'Додаткових балів не може бути менше за нуль.' });

  if (isNumber(totalCap) && totalCap > 0 && isNumber(academicMax) && academicMax > 0) {
    if (academicMax > totalCap) {
      problems.push({ field: 'academicMax', message: `Бал за успішність не може перевищувати весь рейтинговий бал (${formatDecimal(parseDecimal(totalCap))}).` });
    } else if (cmp(mul(parseDecimal(academicMax), fraction(100n)), mul(parseDecimal(totalCap), fraction(BigInt(MIN_ACADEMIC_SHARE_PERCENT)))) < 0) {
      const least = formatDecimal(div(mul(parseDecimal(totalCap), fraction(BigInt(MIN_ACADEMIC_SHARE_PERCENT))), fraction(100n)));
      problems.push({
        field: 'academicMax',
        message: `Успішність має давати щонайменше ${MIN_ACADEMIC_SHARE_PERCENT} % рейтингового бала: при максимумі ${formatDecimal(parseDecimal(totalCap))} це не менше ${least}.`,
      });
    }
  }

  const { scholarshipPercent, specialPercent } = limits;
  if (!isNumber(scholarshipPercent) || scholarshipPercent <= 0 || scholarshipPercent > 100) {
    problems.push({ field: 'limits.scholarshipPercent', message: 'Частка на стипендію — від 1 до 100 %.' });
  }
  if (!isNumber(specialPercent) || specialPercent < 0 || specialPercent > 100) {
    problems.push({ field: 'limits.specialPercent', message: 'Частка за особливі успіхи — від 0 до 100 %.' });
  } else if (isNumber(scholarshipPercent) && specialPercent > scholarshipPercent) {
    problems.push({ field: 'limits.specialPercent', message: 'Особливі успіхи входять у стипендійний ліміт, тож їхня частка не може бути більшою.' });
  }

  if (tieBreak.length === 0) problems.push({ field: 'tieBreak', message: 'Вкажіть, як упорядкувати однакові бали.' });
  else if (new Set(tieBreak).size !== tieBreak.length) problems.push({ field: 'tieBreak', message: 'Кожне правило порядку — один раз.' });

  return problems;
}
