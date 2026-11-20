import { useEffect, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import type { Role } from '@/api/types';
import { paths } from '@/app/routes';
import { Skeleton } from '@/components/ui/Skeleton';
import { notify } from '@/components/ui/toast';
import { ForbiddenPage } from '@/pages/system/ForbiddenPage';
import { STUDENT_HOME } from './postLogin';
import { useCurrentUser } from './useCurrentUser';

/** Id тосту: подвійний ефект StrictMode чи повторний перехід не множать однакові повідомлення. */
export const STUDENT_GATE_TOAST_ID = 'student-gate';

/**
 * Студент відкрив кабінет викладача чи панель диспетчера (старе посилання, закладка): не сторінка 403, а повернення
 * у свій кабінет з коротким поясненням. Студенту в чужому розділі робити нічого — тупик тут гірший за перехід.
 */
function BackToStudentCabinet({ roles }: { roles: readonly Role[] }) {
  const title = roles.includes('TEACHER') ? 'Цей розділ для викладачів' : 'Цей розділ для диспетчерів';
  useEffect(() => {
    notify.info(title, { id: STUDENT_GATE_TOAST_ID, description: 'Повернули вас у кабінет студента.' });
  }, [title]);
  return <Navigate to={STUDENT_HOME} replace />;
}

interface RoleGateProps {
  /** Достатньо однієї з ролей. */
  roles: readonly Role[];
  children: ReactNode;
}

/**
 * Захист розділу: гостя — на вхід із поверненням, студента з чужого розділу — у його кабінет із тостом,
 * решту без потрібної ролі — пояснення замість 403.
 */
export function RoleGate({ roles, children }: RoleGateProps) {
  const { status, hasRole } = useCurrentUser();
  const location = useLocation();

  if (status === 'loading') {
    return (
      <div role="status" aria-live="polite" className="flex min-h-dvh flex-col">
        <span className="sr-only">Перевіряємо вхід…</span>
        <div className="h-14 bg-shell" />
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 p-6">
          <Skeleton className="h-7 w-64" />
          <Skeleton className="h-4 w-96 max-w-full" />
          <Skeleton className="mt-4 h-40 w-full" />
        </div>
      </div>
    );
  }
  if (status === 'anonymous') {
    return <Navigate to={paths.login(location.pathname + location.search)} replace />;
  }
  if (!hasRole(...roles)) {
    // розділ не для студентів (персоналу), а людина — студент: додому, у /s
    if (hasRole('STUDENT') && !roles.includes('STUDENT')) return <BackToStudentCabinet roles={roles} />;
    return <ForbiddenPage roles={roles} />;
  }
  return children;
}
