/**
 * Rating configuration (ROADMAP R-01, lane 1-7b): the college's rating formula with a live sample, the discipline
 * coefficients of a semester, specialty and course and (R-03, lane 3-2b) the extra-points catalogue. ADMIN only.
 * «Мій рейтинг» of a student (S-08, lane 3-2b): the forecast, what-if, the shortest path and the claims; in the
 * student's «Ще» on phones (DEC-17).
 */
import { Trophy } from 'lucide-react';
import { ADMIN_ROLES, type AppRoute, STUDENT_ROLES } from './model';

/** After the admin area (40) and documents (45). */
export const rank = 47;

export const routes: readonly AppRoute[] = [
  {
    id: 'admin-rating',
    parent: 'admin',
    path: '/admin/rating',
    title: 'Рейтинг',
    description: 'Формула рейтингу для стипендії з живим прикладом і коефіцієнти дисциплін за курсами.',
    layout: 'admin',
    roles: ADMIN_ROLES,
    page: () => import('@/pages/admin/RatingPage'),
    nav: {
      label: 'Рейтинг',
      icon: Trophy,
      section: 'Система',
      order: 15.7,
      tab: 'more',
      keywords: ['стипендія', 'коефіцієнт', 'формула', 'рейтинговий бал', 'ліміт', 'додаткові бали', 'досягнення'],
    },
  },
  {
    id: 's-rating',
    parent: 's-today',
    path: '/s/rating',
    title: 'Рейтинг',
    description: 'Прогноз мого рейтингового бала, «що, як…», шлях до стипендії й заявки на додаткові бали.',
    layout: 'student',
    roles: STUDENT_ROLES,
    page: () => import('@/pages/student/RatingPage'),
    nav: { label: 'Рейтинг', icon: Trophy, order: 4, tab: 'more', header: true, keywords: ['стипендія', 'прогноз', 'додаткові бали', 'заявка', 'олімпіада'] },
  },
];
