/**
 * Відмітка присутності з телефона (ROADMAP 1-2b, J-05): поточна чи наступна пара викладача одним списком.
 */
import { UserCheck } from 'lucide-react';
import { type AppRoute, TEACHER_ROLES } from './model';

/** Порядок файлу в реєстрі (менший — раніше): після журналу. */
export const rank = 32;

export const routes: readonly AppRoute[] = [
  {
    id: 'me-journal-now',
    parent: 'me',
    path: '/me/journal/now',
    title: 'Перекличка',
    description: 'Присутність на поточній чи наступній парі одним списком; працює й без звʼязку.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/AttendanceNowPage'),
    // без вкладки й шапки: сюди ведуть «Мій розклад» і палітра команд
    nav: { label: 'Перекличка', icon: UserCheck, order: 1.2, keywords: ['присутність', 'відмітити', 'пропуски', 'н', 'перекличка'] },
  },
];
