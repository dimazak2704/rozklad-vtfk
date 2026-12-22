import { useMe } from '@/api/me';
import { useCurrentUser } from '@/auth/useCurrentUser';

/**
 * Чи повʼязаний обліковий запис з викладачем: розділи кабінету показуємо лише тоді. Поки профілю ще немає (або сервер
 * його не віддав), вирішує роль: викладач майже завжди повʼязаний, а працівник навчальної частини — зрідка.
 */
export function useTeacherLinked(): boolean {
  const { status, isTeacher, isOffice } = useCurrentUser();
  const me = useMe({ enabled: status === 'authenticated' && (isTeacher || isOffice) });
  return me.data ? Boolean(me.data.teacher) : isTeacher;
}
