/**
 * Кабінет викладача: мій розклад, відсутності, побажання, сповіщення. Журнал — у journal.routes.ts.
 */
import { Bell, CalendarDays, CalendarHeart, CalendarX } from 'lucide-react';
import { type AppRoute, TEACHER_ROLES } from './model';

/** Порядок файлу в реєстрі (менший — раніше). */
export const rank = 20;

export const routes: readonly AppRoute[] = [
  {
    id: 'me',
    path: '/me',
    title: 'Мій розклад',
    description: 'Мій день і тиждень, заміни на підтвердження, повідомлення про відсутність.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/MyDayPage'),
    // DEC-17: на телефоні «Сьогодні · Журнал · Розклад · Ще»; «Розклад» веде на розклад коледжу (вкладка оболонки)
    nav: { label: 'Сьогодні', icon: CalendarDays, order: 1, tab: 'primary', header: true, keywords: ['мій розклад', 'мій день'] },
  },
  {
    id: 'me-absences',
    parent: 'me',
    path: '/me/absences',
    title: 'Мої відсутності',
    description: 'Повідомлені відсутності; нові можна додати на сьогодні чи майбутні дати.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/MyAbsencesPage'),
    nav: { label: 'Відсутності', icon: CalendarX, order: 2, tab: 'more', header: true, keywords: ['лікарняний', 'відпустка'] },
  },
  {
    id: 'me-preferences',
    parent: 'me',
    path: '/me/preferences',
    title: 'Побажання до розкладу',
    description: 'Сітка небажаних і неможливих пар для генератора розкладу.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/MyPreferencesPage'),
    nav: { label: 'Побажання', icon: CalendarHeart, order: 3, tab: 'more', header: true },
  },
  {
    id: 'me-notifications',
    parent: 'me',
    path: '/me/notifications',
    title: 'Сповіщення',
    description: 'Які сповіщення й куди надсилати, тихі години; адреса пошти й тестовий лист.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/MyNotificationsPage'),
    nav: { label: 'Сповіщення', icon: Bell, order: 4, tab: 'more', header: true, keywords: ['пошта', 'e-mail', 'листи', 'telegram', 'тихі години'] },
  },
];
