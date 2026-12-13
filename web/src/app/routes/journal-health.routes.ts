/**
 * «Стан журналів» (ROADMAP J-10, lane 3-4b): звірка «план → розклад → журнал» з однією дією на кожну проблему.
 * Окремий файл, бо розділи журналу (`journal.routes.ts`) і адмінки (`admin.routes.ts`) належать іншим смугам
 * (ROADMAP §4.1.5). Викладач — пункт «Ще» на телефоні; диспетчер — «Щодня» в бічній панелі.
 */
import { ClipboardCheck } from 'lucide-react';
import { ADMIN_ROLES, type AppRoute, TEACHER_ROLES } from './model';

/** Після журналу (30) і перед адмінкою (40). */
export const rank = 35;

export const routes: readonly AppRoute[] = [
  {
    id: 'me-journal-health',
    parent: 'me-journal',
    path: '/me/journal/health',
    title: 'Стан журналів',
    description: 'Пари без відмітки, стовпці без пари й розбіжності з розкладом та планом у моїх журналах.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/JournalHealthPage'),
    nav: {
      label: 'Стан журналів',
      tabLabel: 'Стан',
      icon: ClipboardCheck,
      order: 4.6,
      tab: 'more',
      keywords: ['стан журналів', 'не відмічено', 'порожні пари', 'звірка', 'вичитка', 'план тем'],
    },
  },
  {
    id: 'admin-journal-health',
    parent: 'admin-journals',
    path: '/admin/journal-health',
    title: 'Стан журналів',
    description: 'Журнали коледжу проти розкладу й плану: пари без відмітки, розбіжності, журнали, яких немає.',
    layout: 'admin',
    roles: ADMIN_ROLES,
    page: () => import('@/pages/teacher/JournalHealthPage').then((module) => ({ default: module.AdminJournalHealthPage })),
    nav: {
      label: 'Стан журналів',
      tabLabel: 'Стан',
      icon: ClipboardCheck,
      section: 'Щодня',
      order: 3.6,
      tab: 'more',
      keywords: ['стан журналів', 'звірка', 'порожні пари', 'синхронізувати', 'вичитка'],
    },
  },
];
