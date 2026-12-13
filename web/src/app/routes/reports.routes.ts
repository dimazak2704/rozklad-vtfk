/**
 * Звіти про пропуски (ROADMAP D-01, лейн 3-4a): «Пропуски групи за місяць» для куратора й адміністрації, звіт
 * документом (XLSX, DOCX, PDF). Окремий файл: розділи кабінету й куратора належать іншим смугам (ROADMAP §4.1.5).
 * Пункт меню видно куратору (`extensions.curatedGroups`) і адміністратору; на телефоні — у «Ще».
 */
import { FileSpreadsheet } from 'lucide-react';
import { type AppRoute, TEACHER_ROLES } from './model';

/** Після «Моєї групи» (35), перед кабінетом студента (50). */
export const rank = 36;

export const routes: readonly AppRoute[] = [
  {
    id: 'me-absence-report',
    parent: 'me',
    path: '/me/reports/absences',
    title: 'Звіт про пропуски',
    description: 'Години пропусків студентів групи за місяць: за дисциплінами, поважні й неповажні; звіт документом.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/AbsenceReportPage'),
    nav: {
      label: 'Звіт про пропуски',
      tabLabel: 'Пропуски',
      icon: FileSpreadsheet,
      order: 1.8,
      tab: 'more',
      header: true,
      // без імпорту api/me: реєстр маршрутів вантажиться на старті
      when: (me) => me.roles.includes('ADMIN') || (me.extensions?.curatedGroups?.length ?? 0) > 0,
      keywords: ['пропуски', 'звіт', 'відомість пропусків', 'поважні', 'неповажні', 'куратор', 'місяць'],
    },
  },
];
