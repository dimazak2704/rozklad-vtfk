/**
 * «Мій табель» (ROADMAP D-04, lane 2-7b): години викладача за місяць з обліку годин. Окремий файл, бо розділ
 * кабінету (`teacher.routes.ts`) належить іншій смузі (ROADMAP §4.1.5). На телефоні — пункт меню «Ще».
 */
import { ClipboardList } from 'lucide-react';
import { type AppRoute, TEACHER_ROLES } from './model';

/** Одразу після кабінету викладача (20), перед журналом (30). */
export const rank = 25;

export const routes: readonly AppRoute[] = [
  {
    id: 'me-timesheet',
    parent: 'me',
    path: '/me/timesheet',
    title: 'Мій табель',
    description: 'Години, проведені за місяць, по днях і групах, як в обліку годин; табель документом.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/MyTimesheetPage'),
    nav: {
      label: 'Табель',
      icon: ClipboardList,
      order: 4.5,
      tab: 'more',
      header: true,
      keywords: ['табель', 'години', 'вичитка', 'облік годин', 'навантаження', 'проведені пари'],
    },
  },
];
