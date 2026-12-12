/**
 * Типи реєстру маршрутів і правила видимості навігації. Окремий модуль без імпорту файлів маршрутів:
 * `*.routes.ts` імпортують звідси типи й константи ролей, а `index.ts` збирає самі файли — так немає
 * циклу імпортів (index → файл маршрутів → index).
 */
import type { LucideIcon } from 'lucide-react';
import type { ComponentType } from 'react';
import type { MeDto, Role, Uuid } from '@/api/types';

export type LayoutKind = 'public' | 'teacher' | 'student' | 'admin' | 'bare';

/** Можливості сервера, від яких залежить маршрут (`features` у /api/public/meta). */
export type RouteFeature = 'telegram';
export type RouteFeatures = Readonly<Record<RouteFeature, boolean>>;

/** Розділи бічної панелі адмінки. */
export type NavSection = 'Щодня' | 'Планування' | 'Система';

/**
 * `/api/me` разом із розширеннями модулів (`UserProfile.extensions`, ROADMAP §5.2): поля зʼявляються, лише
 * коли їх додає модуль ядра, тож усі необовʼязкові. `curatedGroups` — групи, де людина куратор (похідна роль).
 */
export interface MeProfile extends MeDto {
  extensions?: {
    /**
     * `subgroups` — сьогоднішні призначення в семестрі: `disciplineId: null` — поділ за замовчуванням (першим),
     * інакше поділ для дисципліни (`StudentProfileContributor.StudentSubgroup`).
     */
    student?: { id: Uuid; groupId: Uuid; groupCode: string; subgroups: Array<{ disciplineId: Uuid | null; number: number }> };
    curatedGroups?: Array<{ id: Uuid; code: string }>;
    [key: string]: unknown;
  };
}

/** Хто дивиться навігацію: ролі з токена і, коли вже завантажено, профіль `/api/me`. */
export interface NavContext {
  roles: readonly Role[];
  me?: MeProfile | null;
}

export interface NavMeta {
  /** Підпис у меню (може бути коротшим за заголовок сторінки). */
  label: string;
  icon: LucideIcon;
  /**
   * Розділ бічної панелі адмінки: щоденні інструменти вгорі, далі групи, що згортаються (стан запамʼятовується):
   * «Планування» — навантаження, календар, довідники; «Система» — налаштування, ШІ, сповіщення, доступи.
   */
  section?: NavSection;
  /** Показувати в бічній панелі адмінки (за замовчуванням так). Палітра команд бачить усі пункти. */
  sidebar?: boolean;
  /** Інший підпис у бічній панелі: кілька сторінок довідників — один пункт «Довідники». */
  sidebarLabel?: string;
  /** Коротший підпис на самій нижній вкладці (≈ 90 px на 360 px), коли `label` туди не вміщається. */
  tabLabel?: string;
  /** Пункт активний для всіх адрес з цим префіксом (`/admin/catalog`). */
  activePrefix?: string;
  order: number;
  /**
   * Місце в нижніх вкладках на телефоні: `primary` — окрема вкладка, `more` — пункт меню «Ще».
   * Без значення сторінки в нижніх вкладках немає.
   */
  tab?: 'primary' | 'more';
  /** Показувати в навігації шапки (десктоп). */
  header?: boolean;
  /** Пункт меню лише для цих ролей (сама сторінка захищена `AppRoute.roles` і сервером). Без ролей — усім. */
  roles?: readonly Role[];
  /**
   * Додаткова умова за профілем, наприклад «куратор» через `extensions.curatedGroups` (DEC-05).
   * Поки профіль не завантажено, пункт схований: краще зʼявитися на мить пізніше, ніж блимнути зайвим.
   */
  when?: (me: MeProfile) => boolean;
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

export type NavRoute = AppRoute & { nav: NavMeta };

/**
 * Файл `src/app/routes/<area>.routes.ts`: `rank` задає порядок файлів у реєстрі (менший — раніше),
 * `routes` — маршрути розділу. Один розділ = один файл; чужі файли розділів не редагуються (ROADMAP §4.1).
 */
export interface RouteModule {
  rank: number;
  routes: readonly AppRoute[];
}

export const TEACHER_ROLES: readonly Role[] = ['TEACHER', 'ADMIN'];
export const ADMIN_ROLES: readonly Role[] = ['ADMIN'];
export const STUDENT_ROLES: readonly Role[] = ['STUDENT'];

/**
 * Чи бачить людина пункт навігації: доступ до сторінки (`roles` маршруту), ролі пункту (`nav.roles`)
 * і умова за профілем (`nav.when`).
 */
export function isNavVisible(route: AppRoute, ctx: NavContext): boolean {
  const allowed = (roles: readonly Role[] | undefined) => !roles || roles.some((role) => ctx.roles.includes(role));
  if (!allowed(route.roles) || !allowed(route.nav?.roles)) return false;
  const when = route.nav?.when;
  if (!when) return true;
  return ctx.me ? when(ctx.me) : false;
}
