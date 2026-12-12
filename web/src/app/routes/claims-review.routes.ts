/**
 * Extra-points claims for curators (ROADMAP R-03, lane 3-2b): `/me/curator/claims` lists claims of students of the
 * groups the person curates (an admin sees all). The menu item is for curators (`extensions.curatedGroups`, DEC-05)
 * and admins; on phones it lives in «Ще».
 */
import { Award } from 'lucide-react';
import { type AppRoute, TEACHER_ROLES } from './model';

/** Right after «Моя група» (curator.routes.ts, 35). */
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
