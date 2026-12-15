import { Eye } from 'lucide-react';
import { cn } from '@/lib/cn';

export const READ_ONLY_TEXT = 'Лише перегляд: змінювати може адміністратор.';

/**
 * Рядок над системною сторінкою (налаштування, Telegram, доступи) для диспетчера: дані видно, а кнопок зміни
 * немає, бо сервер однаково відповість 403. Показує сторінка, коли `canManageSystem` хибне.
 */
export function ReadOnlyNote({ className }: { className?: string }) {
  return (
    <p role="note" className={cn('flex items-start gap-2 rounded-control bg-sunken px-3 py-2 text-ui text-primary', className)}>
      <Eye aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted" />
      {READ_ONLY_TEXT}
    </p>
  );
}
