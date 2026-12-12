/**
 * Налаштування сповіщень студента (P-03, лейн 1-4c): `/s/notifications`, та сама матриця, що й у викладача на
 * `/me/notifications` (teacher.routes.ts). Відкривають з профілю («Що надсилати») і з «Ще» на телефоні.
 */
import { Bell } from 'lucide-react';
import { type AppRoute, STUDENT_ROLES } from './model';

/** Порядок файлу в реєстрі (менший — раніше). */
export const rank = 55;

export const routes: readonly AppRoute[] = [
  {
    id: 's-notifications',
    // «‹ Назад» веде на «Сьогодні»: профіль (s-profile) додає інший лейн цієї хвилі
    parent: 's-today',
    path: '/s/notifications',
    title: 'Сповіщення',
    description: 'Що надсилати мені про оцінки, заміни й борги: у застосунок і в Telegram, одразу чи раз на день.',
    layout: 'student',
    roles: STUDENT_ROLES,
    page: () => import('@/pages/student/StudentNotificationsPage'),
    nav: { label: 'Сповіщення', icon: Bell, order: 80, tab: 'more', keywords: ['telegram', 'оцінки', 'тихі години', 'дайджест'] },
  },
];
