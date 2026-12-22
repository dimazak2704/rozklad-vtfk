import type { DashboardDto } from '@/api/types';
import { countLabel, PAIR_FORMS, plural } from '@/lib/labels';

const CHANGES = ['заміна', 'заміни', 'замін'] as const;

/** Скільки роботи чекає на наступний навчальний день: пари без заміни, відповіді викладачів і неопубліковане розпорядження. */
export function nextDayForward(
  summary: Pick<DashboardDto, 'uncoveredLessons' | 'undecidedLessons' | 'pending' | 'declined' | 'absences' | 'confirmed' | 'alerts'>,
  dayName: { isTomorrow: boolean; weekday: string },
): { text: string; needsAttention: boolean } {
  const onDay = dayName.isTomorrow ? 'На завтра' : `На ${dayName.weekday}`;
  const { pending } = summary;
  // «без викладача» в core — і пари, де заміну вже запропоновано: їх рахує pending, двічі не називаємо
  const open = pending > 0 ? Math.min(summary.uncoveredLessons, summary.undecidedLessons + summary.declined) : summary.uncoveredLessons;
  // не за чернеткою (orderDraft): сервер складає її, лише коли хтось відкриє «Розпорядження» на цю дату
  const waits = summary.confirmed > 0;
  const unpublished = waits ? ', розпорядження ще не опубліковане' : '';
  const answers = pending > 0 ? `${countLabel(pending, CHANGES)} ще ${plural(pending, ['чекає', 'чекають', 'чекають'])} відповіді викладача` : null;
  if (open > 0) {
    const head = dayName.isTomorrow ? 'Завтра' : onDay;
    return { text: `${head} ${open} ${plural(open, PAIR_FORMS)} без заміни${answers ? `, ${answers}` : ''}${unpublished}.`, needsAttention: true };
  }
  // пару з відсутнім замінником core у «без заміни» не рахує, про неї каже лише сповіщення; без числа, бо воно на кожну зміну
  if (summary.alerts.some((alert) => alert.kind === 'SUBSTITUTE_ABSENT')) {
    return { text: `${onDay} не всі пари вирішено: замінник відсутній.`, needsAttention: true };
  }
  // відмова від додаткової пари чи ручної заміни: відсутніх може й не бути, а пара без викладача є
  if (summary.alerts.some((alert) => alert.kind === 'DECLINED')) {
    return { text: `${onDay} не всі пари вирішено: є відмова викладача.`, needsAttention: true };
  }
  // без відповіді пара може лишитися без викладача, навіть коли відсутніх немає (додаткова пара)
  if (answers) return { text: `${onDay} ${answers}${unpublished}.`, needsAttention: true };
  if (summary.absences > 0) return { text: `${onDay} усі пари вже вирішено${unpublished}.`, needsAttention: waits };
  // без відсутностей розпорядження все одно буває: додаткова пара, інша аудиторія
  if (waits) return { text: `${onDay} розпорядження ще не опубліковане.`, needsAttention: true };
  return { text: `${onDay} відсутностей поки немає.`, needsAttention: false };
}
