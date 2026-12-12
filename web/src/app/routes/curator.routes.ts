/**
 * «Моя група» куратора (ROADMAP C-01…C-06, лейни 1-5b, 2-5b): огляд, студенти й ризики, картка студента, оцінки,
 * пропуски в годинах і довідки; правила порогів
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
    id: 'curator-students',
    parent: 'curator-overview',
    path: '/me/curator/:groupId/students',
    title: 'Студенти групи',
    description: 'Хто з групи в ризику і чому: двійки, «на», низький середній, пропуски.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/curator/CuratorStudentsPage'),
  },
  {
    id: 'curator-student',
    parent: 'curator-students',
    path: '/me/curator/:groupId/students/:studentId',
    title: 'Картка студента',
    description: 'Причини ризику, пропуски, оцінки за дисциплінами, мітки й нотатки куратора.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/curator/CuratorStudentPage'),
  },
  {
    id: 'curator-grades',
    parent: 'curator-overview',
    path: '/me/curator/:groupId/grades',
    title: 'Оцінки групи',
    description: 'Середні бали групи за всіма дисциплінами у шкалі кожного журналу й у пʼятибальній.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/curator/CuratorGradesPage'),
  },
  {
    id: 'admin-curator-rules',
    parent: 'admin',
    path: '/admin/curator-rules',
    title: 'Пороги пропусків',
    description: 'Пороги годин без поважної причини для кураторів і правила ризиків з живим підрахунком.',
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
