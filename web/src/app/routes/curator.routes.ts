/**
 * «Моя група» куратора (ROADMAP C-01…C-03, лейн 1-5b): огляд групи, пропуски в годинах і довідки; правила порогів
 * для адміністратора. Куратор — похідна роль (DEC-05): пункт меню видно, лише коли профіль має
 * `extensions.curatedGroups`. На телефоні — у «Ще», поки 2-1b не додасть перемикач «Мої журнали | Моя група».
 */
import { ShieldAlert, UsersRound } from 'lucide-react';
import { ADMIN_ROLES, type AppRoute, TEACHER_ROLES } from './model';

/** Після журналу (30) і перед кабінетом студента (50). */
export const rank = 35;

export const routes: readonly AppRoute[] = [
  {
    id: 'curator-home',
    parent: 'me',
    path: '/me/curator',
    title: 'Моя група',
    description: 'Група, де ви куратор: хто перейшов пороги пропусків, години за місяцями й довідки.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/curator/CuratorHome'),
    nav: {
      label: 'Моя група',
      icon: UsersRound,
      order: 1.7,
      header: true,
      tab: 'more',
      activePrefix: '/me/curator',
      // без імпорту api/me: реєстр маршрутів вантажиться на старті, тож перевірка тут же
      when: (me) => (me.extensions?.curatedGroups?.length ?? 0) > 0,
      keywords: ['куратор', 'пропуски', 'довідки', 'група'],
    },
  },
  {
    id: 'curator-overview',
    // не «curator-home»: куратор однієї групи звідти одразу повертається сюди
    parent: 'me',
    path: '/me/curator/:groupId',
    title: 'Моя група',
    description: 'Огляд групи: пропуски за семестр і місяць, студенти понад пороги, довідки.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/curator/CuratorOverviewPage'),
  },
  {
    id: 'curator-attendance',
    parent: 'curator-overview',
    path: '/me/curator/:groupId/attendance',
    title: 'Пропуски групи',
    description: 'Години пропусків кожного студента за місяцями чи дисциплінами; довідки.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/curator/CuratorAttendancePage'),
  },
  {
    id: 'admin-curator-rules',
    parent: 'admin',
    path: '/admin/curator-rules',
    title: 'Пороги пропусків',
    description: 'Пороги годин без поважної причини для кураторів і параметри ризиків.',
    layout: 'admin',
    roles: ADMIN_ROLES,
    page: () => import('@/pages/curator/CuratorRulesPage'),
    nav: {
      label: 'Пороги пропусків',
      // на вкладці нижньої панелі (360 px) повна назва обрізається
      tabLabel: 'Пороги',
      icon: ShieldAlert,
      section: 'Система',
      order: 15.7,
      tab: 'more',
      keywords: ['куратор', 'пропуски', 'пороги', 'ризики', 'довідки'],
    },
  },
];
