/**
 * Коди доступу студентів (ROADMAP 1-3b): `/claim` — перший вхід студента за кодом з листка (без оболонки, з телефона),
 * `/admin/students/:id/claim` — листок із кодом і QR для друку.
 */
import { ADMIN_ROLES, type AppRoute } from './model';

export const rank = 35;

export const routes: readonly AppRoute[] = [
  {
    id: 'claim',
    parent: 'home',
    path: '/claim',
    title: 'Вхід за кодом',
    description: 'Перший вхід студента за кодом з листка: перевірка коду, «це ви?» і вхід через Google.',
    // без шапки й підвалу: сторінка відкривається з QR-коду на телефоні й має одну справу
    layout: 'bare',
    page: () => import('@/pages/public/ClaimPage'),
  },
  {
    id: 'admin-student-claim',
    parent: 'admin-students',
    path: '/admin/students/:id/claim',
    title: 'Код доступу',
    description: 'Одноразовий код для першого входу студента: створити, надрукувати листок з QR або відкликати.',
    layout: 'admin',
    roles: ADMIN_ROLES,
    page: () => import('@/pages/admin/ClaimSlipPage'),
  },
];
