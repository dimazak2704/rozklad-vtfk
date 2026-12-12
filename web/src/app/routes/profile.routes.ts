/**
 * Профіль (P-01, DEC-06): `/me/profile` персоналу (кабінет викладача) і `/s/profile` студента. Одна сторінка для
 * всіх ролей. У нижніх вкладках і шапці пункту немає: профіль відкривають з меню облікового запису й «Ще»
 * (`profilePath` у components/shell/tab-model.ts), а палітра команд знаходить його за `nav`.
 */
import { UserRound } from 'lucide-react';
import { type AppRoute, STUDENT_ROLES, TEACHER_ROLES } from './model';

/** Порядок файлу в реєстрі (менший — раніше). */
export const rank = 60;

const KEYWORDS = ['профіль', 'обліковий запис', 'telegram', 'тема', 'пароль'];

export const routes: readonly AppRoute[] = [
  {
    id: 'me-profile',
    parent: 'me',
    path: '/me/profile',
    title: 'Профіль',
    description: 'Хто я в системі, мій Telegram, пароль і тема.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/profile/ProfilePage'),
    nav: { label: 'Профіль', icon: UserRound, order: 90, keywords: KEYWORDS },
  },
  {
    id: 's-profile',
    parent: 's-today',
    path: '/s/profile',
    title: 'Профіль',
    description: 'Моя група, мій Telegram для оцінок і замін, вхід і тема.',
    layout: 'student',
    roles: STUDENT_ROLES,
    page: () => import('@/pages/profile/ProfilePage'),
    nav: { label: 'Профіль', icon: UserRound, order: 90, keywords: KEYWORDS },
  },
];
