/**
 * Заявки на додаткові бали для куратора (ROADMAP R-03, лейн 3-2b): `/me/curator/claims` — заявки студентів груп,
 * де людина куратор (адміністратор бачить усі). Пункт меню — для кураторів (`extensions.curatedGroups`, DEC-05) і
 * адміністратора; на телефоні — у «Ще».
 */
import { Award } from 'lucide-react';
import { type AppRoute, TEACHER_ROLES } from './model';

/** Одразу після «Моєї групи» (curator.routes.ts, 35). */
export const rank = 36;

export const routes: readonly AppRoute[] = [
  {
    id: 'curator-claims',
    parent: 'me',
    path: '/me/curator/claims',
    title: 'Заявки на бали',
    description: 'Заявки студентів на додаткові бали з доказами: погодити або відхилити з причиною.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/curator/ClaimsReviewPage'),
    nav: {
      label: 'Заявки на бали',
      tabLabel: 'Заявки',
      icon: Award,
      order: 1.8,
      tab: 'more',
      when: (me) => me.roles.includes('ADMIN') || (me.extensions?.curatedGroups?.length ?? 0) > 0,
      keywords: ['куратор', 'додаткові бали', 'рейтинг', 'стипендія', 'олімпіада', 'доказ'],
    },
  },
];
