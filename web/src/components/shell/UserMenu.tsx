import { useEffect, useState, type ComponentType } from 'react';
import { Link, useLocation } from 'react-router';
import { paths } from '@/app/routes';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { useSignOut } from '@/auth/useSignOut';
import { cn } from '@/lib/cn';
import { Avatar } from '../ui/Avatar';
import type { UserMenuSignedInProps } from './UserMenuSignedIn';

interface UserMenuProps {
  /** `avatar` — коло 32 px з ціллю 44 px (шапки); `block` — аватар, імʼя й роль рядком (низ бічної панелі). */
  variant?: 'avatar' | 'block';
  /** Застаріле: колишня синя смуга. */
  tone?: 'default' | 'on-shell';
}

const loadSignedIn = () => import('./UserMenuSignedIn');

const LINK = [
  'relative inline-flex h-10 items-center rounded-control px-4 bg-accent text-ui font-[650] whitespace-nowrap text-on-accent transition-colors hover:bg-accent-hover',
  'active:bg-accent-active pointer-coarse:h-11',
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus',
].join(' ');

/** Меню користувача (Radix, тема, пароль) — окремою частиною коду: гостю воно не потрібне зовсім. */
function SignedInMenu({ variant }: UserMenuSignedInProps) {
  const { user } = useCurrentUser();
  const { leave, leaving } = useSignOut();
  const [Menu, setMenu] = useState<ComponentType<UserMenuSignedInProps> | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let current = true;
    loadSignedIn()
      .then((module) => {
        if (current) setMenu(() => module.UserMenuSignedIn);
      })
      .catch(() => {
        if (current) setFailed(true);
      });
    return () => {
      current = false;
    };
  }, []);

  if (Menu) return <Menu variant={variant} />;
  if (failed) {
    // меню не завантажилось (немає мережі, сайт оновили): лишаємо головне — вийти
    return (
      <button type="button" className={LINK} disabled={leaving} onClick={() => void leave()}>
        {leaving ? 'Виходимо…' : 'Вийти'}
      </button>
    );
  }
  // місце меню, поки воно вантажиться: той самий аватар на тому ж місці, шапка не зсувається
  return (
    <span
      aria-hidden="true"
      className={cn(
        'flex shrink-0 items-center',
        variant === 'block' ? 'h-11 w-full gap-2.5 px-2' : '-m-1 size-11 justify-center rounded-full',
      )}
    >
      {user ? <Avatar name={user.name} /> : null}
    </span>
  );
}

/**
 * Гостям — тихе текстове посилання «Увійти»; користувачу — меню з кабінетом, панеллю, темою, паролем і виходом
 * (UserMenuSignedIn, довантажується).
 */
export function UserMenu({ variant = 'avatar' }: UserMenuProps) {
  const { status, user } = useCurrentUser();
  const location = useLocation();

  if (status !== 'authenticated' || !user) {
    const to = paths.login(location.pathname === '/' ? undefined : location.pathname + location.search);
    return (
      <Link to={to} className={LINK}>
        Увійти
      </Link>
    );
  }
  return <SignedInMenu variant={variant} />;
}
