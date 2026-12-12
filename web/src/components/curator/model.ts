/**
 * Чисті функції «Моєї групи»: факти огляду, крок насиченості матриці, групування пропусків за днями.
 */
import type { CuratorOverviewDto, StudentAbsenceItemDto } from '@/api/curator';
import type { IsoDate } from '@/api/types';
import { STUDENT_FORMS } from '@/components/contingent/labels';
import { countLabel, plural } from '@/lib/labels';
import { EXCUSE_FORMS, HOUR_FORMS, scopeWords } from './labels';

/** Насиченість клітинки за годинами без причини: 0 — порожньо, далі три кроки (одна пара, кілька днів, тиждень і більше). */
export function heatStep(unexcused: number): 0 | 1 | 2 | 3 {
  if (unexcused <= 0) return 0;
  if (unexcused <= 2) return 1;
  if (unexcused <= 6) return 2;
  return 3;
}

/** Пропуски по днях, найновіші першими. */
export function groupByDay(items: readonly StudentAbsenceItemDto[]): Array<{ date: IsoDate; items: StudentAbsenceItemDto[] }> {
  const days = new Map<IsoDate, StudentAbsenceItemDto[]>();
  for (const item of items) days.set(item.date, [...(days.get(item.date) ?? []), item]);
  return [...days].map(([date, list]) => ({ date, items: list }));
}

export interface Fact {
  id: string;
  /** Головне число з іменником; без числа — речення (нулі не показуємо, DESIGN §7). */
  figure: string | null;
  noun: string;
  caption: string;
  tone?: 'danger';
}

/**
 * Чотири факти про групу (2×2 на телефоні, у рядок на широкому екрані): кожен — число з іменником і одне речення,
 * а нуль сказано словами. Червоним лише факт про другий поріг, і то тільки коли хтось його перейшов.
 */
export function factsOf(data: CuratorOverviewDto): Fact[] {
  const { thresholds } = data;
  const critical = data.overCritical;
  const warned = data.overWarn;
  const scope = scopeWords(thresholds);
  return [
    data.hours.unexcused > 0
      ? {
          id: 'unexcused',
          figure: String(data.hours.unexcused),
          noun: `${plural(data.hours.unexcused, HOUR_FORMS)} без причини`,
          caption: `За семестр; усього пропущено ${countLabel(data.hours.total, HOUR_FORMS)}.`,
        }
      : {
          id: 'unexcused',
          figure: null,
          noun: data.hours.total > 0 ? 'Усі пропуски поважні' : 'Пропусків ще немає',
          caption: 'За семестр.',
        },
    warned > 0
      ? {
          id: 'warn',
          figure: String(warned),
          noun: `${plural(warned, STUDENT_FORMS)} від ${thresholds.warnHours} год`,
          caption: critical > 0 ? `З них ${critical} — від ${thresholds.criticalHours} год ${scope}.` : `Без поважної причини ${scope}.`,
          tone: critical > 0 ? 'danger' : undefined,
        }
      : { id: 'warn', figure: null, noun: 'Ніхто не дійшов до порогу', caption: `Перший поріг — ${thresholds.warnHours} год ${scope}.` },
    data.absentToday > 0
      ? {
          id: 'today',
          figure: String(data.absentToday),
          noun: `${plural(data.absentToday, STUDENT_FORMS)} відсутні`,
          caption: `Сьогодні; у групі ${countLabel(data.studentCount, STUDENT_FORMS)}.`,
        }
      : { id: 'today', figure: null, noun: 'Сьогодні всі на парах', caption: `У групі ${countLabel(data.studentCount, STUDENT_FORMS)}.` },
    data.activeExcuses > 0
      ? {
          id: 'excuses',
          figure: String(data.activeExcuses),
          noun: plural(data.activeExcuses, EXCUSE_FORMS),
          caption: 'Діють сьогодні.',
        }
      : { id: 'excuses', figure: null, noun: 'Сьогодні жодна довідка не діє', caption: 'Додайте, коли студент принесе.' },
  ];
}

