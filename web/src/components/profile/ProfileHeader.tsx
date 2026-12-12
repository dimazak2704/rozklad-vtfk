import type { ReactNode } from 'react';
import { Avatar } from '@/components/ui/Avatar';
import { cn } from '@/lib/cn';

export interface ProfileHeaderProps {
  name: string;
  username: string;
  /** E-mail облікового запису (з токена), якщо є. */
  email?: string | null;
  /** Ролі (`RoleBadges`). */
  badges?: ReactNode;
  className?: string;
}

/**
 * Хто увійшов: великі ініціали, імʼя, логін і пошта одним тихим рядком, ролі. Фотографій система поки не
 * зберігає (аватари Google — лейн 2-6a), тому лише ініціали.
 */
export function ProfileHeader({ name, username, email, badges, className }: ProfileHeaderProps) {
  return (
    <div className={cn('flex min-w-0 items-start gap-4', className)}>
      <Avatar name={name} size="lg" className="size-14 text-heading sm:size-16 sm:text-title" />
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
