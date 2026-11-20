/**
 * Кабінет студента (DEC-06): `/s/*` під `RoleGate roles={STUDENT_ROLES}` зі `StudentLayout`.
 * Вкладки на телефоні за DEC-17: «Сьогодні · Оцінки · Пропуски · Ще»; «Оцінки» й «Пропуски» додають
 * лейни хвилі 2 своїми файлами маршрутів.
 */
import { CalendarClock } from 'lucide-react';
import { type AppRoute, STUDENT_ROLES } from './model';

/** Порядок файлу в реєстрі (менший — раніше). */
export const rank = 50;

export const routes: readonly AppRoute[] = [
  {
    id: 's-today',
    path: '/s',
    title: 'Сьогодні',
    description: 'Пари моєї групи й підгрупи на сьогодні або на найближчий навчальний день.',
    layout: 'student',
    roles: STUDENT_ROLES,
    page: () => import('@/pages/student/TodayPage'),
    nav: { label: 'Сьогодні', icon: CalendarClock, order: 1, tab: 'primary', header: true, keywords: ['розклад', 'пари'] },
  },
];
