/**
 * Доступи студентів групи для куратора (ROADMAP C-08, лейн 3-3b): хто з групи входить до кабінету, кого запрошено,
 * хто без доступу, бот у Telegram; код доступу для першого входу й нагадування для чату групи. Вкладку «Доступи» в
 * `CuratorTabs` додає Integration 3 (файл належить лейнам «Моєї групи»).
 */
import { type AppRoute, TEACHER_ROLES } from './model';

/** Поруч із «Моєю групою» (35). */
export const rank = 36;

export const routes: readonly AppRoute[] = [
  {
    id: 'curator-access',
    parent: 'curator-overview',
    path: '/me/curator/:groupId/access',
    title: 'Доступи групи',
    description: 'Хто з групи вже входить до кабінету студента, кого запрошено, хто без доступу; коди для першого входу.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/curator/CuratorAccessPage'),
  },
];
