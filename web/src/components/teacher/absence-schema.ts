import { z } from 'zod';
import type { AbsenceReasonCategory, IsoDate, MyAbsenceRequest } from '@/api/types';
import { addDays, compareIsoDates, isIsoDate } from '@/lib/date';
import { studyDaysBetween } from './absence-days';

export const REASONS = ['SICK_LEAVE', 'VACATION', 'BUSINESS_TRIP', 'PERSONAL', 'OTHER'] as const satisfies readonly AbsenceReasonCategory[];
/** Межа core (`@Size(max = 1000)`). */
export const COMMENT_MAX = 1000;
export const ALL_PAIRS = [1, 2, 3, 4, 5, 6, 7, 8] as const;

/** Межа core (`AbsenceService.MAX_DAYS_AHEAD`): на скільки днів наперед викладач сам повідомляє про початок відсутності. */
const MAX_DAYS_AHEAD = 90;

/** Чому з пізніших днів у календарі почати не можна. */
export const TOO_FAR = `Почати відсутність можна щонайпізніше через ${MAX_DAYS_AHEAD} днів від сьогодні. Про пізнішу повідомте диспетчера.`;

/** Останній день, з якого може початися відсутність. Закінчитися вона може й пізніше. */
export function latestStart(today: IsoDate): IsoDate {
  return addDays(today, MAX_DAYS_AHEAD);
}

/**
 * Форма відсутності. `today` — сьогодні за Києвом. Викладач повідомляє лише від сьогодні: початок у минулому core
 * відхиляє (422 `ABSENCE_IN_PAST`), навіть коли відсутність ще триває, а початок далі ніж за 90 днів — 422
 * `ABSENCE_TOO_FAR`. Такі дні вносить диспетчер. Самі вихідні чи вільні дні коледжу (`daysOff`, коли календар
 * відомий) — помилковий вибір: диспетчер отримав би порожню відсутність, а про справжній день не дізнався б.
 */
export function absenceSchema(today: IsoDate, daysOff?: ReadonlySet<IsoDate>) {
  return z
    .object({
      dateFrom: z.string().refine(isIsoDate, 'Оберіть дату початку'),
      dateTo: z.string().refine(isIsoDate, 'Оберіть дату завершення'),
      wholeDay: z.boolean(),
      pairs: z.array(z.number().int().min(1).max(8)),
      reasonCategory: z.enum(REASONS, { error: 'Оберіть причину' }),
      comment: z.string().max(COMMENT_MAX, `Не більше ${COMMENT_MAX} символів`),
    })
    .superRefine((values, ctx) => {
      if (isIsoDate(values.dateTo) && compareIsoDates(values.dateTo, today) < 0) {
        ctx.addIssue({ code: 'custom', path: ['dateTo'], message: 'Ця відсутність уже минула — вкажіть поточну чи майбутню' });
      } else if (isIsoDate(values.dateFrom) && compareIsoDates(values.dateFrom, today) < 0) {
        ctx.addIssue({ code: 'custom', path: ['dateFrom'], message: 'Оберіть дні від сьогодні. Про минулі дні повідомте диспетчера.' });
      } else if (isIsoDate(values.dateFrom) && compareIsoDates(values.dateFrom, latestStart(today)) > 0) {
        ctx.addIssue({ code: 'custom', path: ['dateFrom'], message: TOO_FAR });
      } else if (
        isIsoDate(values.dateFrom) &&
        isIsoDate(values.dateTo) &&
        compareIsoDates(values.dateFrom, values.dateTo) <= 0 &&
        studyDaysBetween(values.dateFrom, values.dateTo, daysOff) === 0
      ) {
        ctx.addIssue({ code: 'custom', path: ['dateFrom'], message: 'Оберіть хоча б один навчальний день' });
      }
      if (isIsoDate(values.dateFrom) && isIsoDate(values.dateTo) && compareIsoDates(values.dateTo, values.dateFrom) < 0) {
        ctx.addIssue({ code: 'custom', path: ['dateTo'], message: 'Не раніше за дату початку' });
      }
      if (!values.wholeDay && values.pairs.length === 0) {
        ctx.addIssue({ code: 'custom', path: ['pairs'], message: 'Оберіть хоча б одну пару або «увесь день»' });
      }
    });
}

export type AbsenceFormValues = z.infer<ReturnType<typeof absenceSchema>>;

/** Значення форми → тіло POST /api/me/absences (null у pairs — увесь день). */
export function toAbsenceRequest(values: AbsenceFormValues): MyAbsenceRequest {
  return {
    dateFrom: values.dateFrom,
    dateTo: values.dateTo,
    pairs: values.wholeDay ? null : [...values.pairs].sort((a, b) => a - b),
    reasonCategory: values.reasonCategory,
    comment: values.comment.trim() ? values.comment.trim() : null,
  };
}
