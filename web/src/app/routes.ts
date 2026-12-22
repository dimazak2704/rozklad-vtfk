/**
 * Центральний реєстр маршрутів (UI.md §1). Роутер, бічна панель адмінки, нижні вкладки,
 * командна палітра й заголовки вкладок браузера будуються саме звідси.
 *
 * Сторінка = файл у src/pages/... з `export default function …Page()`. Агенти сторінок змінюють
 * лише вміст своїх файлів; новий маршрут — один запис тут.
 */
import {
  ArrowLeftRight,
  Bell,
  BookOpen,
  Building,
  Calculator,
  CalendarCog,
  CalendarDays,
  CalendarHeart,
  CalendarX,
  Clock3,
  DoorOpen,
  FileText,
  Info,
  KeyRound,
  LayoutDashboard,
  Layers,
  Send,
  Settings,
  ShieldCheck,
  Table2,
  Tags,
  Upload,
  UserRound,
  Users,
  Wand,
  type LucideIcon,
} from 'lucide-react';
import type { ComponentType } from 'react';
import type { Role } from '@/api/types';
import { prepareSignIn } from '@/auth/session';

export type LayoutKind = 'public' | 'teacher' | 'admin' | 'bare';

/** Можливості сервера, від яких залежить маршрут (`features` у /api/public/meta). */
export type RouteFeature = 'telegram';
export type RouteFeatures = Readonly<Record<RouteFeature, boolean>>;

/** Розділи бічної панелі адмінки. */
export type NavSection = 'Щодня' | 'Планування' | 'Система';

export interface NavMeta {
  /** Підпис у меню (може бути коротшим за заголовок сторінки). */
  label: string;
  icon: LucideIcon;
  /**
   * Розділ бічної панелі адмінки: щоденні інструменти вгорі, далі групи, що згортаються (стан запамʼятовується):
   * «Планування» — навантаження, календар, довідники; «Система» — налаштування, сповіщення, доступи.
   */
  section?: NavSection;
  /** Показувати в бічній панелі адмінки (за замовчуванням так). Палітра команд бачить усі пункти. */
  sidebar?: boolean;
  /** Інший підпис у бічній панелі: кілька сторінок довідників — один пункт «Довідники». */
  sidebarLabel?: string;
  /** Пункт активний для всіх адрес з цим префіксом (`/admin/catalog`). */
  activePrefix?: string;
  order: number;
  /** Показувати в нижніх вкладках на телефоні (публічна частина, кабінет). */
  tab?: boolean;
  /** Показувати в навігації шапки (десктоп). */
  header?: boolean;
  keywords?: string[];
}

export interface AppRoute {
  id: string;
  path: string;
  /** Заголовок вкладки браузера й назва в палітрі. */
  title: string;
  /** Одним реченням: що буде на сторінці (заглушки й підказки палітри). */
  description: string;
  layout: LayoutKind;
  /** Хто має доступ. Без ролей — усі. */
  roles?: readonly Role[];
  page: () => Promise<{ default: ComponentType }>;
  nav?: NavMeta;
  /**
   * Рівень вище (id маршруту): куди веде «‹ Назад» у заголовку сторінки. Кожна сторінка, що не є
   * верхнім рівнем свого розділу, має батька — з будь-якої сторінки є очевидний шлях назад.
   */
  parent?: string;
  /** Лише в `npm run dev`. */
  devOnly?: boolean;
  /**
   * Сторінка існує лише тоді, коли сервер має цю можливість (`features` у /api/public/meta): інакше її немає в
   * меню й палітрі, а пряма адреса показує «Такої сторінки немає».
   */
  feature?: RouteFeature;
  /**
   * Що ще підготувати наперед, коли людина збирається перейти сюди (src/app/prefetch.ts), крім коду сторінки:
   * для «Вхід» — модуль і опис сервісу входу.
   */
  warm?: () => void;
  /**
   * Сторінка адмінки читає робочу дату (`?date=`): лише тоді у верхній панелі є «Сьогодні | Завтра» і ‹ дата ›.
   * На довідниках, налаштуваннях чи навантаженні дата нічого не змінює, тож її там немає.
   */
  usesWorkingDate?: boolean;
}

/**
 * Панель диспетчера: ADMIN і DISPATCHER. Системні сторінки (налаштування, Telegram, сповіщення, доступи) теж
 * відкриваються обом, але DISPATCHER бачить їх лише для перегляду (`canManageSystem` у useCurrentUser).
 */
export const OFFICE_ROLES: readonly Role[] = ['ADMIN', 'DISPATCHER'];
/** Кабінет викладача: сам викладач і працівники навчальної частини (свої пари, якщо запис повʼязаний з викладачем). */
export const TEACHER_ROLES: readonly Role[] = ['TEACHER', 'ADMIN', 'DISPATCHER'];

export const ROUTES: readonly AppRoute[] = [
  // ── Публічна частина ──
  {
    id: 'home',
    path: '/',
    title: 'Розклад',
    description: 'Пошук групи, викладача чи аудиторії та розклад останньої переглянутої групи на сьогодні.',
    layout: 'public',
    page: () => import('@/pages/public/HomePage'),
    nav: { label: 'Розклад', icon: CalendarDays, order: 1, tab: true, header: true },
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
    nav: { label: 'Заміни', icon: ArrowLeftRight, order: 2, tab: true, header: true, keywords: ['зміни', 'розпорядження'] },
  },
  {
    id: 'free-rooms',
    path: '/free-rooms',
    title: 'Вільні аудиторії',
    description: 'Аудиторії, вільні на обраній парі дня, за корпусами, з типом і місткістю.',
    layout: 'public',
    page: () => import('@/pages/public/FreeRoomsPage'),
    nav: { label: 'Аудиторії', icon: DoorOpen, order: 3, tab: true, header: true, keywords: ['вільні аудиторії', 'вільна аудиторія', 'кабінет', 'зал'] },
  },
  {
    id: 'bells',
    path: '/bells',
    title: 'Дзвінки',
    description: 'Розклад дзвінків профілю, що діє; сьогоднішній день виділено.',
    layout: 'public',
    page: () => import('@/pages/public/BellsPage'),
    nav: { label: 'Дзвінки', icon: Clock3, order: 4, tab: true, header: true, keywords: ['пари', 'час'] },
  },
  {
    id: 'about',
    parent: 'home',
    path: '/about',
    title: 'Про систему',
    description: 'Що вміє система, як читати розклад і як увійти викладачам.',
    layout: 'public',
    page: () => import('@/pages/public/AboutPage'),
    // у шапці лише основні розділи; «Про систему» — у підвалі й палітрі команд
    nav: { label: 'Про систему', icon: Info, order: 5, keywords: ['довідка', 'як читати'] },
  },
  {
    id: 'privacy',
    parent: 'home',
    path: '/privacy',
    title: 'Політика конфіденційності',
    description: 'Які дані збирає система, навіщо, де вони зберігаються і як їх видалити.',
    layout: 'public',
    page: () => import('@/pages/public/PrivacyPage'),
    nav: { label: 'Конфіденційність', icon: ShieldCheck, order: 6, keywords: ['дані', 'cookies', 'приватність'] },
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

  // ── Кабінет викладача ──
  {
    id: 'me',
    path: '/me',
    title: 'Мій розклад',
    description: 'Мій день і тиждень, заміни на підтвердження, повідомлення про відсутність.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/MyDayPage'),
    nav: { label: 'Мій розклад', icon: CalendarDays, order: 1, tab: true, header: true },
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
    nav: { label: 'Відсутності', icon: CalendarX, order: 2, tab: true, header: true, keywords: ['лікарняний', 'відпустка'] },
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
    nav: { label: 'Побажання', icon: CalendarHeart, order: 3, tab: true, header: true },
  },
  {
    id: 'me-notifications',
    parent: 'me',
    path: '/me/notifications',
    title: 'Сповіщення',
    description: 'Які листи про мої заміни приходять на корпоративну пошту; адреса й тестовий лист.',
    layout: 'teacher',
    roles: TEACHER_ROLES,
    page: () => import('@/pages/teacher/MyNotificationsPage'),
    nav: { label: 'Сповіщення', icon: Bell, order: 4, tab: true, header: true, keywords: ['пошта', 'e-mail', 'листи'] },
  },

  // ── Панель диспетчера ──
  {
    id: 'admin',
    usesWorkingDate: true,
    path: '/admin',
    title: 'Сьогодні',
    description: 'Сьогодні й завтра: відсутності, непокриті пари, підтвердження, чернетка розпорядження.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/DashboardPage'),
    nav: { label: 'Сьогодні', icon: LayoutDashboard, section: 'Щодня', order: 1, keywords: ['панель диспетчера', 'диспетчер'] },
  },
  {
    id: 'admin-changes',
    usesWorkingDate: true,
    parent: 'admin',
    path: '/admin/changes',
    title: 'Заміни',
    description: 'Відсутності → зачеплені пари → варіанти з оцінками → підтвердження викладачів.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/ChangesPage'),
    nav: { label: 'Заміни', icon: ArrowLeftRight, section: 'Щодня', order: 2, keywords: ['відсутність', 'кандидати'] },
  },
  {
    id: 'admin-orders',
    usesWorkingDate: true,
    parent: 'admin',
    path: '/admin/orders',
    title: 'Розпорядження',
    description: 'Чернетки за датами, перегляд у форматі коледжу, публікація, виправлення, архів.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/OrdersPage'),
    nav: { label: 'Розпорядження', icon: FileText, section: 'Щодня', order: 3, keywords: ['наказ', 'публікація'] },
  },
  {
    id: 'admin-timetable',
    parent: 'admin',
    path: '/admin/timetable',
    title: 'Базовий розклад',
    description: 'Редактор сітки з перетягуванням, конфлікти, версії, порівняння, публікація.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/TimetablePage'),
    nav: { label: 'Розклад', icon: Table2, section: 'Щодня', order: 4, keywords: ['базовий розклад', 'версія', 'сітка'] },
  },
  {
    id: 'admin-generation',
    parent: 'admin',
    path: '/admin/generation',
    title: 'Генератор розкладу',
    description: 'Параметри, хід розвʼязання наживо, метрики «було / стало», застосування як чернетки.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/GenerationPage'),
    nav: { label: 'Генерація', icon: Wand, section: 'Планування', order: 7, keywords: ['генератор', 'timefold', 'оптимізація'] },
  },
  {
    id: 'admin-load',
    parent: 'admin',
    path: '/admin/load',
    title: 'Навантаження',
    description: 'Години на тиждень за групами й дисциплінами з тижневим шаблоном.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/LoadPage'),
    nav: { label: 'Навантаження', icon: Layers, section: 'Планування', order: 5 },
  },
  {
    id: 'admin-accounting',
    parent: 'admin',
    path: '/admin/accounting',
    title: 'Облік годин',
    description: 'План, факт, прогноз; «вичитано» з діями в один клік; статистика замін викладачів.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/AccountingPage'),
    nav: { label: 'Облік годин', icon: Calculator, section: 'Планування', order: 6, keywords: ['вичитано', 'план', 'факт'] },
  },
  {
    id: 'admin-import',
    parent: 'admin',
    path: '/admin/import',
    title: 'Імпорт',
    description: 'Завантаження Excel, DOCX, PDF і фото; перевірка чернетки; зіставлення назв; застосування.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/ImportPage'),
    nav: { label: 'Імпорт', icon: Upload, section: 'Планування', order: 8, keywords: ['excel', 'файл'] },
  },
  {
    id: 'admin-catalog-groups',
    parent: 'admin',
    path: '/admin/catalog/groups',
    title: 'Групи',
    description: 'Групи й підгрупи: пошук, фільтр, сортування, форма.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/catalog/GroupsPage'),
    nav: {
      label: 'Групи',
      icon: Users,
      section: 'Планування',
      order: 10,
      sidebarLabel: 'Довідники',
      activePrefix: '/admin/catalog',
      keywords: ['каталог', 'довідники'],
    },
  },
  {
    id: 'admin-catalog-teachers',
    parent: 'admin',
    path: '/admin/catalog/teachers',
    title: 'Викладачі',
    description: 'Викладачі, псевдоніми, дисципліни, пошта для доступу.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/catalog/TeachersPage'),
    nav: { label: 'Викладачі', icon: UserRound, section: 'Планування', order: 11, sidebar: false, keywords: ['каталог', 'запрошення'] },
  },
  {
    id: 'admin-catalog-rooms',
    parent: 'admin',
    path: '/admin/catalog/rooms',
    title: 'Аудиторії',
    description: 'Аудиторії й корпуси: тип, місткість, одночасні заняття.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/catalog/RoomsPage'),
    nav: { label: 'Аудиторії', icon: DoorOpen, section: 'Планування', order: 12, sidebar: false, keywords: ['каталог'] },
  },
  {
    id: 'admin-catalog-disciplines',
    parent: 'admin',
    path: '/admin/catalog/disciplines',
    title: 'Дисципліни',
    description: 'Дисципліни з короткими назвами, псевдонімами й кольором лінії.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/catalog/DisciplinesPage'),
    nav: { label: 'Дисципліни', icon: BookOpen, section: 'Планування', order: 13, sidebar: false, keywords: ['каталог', 'псевдоніми'] },
  },
  {
    id: 'admin-catalog-structure',
    parent: 'admin',
    path: '/admin/catalog/structure',
    title: 'Структура коледжу',
    description: 'Відділення, спеціальності, циклові комісії, корпуси.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/catalog/StructurePage'),
    nav: {
      label: 'Структура',
      icon: Building,
      section: 'Планування',
      order: 14,
      sidebar: false,
      keywords: ['відділення', 'спеціальності', 'комісії'],
    },
  },
  {
    id: 'admin-calendar',
    parent: 'admin',
    path: '/admin/calendar',
    title: 'Календар',
    description: 'Семестри, чисельник/знаменник, профілі дзвінків, канікули, практика, режими навчання.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/CalendarPage'),
    nav: { label: 'Календар', icon: CalendarCog, section: 'Планування', order: 9, keywords: ['семестр', 'дзвінки', 'канікули'] },
  },
  {
    id: 'admin-period-kinds',
    parent: 'admin-calendar',
    path: '/admin/period-kinds',
    title: 'Види періодів',
    description: 'Коди графіка освітнього процесу (К, НП, НС, ЗУ…): назва, колір і що період робить із парами.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/PeriodKindsPage'),
    nav: {
      label: 'Види періодів',
      icon: Tags,
      section: 'Планування',
      order: 9.5,
      keywords: ['графік', 'практика', 'нс', 'канікули', 'сесія', 'ефект'],
    },
  },
  {
    id: 'admin-telegram',
    parent: 'admin',
    path: '/admin/telegram',
    title: 'Telegram',
    description: 'Стан бота, привʼязані чати, коди привʼязки, журнал розсилок.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/TelegramPage'),
    // бот вимкнений (курсова) — сторінки немає: ні в меню й палітрі, ні за прямою адресою
    feature: 'telegram',
    nav: { label: 'Telegram', icon: Send, section: 'Система', order: 16, keywords: ['телеграм', 'бот', 'розсилка'] },
  },
  {
    id: 'admin-notifications',
    parent: 'admin',
    path: '/admin/notifications',
    title: 'Сповіщення',
    description: 'Листи на пошту: стан поштового сервера, мої листи диспетчера, журнал листів.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/NotificationsPage'),
    nav: { label: 'Сповіщення', icon: Bell, section: 'Система', order: 16.5, keywords: ['пошта', 'e-mail', 'листи', 'mailpit'] },
  },
  {
    id: 'admin-settings',
    parent: 'admin',
    path: '/admin/settings',
    title: 'Налаштування',
    description: 'Режим погодження, підписант, нумерація, модель ШІ й бюджет, видимість, години на пару.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/SettingsPage'),
    nav: { label: 'Налаштування', icon: Settings, section: 'Система', order: 15, keywords: ['настройки', 'параметри'] },
  },
  {
    id: 'admin-access',
    parent: 'admin',
    path: '/admin/access',
    title: 'Доступи',
    description: 'Хто може увійти: адміністратори й викладачі, вхід через Google, посилання для пароля.',
    layout: 'admin',
    roles: OFFICE_ROLES,
    page: () => import('@/pages/admin/AccessPage'),
    nav: { label: 'Доступи', icon: KeyRound, section: 'Система', order: 17, keywords: ['доступ', 'користувачі', 'ролі', 'облікові записи', 'google', 'пароль'] },
  },

];

/**
 * Сторінка компонентів існує лише в `npm run dev`: у production-збірці `import.meta.env.DEV` — false,
 * і динамічний імпорт разом з усім кодом сторінки вирізається.
 */
const DEV_ROUTES: readonly AppRoute[] = import.meta.env.DEV
  ? [
      {
        id: 'kitchen-sink',
        path: '/dev/kitchen-sink',
        title: 'Компоненти',
        description: 'Усі компоненти дизайн-системи в обох темах.',
        layout: 'public',
        page: () => import('@/pages/dev/KitchenSinkPage'),
        devOnly: true,
      },
    ]
  : [];

/** Маршрути, доступні в поточній збірці (dev-сторінки — лише в `npm run dev`). */
export const ACTIVE_ROUTES: readonly AppRoute[] = [...ROUTES, ...DEV_ROUTES];

export function routesFor(layout: LayoutKind): AppRoute[] {
  return ACTIVE_ROUTES.filter((route) => route.layout === layout);
}

export function navFor(layout: LayoutKind): Array<AppRoute & { nav: NavMeta }> {
  return ACTIVE_ROUTES.filter((route): route is AppRoute & { nav: NavMeta } => route.layout === layout && route.nav !== undefined).sort(
    (a, b) => a.nav.order - b.nav.order,
  );
}

/** Чи є маршрут на цьому сервері: без `feature` — завжди. */
export function routeAvailable(route: AppRoute, features: RouteFeatures): boolean {
  return !route.feature || features[route.feature];
}

export function routeById(id: string): AppRoute | undefined {
  return ACTIVE_ROUTES.find((route) => route.id === id);
}

/** Рівень вище для сторінки: маршрут-батько або нічого (верхній рівень розділу). */
export function parentRoute(id: string | undefined): AppRoute | undefined {
  const parent = id ? routeById(id)?.parent : undefined;
  return parent ? routeById(parent) : undefined;
}

/** Підпис кроку «назад»: як у меню, а для головної — «Розклад». */
export function backLabel(route: AppRoute): string {
  return route.nav?.label ?? route.title;
}

/** Шлях до розкладу групи/викладача/аудиторії. */
export const paths = {
  group: (code: string) => `/g/${encodeURIComponent(code)}`,
  teacher: (id: string) => `/t/${encodeURIComponent(id)}`,
  room: (id: string) => `/r/${encodeURIComponent(id)}`,
  login: (returnTo?: string) => (returnTo ? `/login?returnTo=${encodeURIComponent(returnTo)}` : '/login'),
} as const;
