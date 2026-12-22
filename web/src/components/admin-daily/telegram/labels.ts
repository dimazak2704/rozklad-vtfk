/** Підписи Telegram-розділу: типи привʼязок і стани доставок. */
import type { BindingType, DeliveryDto, DeliveryPurpose, DeliveryStatus } from '@/api/types';
import type { BadgeTone } from '@/components/ui';
import { formatShortWeekdayDate } from '@/lib/date';

export const BINDING_TYPE_LABEL: Record<BindingType, string> = {
  GROUP_CHAT: 'Чат групи',
  TEACHER: 'Викладач',
  ADMIN_CHAT: 'Диспетчерська',
  SUBSCRIBER: 'Підписник',
};

export const DELIVERY_STATUS: Record<DeliveryStatus, { label: string; tone: BadgeTone }> = {
  SENT: { label: 'Надіслано', tone: 'success' },
  QUEUED: { label: 'У черзі', tone: 'neutral' },
  RETRYING: { label: 'Повтор', tone: 'warning' },
  FAILED: { label: 'Не доставлено', tone: 'danger' },
};

/** Що саме надсилали — за полем `purpose` журналу доставки. */
export const DELIVERY_PURPOSE_LABEL: Record<DeliveryPurpose, string> = {
  ORDER_GROUP: 'Розпорядження — у чат групи',
  ORDER_TEACHER: 'Розпорядження — викладачу',
  ORDER_ADMIN: 'Розпорядження — диспетчерам',
  SUBSTITUTION_REQUEST: 'Запит на підтвердження заміни',
  SUBSTITUTION_NOTICE: 'Повідомлення про заміну',
  SUBSTITUTION_REMINDER: 'Нагадування про заміну',
  SUBSTITUTION_STATUS: 'Оновлення про заміну',
  SUBSTITUTION_WITHDRAWN: 'Заміну скасовано або передано',
  SUBSTITUTION_ADMIN: 'Заміна — диспетчерам',
  // і нова відсутність, і та, яку викладач скасував сам
  ABSENCE_ADMIN: 'Відсутність викладача',
  GENERATION_ADMIN: 'Генерація розкладу',
  DIGEST: 'Ранковий розклад',
  TEST: 'Тестове повідомлення',
};

/** Підпис рядка журналу: «Розпорядження №61 — викладачу»; номер — лише коли він відомий. */
export function deliveryKind(delivery: Pick<DeliveryDto, 'purpose' | 'orderId'>, orderNumber: number | null): string {
  // новіший сервер може надіслати вид, якого ця версія сайту ще не знає
  const label = (DELIVERY_PURPOSE_LABEL as Partial<Record<string, string>>)[delivery.purpose] ?? 'Повідомлення';
  return delivery.orderId && orderNumber !== null ? label.replace('Розпорядження', `Розпорядження №${orderNumber}`) : label;
}

/** Про яку пару повідомлення: «пт, 20.11 · 2 пара · 4КІ2», «2–3 пари». null — не про пару або старий сервер. */
export function deliveryLesson({ lesson }: Partial<Pick<DeliveryDto, 'lesson'>>): string | null {
  if (!lesson) return null;
  const pairs = lesson.pairTo && lesson.pairTo > lesson.pair ? `${lesson.pair}–${lesson.pairTo} пари` : `${lesson.pair} пара`;
  return [formatShortWeekdayDate(lesson.date).toLocaleLowerCase('uk'), pairs, lesson.groupCode].filter(Boolean).join(' · ');
}

/** Назва чату в журналі; без назви — маскований id (тестове повідомлення власнику не має привʼязки). */
export function deliveryChat(delivery: Pick<DeliveryDto, 'chatTitle' | 'chatId'>): string {
  return delivery.chatTitle ?? `Чат ${delivery.chatId}`;
}
