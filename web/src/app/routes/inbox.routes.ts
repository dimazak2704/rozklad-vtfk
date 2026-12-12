/**
 * «Вхідні» — центр сповіщень (P-04, лейн 2-4b): `/me/inbox` персоналу (кабінет викладача; диспетчер теж) і
 * `/s/inbox` студента. Відкривають з дзвіночка в шапці («Усі сповіщення») і з «Ще» на телефоні; у шапці окремого
 * пункту немає — там дзвіночок. Налаштування «що надсилати» лишаються на `/me/notifications` і `/s/notifications`.
 */
import { Inbox } from 'lucide-react';
import { type AppRoute, STUDENT_ROLES, TEACHER_ROLES } from './model';

/** Порядок файлу в реєстрі (менший — раніше). */
export const rank = 58;

const KEYWORDS = ['сповіщення', 'дзвіночок', 'нові оцінки', 'заміни', 'повідомлення'];
const DESCRIPTION = 'Усі мої сповіщення: нові оцінки, заміни, готові документи. Звідси — одним дотиком до потрібного.';

export const routes: readonly AppRoute[] = [
  {
    id: 'me-inbox',
    parent: 'me',
    path: '/me/inbox',
    title: 'Вхідні',
    description: DESCRIPTION,
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/inbox/InboxPage'),
    nav: {
      label: 'Вхідні',
      icon: Inbox,
      order: 5,
      tab: 'more',
      keywords: KEYWORDS,
    },
  },
  {
    id: 's-inbox',
    parent: 's-today',
    path: '/s/inbox',
    title: 'Вхідні',
    description: DESCRIPTION,
    layout: 'student',
    roles: STUDENT_ROLES,
    page: () => import('@/pages/inbox/InboxPage'),
    nav: {
      label: 'Вхідні',
      icon: Inbox,
      order: 70,
      tab: 'more',
      keywords: KEYWORDS,
    },
  },
];
