import { Link, useLocation } from 'react-router';
import type { Role } from '@/api/types';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { Button } from '@/components/ui/Button';
import { useDocumentTitle } from '@/components/public/useDocumentTitle';
import { buttonClass } from '@/components/ui/styles';
import { forbiddenAudience } from './forbiddenAudience';

const TITLES = {
  student: 'Цей розділ для студентів',
  teacher: 'Цей розділ для викладачів',
  admin: 'Цей розділ для диспетчерів',
} as const;

/** Заголовок вкладки сторінки 403. */
export const FORBIDDEN_TITLE = 'Немає доступу';

interface ForbiddenPageProps {
  /** Ролі, яким розділ відкритий (з RoleGate); без них — панель диспетчера, як було. */
  roles?: readonly Role[];
}

/** 403: увійшли, але ролі бракує (наприклад, викладач відкрив адмінку чи кабінет студента). */
export function ForbiddenPage({ roles = ['ADMIN'] }: ForbiddenPageProps) {
  const { user, isTeacher, signOut } = useCurrentUser();
  const { pathname } = useLocation();
  const audience = forbiddenAudience(roles);
  // вкладка каже про відмову, а не назву маршруту за воротами («Сторінку не знайдено», «Заміни»); після
  // переходу всередині розділу оболонка знову ставить назву маршруту, тож адреса повторює уточнення
  useDocumentTitle(FORBIDDEN_TITLE, pathname);
  return (
    <section className="mx-auto flex max-w-xl flex-col gap-4 px-4 py-16">
      <h1 className="text-title font-semibold text-primary">{TITLES[audience]}</h1>
      {audience === 'student' ? (
        <p className="text-body text-secondary">
          Ви увійшли як <span className="font-semibold text-primary">{user?.name ?? 'користувач'}</span> — це не
          студентський обліковий запис. Якщо ви студент, увійдіть своїм.
        </p>
      ) : (
        <p className="text-body text-secondary">
          Ви увійшли як <span className="font-semibold text-primary">{user?.name ?? 'користувач'}</span>, і у вашого
          облікового запису немає доступу сюди. Якщо доступ потрібен для роботи, зверніться до заступника директора з
          навчальної роботи.
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Link to={isTeacher ? '/me' : '/'} className={buttonClass({ variant: 'primary' })}>
          {isTeacher ? 'До мого розкладу' : 'На головну'}
        </Link>
        <Button variant="ghost" onClick={() => void signOut()}>
          Увійти іншим обліковим записом
        </Button>
      </div>
    </section>
  );
}
