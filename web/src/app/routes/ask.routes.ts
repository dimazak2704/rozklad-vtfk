/**
 * «Питання» (диплом A-02, lane 3-7b): питання звичайною мовою про пропуски й оцінки своїх груп. Окремий файл
 * розділу (ROADMAP §4.1.5). На телефоні — пункт меню «Ще», на компʼютері — у шапці (або в її «Інших розділах»).
 *
 * У `npm run dev` ще є сторінка-вітрина кнопки «Чернетка з ШІ» (A-03); сама кнопка стоїть у діалозі коментаря
 * журналу та в новій нотатці куратора.
 */
import { MessageCircleQuestionMark } from 'lucide-react';
import { type AppRoute, TEACHER_ROLES } from './model';

/** Після табеля (25) і журналу (30–32), перед куратором (35). */
export const rank = 33;

export const routes: readonly AppRoute[] = [
  {
    id: 'me-ask',
    parent: 'me',
    path: '/me/ask',
    title: 'Питання',
    description: 'Питання звичайною мовою про пропуски й оцінки своїх груп: таблиця з відповіддю і файл Excel.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/ask/AskPage'),
    nav: {
      label: 'Питання',
      icon: MessageCircleQuestionMark,
      order: 4.7,
      tab: 'more',
      header: true,
      keywords: ['запитати', 'пошук', 'хто має пропуски', 'середній бал', 'звіт', 'ші', 'аналітика'],
    },
  },
  // вітрина «Чернетка з ШІ» лише в `npm run dev`: у production-збірці код сторінки вирізається
  ...(import.meta.env.DEV
    ? [
        {
          id: 'dev-draft-button',
          parent: 'me',
          path: '/me/dev/draft-button',
          title: 'Чернетка з ШІ',
          description: 'Кнопка чернетки коментаря чи повідомлення з ШІ — так, як вона стоїть у журналі й нотатках куратора.',
          layout: 'teacher',
          roles: TEACHER_ROLES,
          page: () => import('@/pages/ask/DraftButtonDemoPage'),
          devOnly: true,
        } satisfies AppRoute,
      ]
    : []),
];
