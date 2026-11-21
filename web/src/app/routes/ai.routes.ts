/**
 * «ШІ» для адміністратора (ROADMAP §5.7, F-06): режим ШІ, перемикачі цілей допомоги й витрати за сьогодні.
 */
import { Cpu } from 'lucide-react';
import { ADMIN_ROLES, type AppRoute } from './model';

/** Після файлу адмінки (40): сторінка належить до її групи «Планування». */
export const rank = 45;

export const routes: readonly AppRoute[] = [
  {
    id: 'admin-ai',
    parent: 'admin',
    path: '/admin/ai',
    title: 'ШІ',
    description: 'Режим ШІ, які цілі увімкнено і скільки викликів та грошей витрачено сьогодні.',
    layout: 'admin',
    roles: ADMIN_ROLES,
    page: () => import('@/pages/admin/AiPage'),
    nav: {
      label: 'ШІ',
      icon: Cpu,
      section: 'Планування',
      order: 15.5,
      // на телефоні диспетчера — у «Ще» (DEC-17: чотири вкладки — Сьогодні, Заміни, Журнали, Ще)
      tab: 'more',
      keywords: ['штучний інтелект', 'ai', 'витрати', 'демо', 'маскування'],
    },
  },
];
