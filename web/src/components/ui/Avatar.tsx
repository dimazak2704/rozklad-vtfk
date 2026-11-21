import { cn } from '@/lib/cn';
import { initials } from '@/lib/names';

interface AvatarProps {
  name: string;
  size?: 'sm' | 'md' | 'lg';
  /** Застаріле: колишня синя смуга; вигляд тепер один. */
  tone?: 'default' | 'on-shell';
  className?: string;
}

const SIZES = { sm: 'size-6 text-meta', md: 'size-8 text-caption', lg: 'size-10 text-ui' } as const;

/**
 * Аватар з ініціалами. Фотографій викладачів система не зберігає. Нейтральний: колір у системі
 * зарезервований для станів і «живого», тож людина не отримує випадкового відтінку.
 * Ініціали — прикраса поруч з імʼям, тож їх малює CSS (`data-initials`): вони не стають частиною видимої назви
 * кнопки, що мусить збігатися з її доступною назвою (WCAG 2.5.3).
 */
export function Avatar({ name, size = 'md', className }: AvatarProps) {
  // «Розробник (dev)» → «Р»: пояснення в дужках ініціалів не дає
  const letters = initials(name.replace(/\s*\([^)]*\)/g, '').trim() || name);
  return (
    <span
      aria-hidden="true"
      data-initials={letters}
      className={cn(
        'inline-flex shrink-0 items-center justify-center rounded-full bg-selected font-display leading-none font-semibold text-accent select-none',
        'before:content-[attr(data-initials)]',
        SIZES[size],
        className,
      )}
    />
  );
}
