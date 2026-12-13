/**
 * «Google Classroom» (ROADMAP I-01, лейн 3-8b): класи Google Classroom біля журналів. Викладач — `/me/classroom` (на телефоні
 * в «Ще»), куратор там само перемикається на журнали своєї групи (`?group=<id>`); адміністратор — `/admin/classroom`
 * з налаштуваннями шаблону назви. Окремий файл розділу (ROADMAP §4.1.5).
 */
import { School } from 'lucide-react';
import { ADMIN_ROLES, type AppRoute, TEACHER_ROLES } from './model';

/** Після журналу (30) і «Моєї групи» (35). */
export const rank = 38;

const KEYWORDS = ['classroom', 'google classroom', 'клас', 'класрум', 'код класу', 'курс'];

export const routes: readonly AppRoute[] = [
  {
    id: 'me-classroom',
    parent: 'me',
    path: '/me/classroom',
    title: 'Google Classroom',
    description: 'Класи Google Classroom ваших журналів: створити відсутні, коди для студентів, список для куратора.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/classroom/ClassroomsPage'),
    nav: {
      label: 'Google Classroom',
      tabLabel: 'Classroom',
      icon: School,
      order: 4.6,
      tab: 'more',
      keywords: KEYWORDS,
    },
  },
  {
    id: 'admin-classroom',
    parent: 'admin',
    path: '/admin/classroom',
    title: 'Google Classroom',
    description: 'Класи Google Classroom журналів кожної групи й шаблон назви нових класів.',
    layout: 'admin',
    roles: ADMIN_ROLES,
    page: () => import('@/pages/classroom/AdminClassroomPage'),
    nav: {
      label: 'Google Classroom',
      tabLabel: 'Classroom',
      icon: School,
      section: 'Система',
      order: 15.8,
      tab: 'more',
      keywords: KEYWORDS,
    },
  },
];
