/**
 * Журнал оцінок викладача: список журналів, журнал групи, налаштування позначок, друк.
 */
import { NotebookTabs } from 'lucide-react';
import { type AppRoute, TEACHER_ROLES } from './model';

/** Порядок файлу в реєстрі (менший — раніше). */
export const rank = 30;

export const routes: readonly AppRoute[] = [
  {
    id: 'me-journal',
    parent: 'me',
    path: '/me/journal',
    title: 'Журнал',
    description: 'Мої журнали оцінок у семестрі: власні, заміни й групи, де я куратор.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/MyGradebooksPage'),
    nav: { label: 'Журнал', icon: NotebookTabs, order: 1.5, tab: 'primary', header: true, keywords: ['оцінки', 'журнал оцінок', 'пропуски'] },
  },
  {
    id: 'me-journal-settings',
    parent: 'me-journal',
    path: '/me/journal/settings',
    title: 'Мої позначки й мітки',
    description: 'Власні позначки й мітки журналу; позначки й мітки коледжу — для довідки.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/GradebookSettingsPage'),
  },
  {
    id: 'me-journal-print',
    parent: 'me-journal-gradebook',
    path: '/me/journal/:gradebookId/print',
    title: 'Друк журналу',
    description: 'Журнал групи на аркушах A4 альбомно.',
    // без оболонки: друкується лише журнал; вхід перевіряє сама сторінка (RoleGate)
    layout: 'bare',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/GradebookPrintPage'),
  },
  {
    id: 'me-journal-gradebook',
    parent: 'me-journal',
    path: '/me/journal/:gradebookId',
    title: 'Журнал групи',
    description: 'Студенти й пари дисципліни: оцінки, позначки, мітки й коментарі.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/GradebookPage'),
  },
];
