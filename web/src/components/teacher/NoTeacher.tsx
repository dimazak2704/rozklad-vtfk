import { Link } from 'react-router';
import { useCurrentUser } from '@/auth/useCurrentUser';
import { EmptyState, buttonClass } from '@/components/ui';

/**
 * Кабінет без викладача. Повʼязує облікові записи лише адміністратор («Доступи»): його одразу ведемо туди, а решту
 * шлемо до нього, а не до диспетчера, який цього зробити не може. `why` — навіщо тут потрібен викладач.
 */
export function NoTeacher({ why }: { why?: string }) {
  const { canManageSystem, isOffice } = useCurrentUser();
  const how = canManageSystem
    ? 'Повʼязати його можна в розділі «Доступи».'
    : 'Попросіть адміністратора повʼязати ваш обліковий запис.';
  const [to, label] = canManageSystem
    ? ['/admin/access', 'Відкрити «Доступи»']
    : isOffice
      ? ['/admin', 'До панелі диспетчера']
      : ['/', 'Розклад коледжу'];
  return (
    <EmptyState
      title="Обліковий запис ще не повʼязаний з викладачем."
      description={why ? `${why} ${how}` : how}
      action={
        <Link to={to} className={buttonClass({ variant: isOffice ? 'primary' : 'secondary' })}>
          {label}
        </Link>
      }
    />
  );
}
