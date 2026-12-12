import type { ReactNode } from 'react';
import { useOwnAvatarUrl } from '@/api/account-security';
import { Avatar } from '@/components/ui/Avatar';
import { cn } from '@/lib/cn';

export interface ProfileHeaderProps {
  name: string;
  username: string;
  /** E-mail облікового запису (з токена), якщо є. */
  email?: string | null;
  /** Ролі (`RoleBadges`). */
  badges?: ReactNode;
  /**
   * Адреса фото; без пропа шапка сама питає сервіс входу про власне фото (`useOwnAvatarUrl`), тож перемикач
   * «Показувати фото» в «Безпеці» змінює її наживо: обидва читають один запит.
   */
  avatarSrc?: string | null;
  className?: string;
}

/**
 * Хто увійшов: фото з Google або великі ініціали, імʼя, логін і пошта одним тихим рядком, ролі.
 */
export function ProfileHeader({ name, username, email, badges, avatarSrc, className }: ProfileHeaderProps) {
  const ownAvatar = useOwnAvatarUrl(avatarSrc === undefined);
  const src = avatarSrc === undefined ? ownAvatar : avatarSrc;
  return (
    <div className={cn('flex min-w-0 items-start gap-4', className)}>
      <Avatar name={name} src={src} size="lg" className="size-14 text-heading sm:size-16 sm:text-title" />
      <div className="flex min-w-0 flex-col gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <p className="font-display text-title font-semibold break-words text-primary">{name}</p>
          <p className="text-caption break-all text-muted">
            {username}
            {email ? <> · {email}</> : null}
          </p>
        </div>
        {badges}
      </div>
    </div>
  );
}
