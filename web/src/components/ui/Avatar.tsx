import { useState } from 'react';
import { cn } from '@/lib/cn';
import { initials } from '@/lib/names';

interface AvatarProps {
  name: string;
  /**
   * Фото: підписана адреса сервісу входу `/auth/avatars/{id}?v&sig` (ROADMAP §5.5). Без адреси, поки фото
   * вантажиться, або коли воно не завантажилось — ініціали.
   */
  src?: string | null;
  size?: 'sm' | 'md' | 'lg';
  /** Застаріле: колишня синя смуга; вигляд тепер один. */
  tone?: 'default' | 'on-shell';
  className?: string;
}

const SIZES = { sm: 'size-6 text-meta', md: 'size-8 text-caption', lg: 'size-10 text-ui' } as const;

/**
 * Аватар: фото з Google (якщо людина його не сховала) поверх ініціалів. Нейтральний: колір у системі
 * зарезервований для станів і «живого», тож людина не отримує випадкового відтінку.
 * Ініціали й фото — прикраса поруч з імʼям, тож обидва приховані від читачів екрана (`aria-hidden`, `alt=""`);
 * ініціали малює CSS (`data-initials`), щоб вони не ставали частиною видимої назви кнопки (WCAG 2.5.3).
 * Фото проявляється поверх ініціалів (і зникає, коли його сховали) без стрибка розміру.
 */
export function Avatar({ name, src, size = 'md', className }: AvatarProps) {
  // «Розробник (dev)» → «Р»: пояснення в дужках ініціалів не дає
  const letters = initials(name.replace(/\s*\([^)]*\)/g, '').trim() || name);
  // стан на конкретну адресу: нова версія фото (інший `v`) пробує знову
  const [failed, setFailed] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<string | null>(null);
  const photo = src && failed !== src ? src : null;

  return (
    <span
      aria-hidden="true"
      data-initials={letters}
      data-photo={photo ? (loaded === photo ? 'shown' : 'loading') : 'none'}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-selected font-display leading-none font-semibold text-accent select-none',
        'before:content-[attr(data-initials)]',
        SIZES[size],
        className,
      )}
    >
      {photo ? (
        <img
          key={photo}
          src={photo}
          alt=""
          decoding="async"
          draggable={false}
          referrerPolicy="no-referrer"
          onLoad={() => setLoaded(photo)}
          onError={() => setFailed(photo)}
          className={cn(
            'absolute inset-0 size-full object-cover',
            'motion-safe:transition-opacity motion-safe:duration-200 motion-safe:ease-out',
            loaded === photo ? 'opacity-100' : 'opacity-0',
          )}
        />
      ) : null}
    </span>
  );
}
