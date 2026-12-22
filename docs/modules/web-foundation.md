# Модуль web-foundation — основа SPA «Розклад ВТФК»

Каркас вебзастосунку в `web/`: дизайн-система, макети, реєстр маршрутів, авторизація, API-шар, стан,
утиліти, детектор «AI slop», Docker. Сторінки живуть у `src/pages/` і не чіпають роутер і спільні компоненти.

## Запуск і перевірки

```bash
cd web
npm install
npm run dev          # http://localhost:5180 (strictPort), /api → http://localhost:8080
npm run build        # tsc -b && vite build
npm run lint         # eslint (typed) + scripts/slop-check.mjs
npm test             # vitest: unit + компоненти + скрипти
npm run e2e          # playwright (desktop 1440 + mobile 360); браузер: npx playwright install chromium
                     # або PW_CHROMIUM_PATH=…/chrome.exe npm run e2e на вже встановленому Chromium
```

Сторінка всіх компонентів (лише dev): **http://localhost:5180/dev/kitchen-sink** — обидві теми, «час демо»,
стани клітинок, тиждень, день, таблиця, шари.

Без сервісу входу адмінку й кабінет можна дивитися з фіктивним користувачем: `web/.env.development.local` з
`VITE_DEV_AUTH_ROLES=ADMIN,TEACHER` (лише `npm run dev`; у production-збірці гілка вирізається). Без бекенду
запити повертають 502 — сторінки мають показувати `ErrorState`, а не падати.

Змінні (`import.meta.env`, див. `web/.env.example`): `VITE_API_BASE` (`/api`), `VITE_OIDC_AUTHORITY`
(порожньо — `${origin}/auth`; `npm run dev` бере `http://localhost:8088/auth` з `web/.env.development`),
`VITE_OIDC_CLIENT_ID` (`rozklad-web`), `VITE_OIDC_SCOPE`,
`VITE_TELEGRAM_BOT_URL`, `VITE_DEV_API_TARGET`, `VITE_DEV_AUTH_ROLES`, `VITE_QUERY_DEVTOOLS=1`.

Docker: `docker build -t rozklad-web web/` → nginx (непривілейований) на 8080 (у compose — 8088): SPA-fallback, `/api` → `gateway:8080`
без буферизації (SSE), gzip, `/assets` кешуються назавжди, `index.html` — ні, `/healthz`, CSP із хешем вбудованого
скрипту теми (тест `scripts/csp-hash.test.mjs` стежить, щоб хеш збігався з `index.html`).

## Структура

```
web/
├── DESIGN.md, PRODUCT.md          дизайн-система (токени + правила) і продуктова правда
├── index.html                     lang="uk", скрипт теми до першого кадру
├── nginx.conf, Dockerfile
├── scripts/slop-check.mjs         детектор шаблонного дизайну (у npm run lint)
├── e2e/                           Playwright
└── src/
    ├── app/routes.ts              РЕЄСТР МАРШРУТІВ (UI.md §1) + навігація + paths
    ├── app/router.tsx, App.tsx    дерево маршрутів, провайдери
    ├── layouts/                   RootLayout, PublicLayout, TeacherLayout, AdminLayout
    ├── auth/                      UserManager (PKCE), useCurrentUser, RoleGate, postLogin
    ├── api/                       client, errors, types/ (DTO за доменами), queryKeys, … і хуки областей
    ├── stores/                    тема, бічна панель, робоча дата, вибране, палітра, скорочення, confirm
    ├── hooks/                     useNow, useHotkeys, useWorkingDate, useResolvedTheme, useDebouncedValue
    ├── lib/                       date (Київ), labels, search, bells, schedule, discipline-color, sort, cn…
    ├── components/ui/             базові компоненти (barrel: '@/components/ui')
    ├── components/schedule/       LessonCell, LessonDetails, DayList, DayColumn, WeekGrid, NowIndicator
    ├── components/shell/          шапка, бічна панель, палітра команд, довідка «?», меню користувача…
    ├── pages/                     сторінки, auth/, system/, dev/
    └── styles/                    theme.css (токени), lines.css, base.css, motion.css
```

## Як додати або наповнити сторінку

1. Новий маршрут (якщо справді потрібен) — один запис у `ROUTES`: `id`, `path`, `title`, `description`,
   `layout` (`public | teacher | admin | bare`), `roles`, `page: () => import(...)`, за потреби `nav`.
   Бічна панель, нижні вкладки, палітра й заголовок вкладки підхоплять його самі. Сторінка, що існує лише з
   можливістю сервера (`features` у `/api/public/meta`, зараз — `telegram`), має `feature: 'telegram'`: без неї її
   немає в бічній панелі й палітрі (`routeAvailable`, `useRouteFeatures`), а пряма адреса показує «Такої сторінки
   немає» (`app/FeatureGate.tsx`). Чи працює бот, у компонентах — `useTelegramEnabled()` з `api/meta.ts`.
2. Каркас сторінки: `PageHeader` (єдиний h1) → `Section`/`Panel` → вміст. Параметри — `useParams()`,
   робоча дата адмінки — `useWorkingDate()` (синхронізована з `?date=`), стан подання — у query-параметрах.
3. Дані — хуки з `src/api/<область>.ts` (правила — `web/src/api/README.md`). Стани: `Skeleton`/`LoadingRegion`
   під час завантаження, `ErrorState` з `onRetry` (лише `isLoadingError`: коли дані вже є, вони лишаються, а про збій
   оновлення каже `StaleNote`), `EmptyState` з поясненням і дією.
4. Дії сторінки в палітрі: `useRegisterCommands([...])`; клавіші: `useHotkeys([{ keys, handler, description,
   group }])` — описані з'являються в довідці «?». На публічних сторінках розкладу запамʼятовуйте ціль:
   `useFavoritesStore.getState().rememberView({ type, id, label, url })` (головна відкриває останню групу).
5. Підтвердження небезпечних дій: `await confirm({ title, objectName, tone: 'danger' })`; результат —
   `notify.success(...)`, оптимістичні правки — `notify.undo(...)`.
6. Перед здачею: `npm run build && npm run lint && npm test`, і огляд сторінки на 360 та 1440 px в обох темах.

## Каталог компонентів

**Базові (`@/components/ui`):** `Button` (primary/secondary/ghost/danger/danger-ghost/shell/link, `loading`,
`asChild`), `IconButton` (обовʼязковий `label` → підказка + aria-label, `shortcut`), `Input` (`iconStart`,
`endSlot`), `NumberInput`, `Textarea`, `Select`, `Combobox` (нечіткий пошук, віддалений режим), `Checkbox`
(+ indeterminate), `Switch`, `RadioGroup`, `SegmentedControl`, `Field` (+ `useFieldControl`), `Dialog`,
`ConfirmDialog` + `confirm()`, `Drawer` (vaul), `Popover`, `HoverCard`, `HoverDetails` (наведення + клавіатура),
`Tooltip`, `Tabs`, `Badge`, `Chip`, `Plate` (табличка коду), `Panel`, `Section`, `DataTable` (сортування, липка
шапка, стани, пагінація, `RowActions`), `Pagination`, `Skeleton`/`SkeletonText`/`LoadingRegion`, `EmptyState`,
`ErrorState`, `ToasterHost` + `notify` (success/info/warning/error/undo/promise; sonner довантажується на перше
сповіщення, ранні стоять у черзі), `Kbd`/`KbdCombo`, `Avatar`,
`Spinner`, `DateNav` (‹ сьогодні › + календар, ←/→/T), `ParityBadge`/`ParityMark`, `StatusDot`,
`PageHeader`, `Breadcrumbs`.

**Розклад (`@/components/schedule`):** `LessonCell` (стани REGULAR/SUBSTITUTED/CANCELLED/ADDITIONAL/MOVED/
ROOM_CHANGED/BLOCK, підгрупа, онлайн, колір лінії дисципліни, картка деталей), `LessonDetails`, `DayList`
(телефон, лінія маршруту), `DayColumn` (день колонкою), `WeekGrid` (таблиця тижня, липка шапка, час пʼятниці),
`NowIndicator` (`strip` — лінія з зупинками й відліком, `inline` — рядок). Перспектива `group | teacher | room`
визначає, що писати в клітинці.

**Оболонка (`components/shell`):** `PublicHeader`, `PublicFooter`, `BottomTabBar`, `AdminSidebar`, `AdminTopBar`,
`WorkingDateSwitcher`, `CommandPalette` (+ `CommandPaletteHost`, лінива), `ShortcutsDialog` (+ `ShortcutsHost`, лінива),
`UserMenu` (гостю — «Увійти», меню `UserMenuSignedIn` — лише тому, хто увійшов), `ThemeMenu` (Radix-меню — на першу взаємодію),
`ThemeToggle`, `ThemeController`, `LiveStatus`, `SearchTrigger`, `SkipLink`, `NavigationProgress`, `Wordmark`.

## Дизайн-правила

Єдине джерело — `web/DESIGN.md` (напрям «Повітря»: Manrope + Geologica, лише семантичні утиліти, палітру
Tailwind вимкнено й ловить детектор, тіні лише на плаваючих шарах, темна тема через `light-dark()`). Шкали
розмірів, радіусів і руху — там і в `src/styles/theme.css`.

## Рішення (без живого обговорення — субагент)

- **Напрям дизайну** — «Повітря» з живим часом (round 8), див. `web/DESIGN.md`; шрифти Manrope + Geologica (повна
  українська кирилиця). Продуктова правда — `web/PRODUCT.md` (позначені `inferred` факти — висновки з документів,
  не підтверджені відповіді).
- **Токени по просторах імен Tailwind 4** (`--background-color-*`, `--text-color-*`, `--border-color-*`):
  утиліта сама обмежує роль (фон не потрапить у текст).
- **Деталі заняття** — `HoverDetails` (Popover): наведення мишею + Enter/тап; Radix HoverCard недоступний з клавіатури.
- **Тиждень** — справжня `<table>` (семантика для читачів екрана), день на телефоні — список з лінією.
- **Тихе оновлення токена** — прихований iframe `/login/silent.html` з `prompt=none` на сесії сервісу входу;
  refresh token SPA не отримує. Токен у `sessionStorage`. Ролі — з поля `roles` access-токена (лише для
  інтерфейсу, перевіряє сервер).
- **Ролі й ворота.** `ADMIN` — усе; `DISPATCHER` — щоденна робота й планування, системні сторінки лише для
  перегляду; `TEACHER` — кабінет. Обліковий запис може мати кілька ролей (диспетчер, що викладає: `TEACHER` +
  `DISPATCHER`). `useCurrentUser` дає `isAdmin` (суворо ADMIN), `isDispatcher`, `isOffice` (ADMIN чи DISPATCHER: панель,
  «персонал» для архіву, пункти меню) і `canManageSystem` (лише ADMIN). Ворота: панель `/admin/**` — `OFFICE_ROLES`,
  кабінет `/me/**` — `TEACHER_ROLES` (з `app/routes.ts`, той самий список у `RoleGate` у `router.tsx` і в
  `canAccessPath`). Після входу ADMIN чи DISPATCHER іде в `/admin`, TEACHER — у `/me`. Підпис ролі в меню:
  «Адміністратор», «Диспетчер», «Викладач».
- **Системні сторінки для диспетчера** (`/admin/settings`, `/admin/telegram`, `/admin/access`) відкриваються з
  рядком `components/admin/ReadOnlyNote` («Лише перегляд: змінювати може адміністратор.») і без керувань зміни:
  замість форми налаштувань — `SettingsView`: ті самі розділи, значення звичайним текстом, без полів і збереження
  (не вимкнені поля, а їх відсутність — рішення власника); без коду привʼязки, тестового повідомлення,
  відвʼязування й перемикача ранкового розкладу в Telegram, без «Надати доступ» і дій у рядках «Доступів». Умова —
  `!canManageSystem` (закрито за замовчуванням: невідомий користувач теж бачить лише перегляд). Сервер однаково
  відповідає 403 на зміну. «Сповіщення» — свої листи диспетчер змінює сам (`/notify/email/me`), журнал і поштовий
  сервер і так лише для читання.
- **`/login`** одразу веде на сторінку сервісу входу `/auth/login`; якщо він недоступний — пояснення і
  «Спробувати ще раз». Повернення — на `/login/callback`.
- **«Вийти»** діє на всі вкладки того самого облікового запису (`auth/otherTabs.ts`): вкладка, що повернулася із сервісу
  входу, каже `sub` у BroadcastChannel `rozklad.session`, решта прибирає те саме, що й звичайний вихід, і далі поводиться
  як із завершеною сесією (захищена сторінка веде на вхід). Скасований вихід нічого не надсилає.
- **Макети кабінету й адмінки** вантажаться ліниво; палітра команд — при першому відкритті. Основний JS
  публічної частини ≈ 123 КБ gzip.
- **SSE** — одне зʼєднання на вкладку в макетах адмінки/кабінету; сторінки підписуються `useServerEvent`.

## Відхилення й припущення щодо контрактів

- Поля, яких CONTRACTS.md не описує (CRUD каталогу, `perGroup` у метриках, `alerts`, `suggestion`, журнал
  доставок, відповідь на редагування чернетки, `bestScore`), типізовано за DOMAIN.md і позначено `@inferred`.
- `ChangeView.from/to` трактовано як текстовий знімок (як рядки розпорядження), бо контракт не уточнює тип.
- `PublicMetaDto.semester` типізовано як обовʼязковий (як у контракті); якщо бекенд поверне `null` поза
  семестром — тип треба послабити і записати в `docs/CHANGELOG-CONTRACTS.md`.

## Відомі прогалини

- CSP у `nginx.conf`: вхід на тому ж походженні (`connect-src 'self'`, `form-action 'self'`), `/auth/` nginx
  проксіює на сервіс `auth`. Резолвер nginx `127.0.0.11` працює в мережі docker compose, не в `docker run`
  за замовчуванням.
