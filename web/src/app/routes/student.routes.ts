/**
 * Кабінет студента (DEC-06): `/s/*` під `RoleGate roles={STUDENT_ROLES}` зі `StudentLayout`.
 * Вкладки на телефоні за DEC-17: «Сьогодні · Оцінки · Пропуски · Ще» (у «Ще» — рейтинг, профіль, сповіщення з
 * їхніх файлів маршрутів). Сторінка дисципліни — дочірня до «Оцінок».
 */
import { CalendarClock, CalendarX2, GraduationCap } from 'lucide-react';
import { type AppRoute, STUDENT_ROLES } from './model';

/** Порядок файлу в реєстрі (менший — раніше). */
export const rank = 50;

export const routes: readonly AppRoute[] = [
  {
    id: 's-today',
    path: '/s',
    title: 'Сьогодні',
    description: 'Пари моєї групи й підгрупи на сьогодні або на найближчий навчальний день.',
    layout: 'student',
    roles: STUDENT_ROLES,
    page: () => import('@/pages/student/TodayPage'),
    nav: { label: 'Сьогодні', icon: CalendarClock, order: 1, tab: 'primary', header: true, keywords: ['розклад', 'пари', 'календар'] },
  },
  {
    id: 's-grades',
    path: '/s/grades',
    title: 'Оцінки',
    description: 'Мої оцінки й контрольні періоди з усіх дисциплін семестру.',
    layout: 'student',
    roles: STUDENT_ROLES,
    page: () => import('@/pages/student/GradesPage'),
    nav: { label: 'Оцінки', icon: GraduationCap, order: 2, tab: 'primary', header: true, keywords: ['журнал', 'середній бал', 'кп'] },
  },
  {
    id: 's-grade',
    path: '/s/grades/:gradebookId',
    title: 'Оцінки з дисципліни',
    description: 'Усі мої записи з однієї дисципліни й пояснення «Як вийшла оцінка».',
    layout: 'student',
    roles: STUDENT_ROLES,
    parent: 's-grades',
    page: () => import('@/pages/student/GradeDetailPage'),
  },
  {
    id: 's-absences',
    path: '/s/absences',
    title: 'Пропуски',
    description: 'Мої пропуски в годинах: поважні й без поважної причини.',
    layout: 'student',
    roles: STUDENT_ROLES,
    page: () => import('@/pages/student/AbsencesPage'),
    nav: { label: 'Пропуски', icon: CalendarX2, order: 3, tab: 'primary', header: true, keywords: ['години', 'довідка', 'н'] },
  },
];
