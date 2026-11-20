import { Link } from 'react-router';
import type { Role } from '@/api/types';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { Button } from '@/components/ui/Button';
import { buttonClass } from '@/components/ui/styles';
import { forbiddenAudience } from './forbiddenAudience';

const TITLES = {
  student: 'Цей розділ для студентів',
  teacher: 'Цей розділ для викладачів',
  admin: 'Цей розділ для диспетчерів',
} as const;

interface ForbiddenPageProps {
  /** Ролі, яким розділ відкритий (з RoleGate); без них — панель диспетчера, як було. */
  roles?: readonly Role[];
}

/** 403: увійшли, але ролі бракує (наприклад, викладач відкрив адмінку чи кабінет студента). */
export function ForbiddenPage({ roles = ['ADMIN'] }: ForbiddenPageProps) {
  const { user, isTeacher, signOut } = useCurrentUser();
  const audience = forbiddenAudience(roles);
  return (
    <section className="mx-auto flex max-w-xl flex-col gap-4 px-4 py-16">
      <h1 className="text-title font-semibold text-primary">{TITLES[audience]}</h1>
      <p className="text-body text-secondary">
        Ви увійшли як <span className="font-semibold text-primary">{user?.name ?? 'користувач'}</span>, і у вашого облікового
        запису немає доступу сюди.{' '}
        {audience === 'student'
          ? 'Кабінет студента відкривається лише з облікового запису студента.'
          : 'Якщо доступ потрібен для роботи, зверніться до заступника директора з навчальної роботи.'}
      </p>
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
