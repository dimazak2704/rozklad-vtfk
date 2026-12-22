import type { EmailDeliveryDto } from '@/api/types';
import { sentLater } from './labels';

/** Час надсилання під станом листа — лише коли лист пішов пізніше, ніж його створили. */
export function SentAt({ letter }: { letter: Pick<EmailDeliveryDto, 'createdAt' | 'sentAt'> }) {
  const text = sentLater(letter);
  return text ? <span className="text-meta font-normal text-muted figures">{text}</span> : null;
}
