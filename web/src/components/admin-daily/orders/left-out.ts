import type { DashboardDto } from '@/api/types';
import { countLabel, PAIR_FORMS, plural } from '@/lib/labels';

const CHANGES = ['заміна', 'заміни', 'замін'] as const;

/** Що на дату ще не вирішено, коли публікують розпорядження: три лічильники, що не перетинаються (панель core на дату). */
export interface LeftOut {
  /** Пари відсутніх, яких нікому провести: рішення немає або готове рішення лишає на парі самого відсутнього. */
  undecided: number;
  /** Зміни, що чекають відповіді викладача. */
  pending: number;
  /** Відмови, на які ще не обрано іншого кандидата. */
  declined: number;
}

export const NOTHING_LEFT_OUT: LeftOut = { undecided: 0, pending: 0, declined: 0 };

export function leftOutOf(dashboard: Pick<DashboardDto, 'undecidedLessons' | 'pending' | 'declined'> | undefined): LeftOut {
  if (!dashboard) return NOTHING_LEFT_OUT;
  return { undecided: dashboard.undecidedLessons ?? 0, pending: dashboard.pending, declined: dashboard.declined };
}

/** Пари без рішення чи відмови: групи можуть лишитися без викладача, це вже не просто «чекаємо». */
export function leftOutIsGap(left: LeftOut): boolean {
  return left.undecided > 0 || left.declined > 0;
}

/**
 * «3 пари без викладача, 1 пара після відмови, 2 заміни чекають підтвердження» — тими самими словами, що й смужка «Ще не
 * вирішено» над документом; null — усе вирішено. Без викладача лишаються і пари, про які нічого не вирішено, і ті, де
 * змінено лише аудиторію: їхній рядок у документі є, тож «у документ не потраплять» про них було б неправдою.
 */
export function leftOutText({ undecided, pending, declined }: LeftOut): string | null {
  const parts: string[] = [];
  if (undecided > 0) parts.push(`${countLabel(undecided, PAIR_FORMS)} без викладача`);
  if (declined > 0) parts.push(`${countLabel(declined, PAIR_FORMS)} після відмови`);
  if (pending > 0) parts.push(`${countLabel(pending, CHANGES)} ${plural(pending, ['чекає', 'чекають', 'чекають'])} підтвердження`);
  return parts.length > 0 ? parts.join(', ') : null;
}
