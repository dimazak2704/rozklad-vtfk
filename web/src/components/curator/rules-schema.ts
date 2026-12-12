import { z } from 'zod';
import type { CuratorRuleSetDto, CuratorRuleSetRequest } from '@/api/curator';

/** Межі як у core (`CuratorDtos.RulesUpdate`): години 1–999, середній бал 1–5 (після перерахунку), двійок 1–100. */
export const RULE_LIMITS = { hours: { min: 1, max: 999 }, average: { min: 1, max: 5 }, failing: { min: 1, max: 100 } } as const;

const hours = (what: string) =>
  z
    .number({ error: `Вкажіть ${what}` })
    .int({ error: 'Лише ціле число годин' })
    .min(RULE_LIMITS.hours.min, { error: `Не менше ${RULE_LIMITS.hours.min} год` })
    .max(RULE_LIMITS.hours.max, { error: `Не більше ${RULE_LIMITS.hours.max} год` });

export const rulesSchema = z
  .object({
    warnHours: hours('перший поріг'),
    criticalHours: hours('другий поріг'),
    scope: z.enum(['SEMESTER', 'MONTH'], { error: 'Оберіть проміжок' }),
    averageBelow: z
      .number({ error: 'Вкажіть середній бал' })
      .min(RULE_LIMITS.average.min, { error: `Не менше ${RULE_LIMITS.average.min}` })
      .max(RULE_LIMITS.average.max, { error: `Не більше ${RULE_LIMITS.average.max}: шкала 5-бальна` }),
    twosMin: z
      .number({ error: 'Вкажіть кількість' })
      .int({ error: 'Лише ціле число' })
      .min(RULE_LIMITS.failing.min, { error: `Не менше ${RULE_LIMITS.failing.min}` })
      .max(RULE_LIMITS.failing.max, { error: `Не більше ${RULE_LIMITS.failing.max}` }),
    notCertifiedMin: z
      .number({ error: 'Вкажіть кількість' })
      .int({ error: 'Лише ціле число' })
      .min(RULE_LIMITS.failing.min, { error: `Не менше ${RULE_LIMITS.failing.min}` })
      .max(RULE_LIMITS.failing.max, { error: `Не більше ${RULE_LIMITS.failing.max}` }),
    absenceLevel: z.enum(['WARN', 'CRITICAL'], { error: 'Оберіть поріг' }),
  })
  .refine((v) => v.criticalHours > v.warnHours, { path: ['criticalHours'], message: 'Має бути більшим за перший поріг' });

export type RulesFormValues = z.infer<typeof rulesSchema>;

export function rulesDefaults(rules: CuratorRuleSetDto): RulesFormValues {
  return {
    warnHours: rules.warnHours,
    criticalHours: rules.criticalHours,
    scope: rules.scope,
    averageBelow: rules.risk.averageBelow,
    twosMin: rules.risk.twosMin,
    notCertifiedMin: rules.risk.notCertifiedMin,
    absenceLevel: rules.risk.absenceLevel,
  };
}

/** Борги (`debtsMin`) ще не рахуються (4-2a): їх беремо з прочитаних правил без змін. */
export function rulesRequest(values: RulesFormValues, rules: Pick<CuratorRuleSetDto, 'version' | 'risk'>): CuratorRuleSetRequest {
  return {
    version: rules.version,
    warnHours: values.warnHours,
    criticalHours: values.criticalHours,
    scope: values.scope,
    risk: { ...rules.risk, averageBelow: values.averageBelow, twosMin: values.twosMin, notCertifiedMin: values.notCertifiedMin, absenceLevel: values.absenceLevel },
  };
}
