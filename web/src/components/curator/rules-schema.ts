import { z } from 'zod';
import type { CuratorRuleSetDto, CuratorRuleSetRequest } from '@/api/curator';

/** Межі як у core (`CuratorRuleSet`): години 1–500, другий поріг більший за перший. */
export const RULE_LIMITS = { hours: { min: 1, max: 500 }, average: { min: 1, max: 12 }, failing: { min: 1, max: 20 } } as const;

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
      .max(RULE_LIMITS.average.max, { error: `Не більше ${RULE_LIMITS.average.max}` }),
    failingGradesAtLeast: z
      .number({ error: 'Вкажіть кількість' })
      .int({ error: 'Лише ціле число' })
      .min(RULE_LIMITS.failing.min, { error: `Не менше ${RULE_LIMITS.failing.min}` })
      .max(RULE_LIMITS.failing.max, { error: `Не більше ${RULE_LIMITS.failing.max}` }),
  })
  .refine((v) => v.criticalHours > v.warnHours, { path: ['criticalHours'], message: 'Має бути більшим за перший поріг' });

export type RulesFormValues = z.infer<typeof rulesSchema>;

export function rulesDefaults(rules: CuratorRuleSetDto): RulesFormValues {
  return {
    warnHours: rules.warnHours,
    criticalHours: rules.criticalHours,
    scope: rules.scope,
    averageBelow: rules.risk.averageBelow,
    failingGradesAtLeast: rules.risk.failingGradesAtLeast,
  };
}

export function rulesRequest(values: RulesFormValues, version: number): CuratorRuleSetRequest {
  return {
    version,
    warnHours: values.warnHours,
    criticalHours: values.criticalHours,
    scope: values.scope,
    risk: { averageBelow: values.averageBelow, failingGradesAtLeast: values.failingGradesAtLeast },
  };
}
