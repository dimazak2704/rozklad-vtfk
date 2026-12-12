import { Outlet } from 'react-router';
import { MOCK_API } from '@/api/client';
import { useLiveConnection } from '@/api/live';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { BottomTabBar } from '@/components/shell/BottomTabBar';
import { PublicHeader } from '@/components/shell/PublicHeader';
import { SkipLink } from '@/components/shell/SkipLink';
import { cn } from '@/lib/cn';

/**
 * Кабінет студента (`/s/*`): студент майже завжди на телефоні, тож підвалу немає, а вміст тримає місце під
 * нижніми вкладками й вирізом екрана (safe area) — останній рядок сторінки ніколи не ховається під панеллю.
 * Шапка та сама, що на сайті, з розділами кабінету; від 1024 px розділи в шапці, вкладок немає.
 */
export function StudentLayout() {
  const { status, isDevBypass } = useCurrentUser();
  // один потік подій на вкладку: дзвіночок отримує inbox.changed одразу, а не з опитуванням раз на 60 с
  useLiveConnection(status === 'authenticated' && (!isDevBypass || MOCK_API));

  return (
    <div className="flex min-h-dvh flex-col [--sticky-top:var(--header-height)]">
      <SkipLink />
      <PublicHeader layout="student" />
      <main
        id="main"
        tabIndex={-1}
        data-layout="student"
        className={cn(
          'mx-auto w-full max-w-[calc(76rem+2*var(--page-gutter))] flex-1 pt-6 text-body focus:outline-none lg:pt-10',
          // у горизонтальній орієнтації виріз екрана збоку: поле сторінки не менше за нього
          'ps-[max(var(--page-gutter),env(safe-area-inset-left))] pe-[max(var(--page-gutter),env(safe-area-inset-right))]',
          'pb-[calc(var(--tabbar-height)+env(safe-area-inset-bottom)+1.5rem)] lg:pb-12',
        )}
      >
        <Outlet />
      </main>
      <BottomTabBar layout="student" />
    </div>
  );
}
