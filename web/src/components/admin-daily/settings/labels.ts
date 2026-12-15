/** Підписи налаштувань — спільні для форми адміністратора й перегляду диспетчера. */
import type { ApprovalMode, BellProfileDto } from '@/api/types';

export const APPROVAL_OPTIONS: ReadonlyArray<{ value: ApprovalMode; label: string; description: string }> = [
  {
    value: 'NOTIFY',
    label: 'Призначити й повідомити',
    description: 'Заміна діє одразу. Викладач отримує повідомлення й може відповісти «Добре» або «Не можу».',
  },
  {
    value: 'CONFIRM',
    label: 'Чекати згоди викладача',
    description: 'Викладач отримує прохання з кнопками «Підтверджую» / «Не можу». У розпорядження йдуть лише підтверджені.',
  },
  {
    value: 'AUTO',
    label: 'Призначити без повідомлення',
    description: 'Заміна діє одразу, викладачу нічого не надсилаємо. Він дізнається з розпорядження.',
  },
];

/** «Пн–Чт: 8 пар з 08:30, пт: 6» — щоб профіль дзвінків було видно без розкриття. */
export function profileSummary(profile: BellProfileDto): string {
  const monday = profile.slots.filter((s) => s.weekday === 1);
  const friday = profile.slots.filter((s) => s.weekday === 5);
  const first = monday[0]?.startsAt ?? friday[0]?.startsAt;
  if (!first) return 'Без дзвінків';
  return friday.length !== monday.length
    ? `Пн–Чт: ${monday.length} пар з ${first}, пт: ${friday.length}`
    : `Пн–Пт: ${monday.length} пар з ${first}`;
}
