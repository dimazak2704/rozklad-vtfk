/** Підписи налаштувань — спільні для форми адміністратора й перегляду диспетчера. */
import type { ApprovalMode, BellProfileDto } from '@/api/types';
import { countLabel, PAIR_FORMS } from '@/lib/labels';

export const APPROVAL_OPTIONS: ReadonlyArray<{ value: ApprovalMode; label: string; description: string }> = [
  {
    value: 'NOTIFY',
    label: 'Призначити й повідомити',
    description: 'Заміна діє одразу. Викладач може підтвердити її або відповісти «Не можу».',
  },
  {
    value: 'CONFIRM',
    label: 'Чекати згоди викладача',
    description: 'Заміна потрапить у розпорядження після підтвердження викладача.',
  },
  {
    value: 'AUTO',
    label: 'Призначити без повідомлення',
    description: 'Заміна діє одразу. Викладач дізнається про неї з розпорядження.',
  },
];

/** «Пн–Чт: 8 пар з 08:30, пт: 6» — щоб профіль дзвінків було видно без розкриття. */
export function profileSummary(profile: BellProfileDto): string {
  const monday = profile.slots.filter((s) => s.weekday === 1);
  const friday = profile.slots.filter((s) => s.weekday === 5);
  const first = monday[0]?.startsAt ?? friday[0]?.startsAt;
  if (!first) return 'Без дзвінків';
  const pairs = countLabel(monday.length, PAIR_FORMS);
  return friday.length !== monday.length ? `Пн–Чт: ${pairs} з ${first}, пт: ${friday.length}` : `Пн–Пт: ${pairs} з ${first}`;
}
