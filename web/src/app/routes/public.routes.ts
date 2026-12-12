/**
 * Публічна частина: розклад, заміни, дзвінки, про систему, конфіденційність, запрошення й вхід (вхід — без оболонки).
 */
import { ArrowLeftRight, CalendarDays, Clock3, Info, ShieldCheck } from 'lucide-react';
import { prepareSignIn } from '@/auth/session';
import { type AppRoute } from './model';

/** Порядок файлу в реєстрі (менший — раніше). */
export const rank = 10;

export const routes: readonly AppRoute[] = [
  {
    id: 'home',
    path: '/',
    title: 'Розклад',
    description: 'Пошук групи, викладача чи аудиторії та розклад останньої переглянутої групи на сьогодні.',
    layout: 'public',
    page: () => import('@/pages/public/HomePage'),
    nav: { label: 'Розклад', icon: CalendarDays, order: 1, tab: 'primary', header: true },
  },
  {
    id: 'group',
    parent: 'home',
    path: '/g/:code',
    title: 'Розклад групи',
    description: 'День і тиждень групи з виділеними змінами, «зараз» і поділитися посиланням.',
    layout: 'public',
    page: () => import('@/pages/public/GroupSchedulePage'),
  },
  {
    id: 'teacher',
    parent: 'home',
    path: '/t/:id',
    title: 'Розклад викладача',
    description: 'Пари викладача на день і тиждень (публічні короткі імена).',
    layout: 'public',
    page: () => import('@/pages/public/TeacherSchedulePage'),
  },
  {
    id: 'room',
    parent: 'home',
    path: '/r/:id',
    title: 'Розклад аудиторії',
    description: 'Зайнятість аудиторії на день і тиждень.',
    layout: 'public',
    page: () => import('@/pages/public/RoomSchedulePage'),
  },
  {
    id: 'changes',
    path: '/changes',
    title: 'Заміни',
    description: 'Заміни на сьогодні, завтра чи будь-яку дату, згруповані за групами, з фільтром.',
    layout: 'public',
    page: () => import('@/pages/public/ChangesPage'),
    nav: { label: 'Заміни', icon: ArrowLeftRight, order: 2, tab: 'primary', header: true, keywords: ['зміни', 'розпорядження'] },
  },
  {
    id: 'bells',
    path: '/bells',
    title: 'Дзвінки',
    description: 'Розклад дзвінків профілю, що діє; сьогоднішній день виділено.',
    layout: 'public',
    page: () => import('@/pages/public/BellsPage'),
    nav: { label: 'Дзвінки', icon: Clock3, order: 3, tab: 'primary', header: true, keywords: ['пари', 'час'] },
  },
  {
    id: 'about',
    parent: 'home',
    path: '/about',
    title: 'Про систему',
    description: 'Що вміє система, як читати розклад і як увійти викладачам.',
    layout: 'public',
    page: () => import('@/pages/public/AboutPage'),
    // у шапці лише три розділи; «Про систему» — у підвалі й палітрі команд
    nav: { label: 'Про систему', icon: Info, order: 4, keywords: ['довідка', 'як читати'] },
  },
  {
    id: 'privacy',
    parent: 'home',
    path: '/privacy',
    title: 'Політика конфіденційності',
    description: 'Які дані збирає система, навіщо, де вони зберігаються і як їх видалити.',
    layout: 'public',
    page: () => import('@/pages/public/PrivacyPage'),
    nav: { label: 'Конфіденційність', icon: ShieldCheck, order: 5, keywords: ['дані', 'cookies', 'приватність'] },
  },
  {
    id: 'invite',
    parent: 'home',
    path: '/invite/:token',
    title: 'Реєстрація викладача',
    description: 'Створення облікового запису за запрошенням: логін і пароль.',
    layout: 'public',
    page: () => import('@/pages/public/InvitePage'),
  },
  {
    id: 'login',
    parent: 'home',
    path: '/login',
    title: 'Вхід',
    description: 'Вхід для викладачів і диспетчерів через обліковий запис коледжу.',
    // без оболонки, як /login/callback: сторінка лише веде на вхід, шапка й підвал блимали б перед переходом
    layout: 'bare',
    page: () => import('@/pages/auth/LoginPage'),
    warm: prepareSignIn,
  },
  {
    id: 'password',
    parent: 'home',
    path: '/password/:token',
    title: 'Новий пароль',
    description: 'Пароль для входу за одноразовим посиланням від диспетчера.',
    layout: 'public',
    page: () => import('@/pages/auth/PasswordLinkPage'),
  },
  {
    id: 'auth-callback',
    path: '/login/callback',
    title: 'Вхід',
    description: 'Завершення входу після сторінки входу.',
    layout: 'bare',
    page: () => import('@/pages/auth/AuthCallbackPage'),
  },
  // Сторінка компонентів існує лише в `npm run dev`: у production-збірці `import.meta.env.DEV` — false,
  // і динамічний імпорт разом з усім кодом сторінки вирізається.
  ...(import.meta.env.DEV
    ? [
        {
          id: 'kitchen-sink',
          path: '/dev/kitchen-sink',
          title: 'Компоненти',
          description: 'Усі компоненти дизайн-системи в обох темах.',
          layout: 'public',
          page: () => import('@/pages/dev/KitchenSinkPage'),
          devOnly: true,
        } satisfies AppRoute,
      ]
    : []),
];
