/** Ukrainian words for the rating configuration and the explanation of a score. */
import type { CreditPolicy, LimitBase, LimitRounding, NotCertifiedPolicy, TieBreak } from '@/api/rating';
import type { StudentFunding } from '@/api/types';
import type { Allotment, Exclusion, RatingTerm } from './calculator';
import { formatDecimal, type Fraction } from './decimal';

export const NOT_CERTIFIED_LABEL: Record<NotCertifiedPolicy, string> = {
  ZERO: 'Як 0, коефіцієнт лишається в знаменнику',
  EXCLUDE: 'Не враховувати разом із коефіцієнтом',
};

export const CREDIT_LABEL: Record<CreditPolicy, string> = {
  EXCLUDE: 'Не враховувати «зар» і «нз»',
  AS_MAX: '«Зар» як 5, «нз» як 0',
};

export const ROUNDING_LABEL: Record<LimitRounding, string> = {
  FLOOR: 'Униз: 17,6 → 17',
  HALF_UP: 'До найближчого: 17,6 → 18',
  CEIL: 'Угору: 17,2 → 18',
};

export const BASE_LABEL: Record<LimitBase, string> = {
  ELIGIBLE: 'Від усіх бюджетників',
  ADMITTED: 'Від допущених',
};

export const TIE_BREAK_LABEL: Record<TieBreak, string> = {
  ACADEMIC: 'Вищий бал успішності',
  EXTRA_RAW: 'Більше додаткових балів, зокрема понад межу',
};

export const ALL_TIE_BREAKS: readonly TieBreak[] = ['ACADEMIC', 'EXTRA_RAW'];

export const FUNDING_LABEL: Record<StudentFunding, string> = {
  REGIONAL_ORDER: 'Регіональне замовлення (бюджет)',
  CONTRACT: 'Контракт',
  OTHER: 'Інше',
};

export const ALL_FUNDINGS: readonly StudentFunding[] = ['REGIONAL_ORDER', 'CONTRACT', 'OTHER'];

/** Why a student is out of the ranking, as the end of «Не в рейтингу: …». */
export const EXCLUSION_LABEL: Record<Exclusion, string> = {
  FUNDING: 'навчається не за бюджетом',
  NOT_CERTIFIED: 'є «на»',
  UNSATISFACTORY: 'є двійка або «нз»',
  MISSING: 'не всі оцінки виставлені',
  NO_GRADES: 'немає оцінок, що рахуються',
};

/** The same reasons said to the student («Зараз ви не потрапляєте до рейтингу: …»). */
export const STUDENT_EXCLUSION_LABEL: Record<Exclusion, string> = {
  FUNDING: 'ви навчаєтеся не за бюджетом',
  NOT_CERTIFIED: 'у вас є «на»',
  UNSATISFACTORY: 'у вас є двійка або «нз»',
  MISSING: 'не всі ваші оцінки виставлені',
  NO_GRADES: 'у вас немає оцінок, що рахуються',
};

export const ALLOTMENT_LABEL: Record<Allotment, string | null> = {
  SPECIAL: 'Стипендія за особливі успіхи',
  REGULAR: 'Стипендія',
  NONE: null,
};

/** «0,6» for a coefficient (up to three digits). */
export function coefficientText(value: number | Fraction): string {
  if (typeof value === 'number') return String(Math.round(value * 1000) / 1000).replace('.', ',');
  return formatDecimal(value, 3);
}

/** How one discipline shows in the explanation: «5», «9 (12) → 4», «на → 0», «зар — не рахується». */
export function termGrade(term: RatingTerm): string {
  switch (term.note) {
    case 'GRADE':
      return String(term.grade);
    case 'CONVERTED':
      return `${term.grade} з ${term.scale === 'TWELVE' ? '12' : '100'} → ${formatDecimal(term.fivePoint!)}`;
    case 'NOT_CERTIFIED_ZERO':
      return 'на → 0';
    case 'NOT_CERTIFIED_EXCLUDED':
      return 'на — не рахується';
    case 'CREDITED_MAX':
      return 'зар → 5';
    case 'NOT_CREDITED_ZERO':
      return 'нз → 0';
    case 'CREDIT_EXCLUDED':
      return `${term.kind === 'CREDITED' ? 'зар' : 'нз'} — не рахується`;
    case 'MISSING':
      return 'немає оцінки';
  }
}
