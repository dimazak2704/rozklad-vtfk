import type { Role } from '@/api/types';

/** Для кого розділ, з ролей його RoleGate: кабінет студента, кабінет викладача чи панель диспетчера. */
export function forbiddenAudience(roles: readonly Role[]): 'student' | 'teacher' | 'admin' {
  if (roles.includes('TEACHER')) return 'teacher';
  if (roles.includes('STUDENT') && !roles.includes('ADMIN')) return 'student';
  return 'admin';
}
