/**
 * Rating configuration (ROADMAP R-01, lane 1-7b): the college's rating formula with a live sample and the
 * discipline coefficients of a semester, specialty and course. ADMIN only.
 */
import { Trophy } from 'lucide-react';
import { ADMIN_ROLES, type AppRoute } from './model';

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
      keywords: ['стипендія', 'коефіцієнт', 'формула', 'рейтинговий бал', 'ліміт'],
    },
  },
];
