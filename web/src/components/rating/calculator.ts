/**
 * Client copy of the rating formula (core `rating/RatingCalculator` and `RatingScheme.problems()`, lane 1-7a) for
 * the live sample on the formula page. It gives the same numbers, order and places as the server: both are checked
 * against the shared cases in `testdata/rating-cases.json` (vitest `calculator.test.ts`).
 *
 *   average  = Σ(five-point × coefficient) / Σ coefficient     (12/100-point grades converted by the journal's table)
 *   academic = average / 5 × academicMax
 *   total    = min(academic + min(extra, extraCap), totalCap)
 *
 * Numbers are exact fractions (`decimal.ts`), never floats: a place on the list must not flip on the last digit.
 */
import type { GradeScale, StudentFunding, Uuid } from '@/api/types';
import type { LimitRounding, RatingConversion, RatingScheme, TieBreak } from '@/api/rating';
import { add, ceil, cmp, div, floor, formatDecimal, fraction, isZero, min, mul, parseDecimal, ZERO, type Fraction } from './decimal';

// ───────────────────────── Inputs and results ─────────────────────────

/** The semester result of one discipline: a grade, «на», «зар», «нз» or nothing yet. */
export type OutcomeKind = 'GRADE' | 'NOT_CERTIFIED' | 'CREDITED' | 'NOT_CREDITED' | 'MISSING';

export interface RatingOutcome {
  disciplineId: Uuid;
  coefficient: number | string;
  kind: OutcomeKind;
  /** A whole grade of `scale` for GRADE. */
  grade?: number | null;
  scale?: GradeScale | null;
}

export interface RatingCandidate {
  studentId: Uuid;
  funding: StudentFunding;
  outcomes: readonly RatingOutcome[];
  /** Approved extra points before the cap. */
  extraPoints: number | string;
}

export type Exclusion = 'FUNDING' | 'NOT_CERTIFIED' | 'UNSATISFACTORY' | 'MISSING' | 'NO_GRADES';
export type TermNote =
  | 'GRADE'
  | 'CONVERTED'
  | 'NOT_CERTIFIED_ZERO'
  | 'NOT_CERTIFIED_EXCLUDED'
  | 'CREDITED_MAX'
  | 'NOT_CREDITED_ZERO'
  | 'CREDIT_EXCLUDED'
  | 'MISSING';
export type Allotment = 'SPECIAL' | 'REGULAR' | 'NONE';

export interface RatingTerm {
  disciplineId: Uuid;
  kind: OutcomeKind;
  grade: number | null;
  scale: GradeScale | null;
  /** What counted on the five-point scale; `null` when left out. */
  fivePoint: Fraction | null;
  coefficient: Fraction;
  weighted: Fraction | null;
  note: TermNote;
}

export interface RatingScore {
  studentId: Uuid;
  funding: StudentFunding;
  weightedSum: Fraction;
  coefficientSum: Fraction;
  /** `null` when nothing counted. */
  average: Fraction | null;
  academic: Fraction;
  extraRaw: Fraction;
  extraApplied: Fraction;
  total: Fraction;
  terms: RatingTerm[];
  /** Why the student is not admitted (empty: admitted), in the order of `EXCLUSION_ORDER`. */
  exclusions: Exclusion[];
}

export interface RatingRow {
  score: RatingScore;
  /** 1-based place among the admitted (equal scores share it); `null` when not admitted. */
  place: number | null;
  tied: boolean;
  allotment: Allotment;
}

export interface RatingPlaces {
  base: number;
  scholarship: number;
  special: number;
  tieAtScholarshipLine: boolean;
  tieAtSpecialLine: boolean;
}

export interface RatingRanking {
  limits: RatingPlaces;
  /** Admitted rows by place, then the others by total and id. */
  rows: RatingRow[];
}

/** The server keeps exclusions in an EnumSet, so they come in declaration order. */
export const EXCLUSION_ORDER: readonly Exclusion[] = ['FUNDING', 'NOT_CERTIFIED', 'UNSATISFACTORY', 'MISSING', 'NO_GRADES'];

// ───────────────────────── Scales ─────────────────────────

const SCALE_RANGE: Record<GradeScale, readonly [number, number]> = { FIVE: [1, 5], TWELVE: [1, 12], HUNDRED: [0, 100] };
/** A five-point grade of 2 or less is unsatisfactory. */
const UNSATISFACTORY_MAX = 2;
const FIVE = fraction(5n);
const HUNDRED = fraction(100n);

export function scaleContains(scale: GradeScale, grade: number): boolean {
  const [low, high] = SCALE_RANGE[scale];
  return Number.isInteger(grade) && grade >= low && grade <= high;
}

/** A whole grade of `scale` on the five-point scale by the journal's table. */
export function toFivePoint(conversion: RatingConversion, scale: GradeScale, grade: number): number {
  if (!scaleContains(scale, grade)) throw new RangeError(`Оцінка ${grade} поза шкалою ${scale}`);
  if (scale === 'FIVE') return grade;
  const bands = scale === 'TWELVE' ? conversion.twelve : conversion.hundred;
  const band = bands.find((entry) => grade >= entry.from && grade <= entry.to);
  if (!band) throw new RangeError(`Таблиця переведення не покриває оцінку ${grade}`);
  return band.value;
}

// ───────────────────────── Scheme problems ─────────────────────────

export interface SchemeProblem {
  /** Relative to the scheme: `academicMax`, `limits.specialPercent` (the server adds `scheme.`). */
  field: string;
  message: string;
}

const MIN_ACADEMIC_SHARE = fraction(9n, 10n);
const AMOUNT_MAX = fraction(1000n);
const MAX_DECIMALS = 4;

/** A finite number with at most `scale` decimals, as an exact fraction; otherwise `null`. */
function exact(value: unknown, scale: number): Fraction | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const parsed = parseDecimal(value);
  return parsed.d <= 10n ** BigInt(scale) && (10n ** BigInt(scale)) % parsed.d === 0n ? parsed : null;
}

function amount(value: unknown, field: string, zeroAllowed: boolean, problems: SchemeProblem[]): Fraction | null {
  const parsed = exact(value, 2);
  if (!parsed || parsed.n < 0n || (!zeroAllowed && isZero(parsed)) || cmp(parsed, AMOUNT_MAX) > 0) {
    problems.push({ field, message: `Бали — число від ${zeroAllowed ? '0' : '0,01'} до 1000, не більше двох знаків після коми.` });
    return null;
  }
  return parsed;
}

function percent(value: unknown, field: string, problems: SchemeProblem[]): Fraction | null {
  const parsed = exact(value, 2);
  if (!parsed || parsed.n < 0n || cmp(parsed, HUNDRED) > 0) {
    problems.push({ field, message: 'Відсоток — число від 0 до 100.' });
    return null;
  }
  return parsed;
}

/** The highest total a student can reach: `min(totalCap, academicMax + extraCap)`. */
export function reachableTotal(academicMax: Fraction, extraCap: Fraction, totalCap: Fraction): Fraction {
  return min(totalCap, add(academicMax, extraCap));
}

/**
 * Why the formula cannot be used, field by field, with the server's own messages (core `RatingScheme.problems()`).
 * Empty: valid. The page shows them as the admin types; the server checks the same rules on save.
 */
export function schemeProblems(scheme: RatingScheme): SchemeProblem[] {
  const problems: SchemeProblem[] = [];
  const academicMax = amount(scheme.academicMax, 'academicMax', false, problems);
  const extraCap = amount(scheme.extraCap, 'extraCap', true, problems);
  const totalCap = amount(scheme.totalCap, 'totalCap', false, problems);
  if (academicMax && extraCap && totalCap) {
    const reachable = reachableTotal(academicMax, extraCap, totalCap);
    if (cmp(totalCap, academicMax) < 0) {
      problems.push({ field: 'totalCap', message: 'Найвищий рейтинговий бал не може бути меншим за бал успішності.' });
    } else if (cmp(academicMax, mul(reachable, MIN_ACADEMIC_SHARE)) < 0) {
      const share = formatDecimal(div(mul(academicMax, HUNDRED), reachable), 1);
      problems.push({
        field: 'academicMax',
        message: `Успішність має становити щонайменше 90% рейтингового бала, а зараз — ${share}%. Збільште бал успішності або зменште додаткові бали.`,
      });
    }
  }
  if (!scheme.notCertified) problems.push({ field: 'notCertified', message: 'Оберіть, як рахувати «на».' });
  if (!scheme.credit) problems.push({ field: 'credit', message: 'Оберіть, як рахувати заліки («зар»).' });

  const { admission, limits, tieBreak, decimals } = scheme;
  if (!admission) {
    problems.push({ field: 'admission', message: 'Задайте правила допуску до рейтингу.' });
  } else if (!admission.fundings || admission.fundings.length === 0) {
    problems.push({ field: 'admission.fundings', message: 'Оберіть хоча б одне джерело фінансування.' });
  } else if (new Set(admission.fundings).size !== admission.fundings.length) {
    problems.push({ field: 'admission.fundings', message: 'Джерело фінансування вказано двічі.' });
  }

  if (!limits) {
    problems.push({ field: 'limits', message: 'Задайте ліміти стипендії.' });
  } else {
    const scholarship = percent(limits.scholarshipPercent, 'limits.scholarshipPercent', problems);
    const special = percent(limits.specialPercent, 'limits.specialPercent', problems);
    if (scholarship && special && limits.specialInsideScholarship && cmp(special, scholarship) > 0) {
      problems.push({
        field: 'limits.specialPercent',
        message: 'Ліміт за особливі успіхи входить у загальний і не може бути більшим за нього.',
      });
    }
    if (!limits.rounding) problems.push({ field: 'limits.rounding', message: 'Оберіть, як округлювати кількість місць.' });
    if (!limits.base) problems.push({ field: 'limits.base', message: 'Оберіть, від кого рахувати ліміти.' });
  }
  if (!tieBreak || new Set(tieBreak).size !== tieBreak.length) {
    problems.push({ field: 'tieBreak', message: 'Правила рівних балів не мають повторюватися.' });
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > MAX_DECIMALS) {
    problems.push({ field: 'decimals', message: `Знаків після коми — від 0 до ${MAX_DECIMALS}.` });
  }
  return problems;
}

// ───────────────────────── Score ─────────────────────────

function requireValid(scheme: RatingScheme): void {
  const problems = schemeProblems(scheme);
  if (problems.length > 0) throw new RangeError(`Формула з помилкою: ${problems.map((p) => p.message).join(' ')}`);
}

function term(scheme: RatingScheme, conversion: RatingConversion, outcome: RatingOutcome): RatingTerm {
  const coefficient = parseDecimal(outcome.coefficient);
  const base = { disciplineId: outcome.disciplineId, kind: outcome.kind, coefficient, grade: null, scale: null };
  const counted = (fivePoint: Fraction, note: TermNote): RatingTerm => ({ ...base, fivePoint, weighted: mul(fivePoint, coefficient), note });
  const skipped = (note: TermNote): RatingTerm => ({ ...base, fivePoint: null, weighted: null, note });
  switch (outcome.kind) {
    case 'GRADE': {
      const scale = outcome.scale ?? 'FIVE';
      const grade = outcome.grade ?? 0;
      const five = toFivePoint(conversion, scale, grade);
      return { ...counted(fraction(BigInt(five)), scale === 'FIVE' ? 'GRADE' : 'CONVERTED'), grade, scale };
    }
    case 'NOT_CERTIFIED':
      return scheme.notCertified === 'ZERO' ? counted(ZERO, 'NOT_CERTIFIED_ZERO') : skipped('NOT_CERTIFIED_EXCLUDED');
    case 'CREDITED':
      return scheme.credit === 'AS_MAX' ? counted(FIVE, 'CREDITED_MAX') : skipped('CREDIT_EXCLUDED');
    case 'NOT_CREDITED':
      return scheme.credit === 'AS_MAX' ? counted(ZERO, 'NOT_CREDITED_ZERO') : skipped('CREDIT_EXCLUDED');
    case 'MISSING':
      return skipped('MISSING');
  }
}

function scoreValid(scheme: RatingScheme, conversion: RatingConversion, candidate: RatingCandidate): RatingScore {
  const exclusions = new Set<Exclusion>();
  if (!scheme.admission.fundings.includes(candidate.funding)) exclusions.add('FUNDING');
  const { admission } = scheme;
  const seen = new Set<Uuid>();
  let weightedSum = ZERO;
  let coefficientSum = ZERO;
  const terms: RatingTerm[] = [];
  for (const outcome of candidate.outcomes) {
    if (seen.has(outcome.disciplineId)) throw new RangeError(`Дисципліну вказано двічі: ${outcome.disciplineId}`);
    seen.add(outcome.disciplineId);
    const entry = term(scheme, conversion, outcome);
    terms.push(entry);
    if (entry.weighted) {
      weightedSum = add(weightedSum, entry.weighted);
      coefficientSum = add(coefficientSum, entry.coefficient);
    }
    switch (outcome.kind) {
      case 'GRADE':
        if (admission.excludeUnsatisfactory && toFivePoint(conversion, entry.scale!, entry.grade!) <= UNSATISFACTORY_MAX) {
          exclusions.add('UNSATISFACTORY');
        }
        break;
      case 'NOT_CERTIFIED':
        if (admission.excludeNotCertified) exclusions.add('NOT_CERTIFIED');
        break;
      case 'NOT_CREDITED':
        if (admission.excludeUnsatisfactory) exclusions.add('UNSATISFACTORY');
        break;
      case 'MISSING':
        if (admission.excludeMissing) exclusions.add('MISSING');
        break;
      case 'CREDITED':
        break;
    }
  }
  let average: Fraction | null = null;
  let academic = ZERO;
  if (isZero(coefficientSum)) {
    exclusions.add('NO_GRADES');
  } else {
    average = div(weightedSum, coefficientSum);
    academic = div(mul(weightedSum, parseDecimal(scheme.academicMax)), mul(coefficientSum, FIVE));
  }
  const extraRaw = parseDecimal(candidate.extraPoints);
  if (extraRaw.n < 0n) throw new RangeError('Додаткових балів не може бути менше за нуль');
  const extraApplied = min(extraRaw, parseDecimal(scheme.extraCap));
  const total = min(add(academic, extraApplied), parseDecimal(scheme.totalCap));
  return {
    studentId: candidate.studentId,
    funding: candidate.funding,
    weightedSum,
    coefficientSum,
    average,
    academic,
    extraRaw,
    extraApplied,
    total,
    terms,
    exclusions: EXCLUSION_ORDER.filter((reason) => exclusions.has(reason)),
  };
}

/** The score of one student with its explanation. @throws RangeError for an invalid formula */
export function scoreCandidate(scheme: RatingScheme, conversion: RatingConversion, candidate: RatingCandidate): RatingScore {
  requireValid(scheme);
  return scoreValid(scheme, conversion, candidate);
}

// ───────────────────────── Ranking ─────────────────────────

/** Places for a share of the base: `base × percent / 100`, rounded by the formula (44 × 40 % FLOOR → 17). */
export function places(base: number, percentValue: number | string, rounding: LimitRounding): number {
  const share = div(mul(fraction(BigInt(base)), parseDecimal(percentValue)), HUNDRED);
  switch (rounding) {
    case 'FLOOR':
      return Number(floor(share));
    case 'CEIL':
      return Number(ceil(share));
    case 'HALF_UP':
      return Number(floor(add(share, fraction(1n, 2n))));
  }
}

/** `java.util.UUID.compareTo`: the two halves as signed 64-bit numbers. */
export function compareUuid(a: string, b: string): number {
  const halves = (id: string) => {
    const hex = id.replace(/-/g, '');
    return [BigInt.asIntN(64, BigInt(`0x${hex.slice(0, 16)}`)), BigInt.asIntN(64, BigInt(`0x${hex.slice(16)}`))] as const;
  };
  const [am, al] = halves(a);
  const [bm, bl] = halves(b);
  if (am !== bm) return am < bm ? -1 : 1;
  if (al !== bl) return al < bl ? -1 : 1;
  return 0;
}

function criterion(rule: TieBreak, score: RatingScore): Fraction {
  return rule === 'ACADEMIC' ? score.academic : score.extraRaw;
}

function equalScores(scheme: RatingScheme, a: RatingScore, b: RatingScore): boolean {
  return cmp(a.total, b.total) === 0 && scheme.tieBreak.every((rule) => cmp(criterion(rule, a), criterion(rule, b)) === 0);
}

/** Scores every candidate, ranks the admitted ones and counts the scholarship places. @throws RangeError for an invalid formula */
export function rankCandidates(scheme: RatingScheme, conversion: RatingConversion, candidates: readonly RatingCandidate[]): RatingRanking {
  requireValid(scheme);
  const seen = new Set<Uuid>();
  const admitted: RatingScore[] = [];
  const others: RatingScore[] = [];
  let eligible = 0;
  for (const candidate of candidates) {
    if (seen.has(candidate.studentId)) throw new RangeError(`Студента вказано двічі: ${candidate.studentId}`);
    seen.add(candidate.studentId);
    if (scheme.admission.fundings.includes(candidate.funding)) eligible += 1;
    const score = scoreValid(scheme, conversion, candidate);
    (score.exclusions.length === 0 ? admitted : others).push(score);
  }
  admitted.sort((a, b) => {
    const byTotal = cmp(b.total, a.total);
    if (byTotal !== 0) return byTotal;
    for (const rule of scheme.tieBreak) {
      const byRule = cmp(criterion(rule, b), criterion(rule, a));
      if (byRule !== 0) return byRule;
    }
    return compareUuid(a.studentId, b.studentId);
  });
  others.sort((a, b) => cmp(b.total, a.total) || compareUuid(a.studentId, b.studentId));

  const { limits } = scheme;
  const base = limits.base === 'ELIGIBLE' ? eligible : admitted.length;
  const scholarship = places(base, limits.scholarshipPercent, limits.rounding);
  const special = places(base, limits.specialPercent, limits.rounding);
  const specialLine = limits.specialInsideScholarship ? Math.min(special, scholarship) : special;
  const scholarshipLine = limits.specialInsideScholarship ? scholarship : special + scholarship;
  const tieAt = (line: number) => line > 0 && line < admitted.length && equalScores(scheme, admitted[line - 1]!, admitted[line]!);

  const rows: RatingRow[] = [];
  let place = 0;
  admitted.forEach((score, i) => {
    const sameAsPrevious = i > 0 && equalScores(scheme, admitted[i - 1]!, score);
    const sameAsNext = i + 1 < admitted.length && equalScores(scheme, score, admitted[i + 1]!);
    if (!sameAsPrevious) place = i + 1;
    const allotment: Allotment = i < specialLine ? 'SPECIAL' : i < scholarshipLine ? 'REGULAR' : 'NONE';
    rows.push({ score, place, tied: sameAsPrevious || sameAsNext, allotment });
  });
  others.forEach((score) => rows.push({ score, place: null, tied: false, allotment: 'NONE' }));
  return {
    limits: { base, scholarship, special, tieAtScholarshipLine: tieAt(scholarshipLine), tieAtSpecialLine: tieAt(specialLine) },
    rows,
  };
}
