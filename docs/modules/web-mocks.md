# Модуль web-mocks — мок-API SPA (MSW)

Мета: агенти сторінок і розробник працюють з інтерфейсом без бекенду, сервісу входу і Docker, на даних із
реального розкладу коледжу. Код — `web/src/mocks/`, інструкція для розробника — `web/src/mocks/README.md`.

## Відповідальність

- Інфраструктура MSW 2: Service Worker у браузері (`npm run dev:mock`, e2e) і `msw/node` у Vitest.
- Збирання обробників з `src/mocks/handlers/*.ts` (одна область — один файл, експорт `handlers`).
- Спільні інструменти: ProblemDetail як у бекенді, затримка і симуляція збоїв, сховища стану, потік SSE,
  детерміновані UUID.
- Базовий набір даних (`src/mocks/fixtures/`): 56 груп, 107 викладачів, 128 дисциплін, 45 аудиторій,
  1077 занять шаблону з `seed/schedule-2025-26.xlsx`, календар I семестру 2026/2027, генератор ScheduleDto.
- Ендпоінти — усі області CONTRACTS.md, по файлу на область у `handlers/`.

## Рішення

- **Моки лише в dev.** `main.tsx` запускає MSW до першого рендеру, якщо `import.meta.env.DEV && VITE_USE_MOCKS === '1'`;
  у production-збірці умова стає `false` і код MSW з даними вирізається (перевірено: у `dist` немає ні MSW,
  ні прізвищ із фікстур). Плагін `rozklad:drop-mock-service-worker` у `vite.config.ts` прибирає
  `mockServiceWorker.js` з `dist`, тож у nginx-образ і майбутній кеш PWA він не потрапляє.
  Збій запуску MSW не ховається: замість застосунку — повідомлення, бо інакше запити мовчки пішли б на справжній API.
- **Режим `mock` Vite** (`npm run dev:mock` = `vite --mode mock`) читає `web/.env.mock` без секретів, тому файл
  у git (виняток у `web/.gitignore`, корінь ховає всі `.env.*`).
- **Фіктивний користувач — той самий механізм `VITE_DEV_AUTH_ROLES`.** У мок-режимі ролі можна змінити у
  вкладці через `sessionStorage['rozklad.mockRoles']` (`''` — гість); з реальним бекендом сховище не читається
  (`src/auth/roles.ts → devRoles`, одне значення на вкладку — `src/auth/devUser.ts`). Диспетчер — `'DISPATCHER'`, диспетчер,
  що викладає, — `'DISPATCHER,TEACHER'`. Для диспетчера `GET /api/me` віддає його ролі, а без `TEACHER` — `teacher: null`
  (решта сесій отримують демо-викладача Кренціна, як раніше). Зміни «Доступів» (`POST/PATCH /admin/access…`, revoke,
  restore, Google, посилання для пароля), `PUT /admin/settings`, а в Telegram — відвʼязування, перемикач ранкового
  розкладу, тестове повідомлення й код привʼязки не для себе-викладача з ролями в сховищі без `ADMIN` — 403, як у core
  й notification (`adminOnly` у `src/mocks/session-roles.ts`); без ролей у сховищі — дозволено. У демо є диспетчерка «О. В. Ярош» (`DISPATCHER`);
  правило «останній адміністратор» рахує лише `ADMIN`. Макети адмінки й кабінету в
  мок-режимі відкривають SSE і для фіктивного користувача (`MOCK_API` у `src/api/client.ts`): потік подій дає мок.
  Фіктивний персонал (ADMIN/DISPATCHER/TEACHER) ще й шле `Authorization: Bearer mock-dev-staff`, бо справжнього токена немає,
  а мок має відрізнити його від гостя.
- **Telegram-бот мока типово вимкнений, як у курсовій** (`src/mocks/features.ts`). `GET /api/public/meta` віддає
  `features: { telegram: false }`; `/notify/bot` — `enabled: false`; коди привʼязки й `PATCH /notify/bindings/{id}` —
  409 `TELEGRAM_DISABLED`, `/notify/test` — 503; публікація й прохання нічого не пишуть у журнал доставок; листи —
  набір і типові значення без бота (розпорядження й відсутності увімкнені, `TEACHER_NO_EMAIL` замість
  `TEACHER_UNREACHABLE` і без `SECURITY_TELEGRAM_RELINKED`). `GET /notify/email/reach` каже, що лист дійде до
  кожного, крім викладача з відкликаним доступом (`NO_ACCOUNT`) і Кренціна, коли він вимкнув ці листи (`OPTED_OUT`). Увімкнути бота: у тестах `setMockTelegram(true)`
  (скидається після кожного тесту), у браузері й e2e — `sessionStorage['rozklad.mockBot'] = 'on'` і перезавантаження.
  Окремий ключ `rozklad.mockTelegram = 'manual'` вимикає самочинні відповіді викладачів (без бота вони «приходять» з
  кабінету від будь-кого, з ботом — лише від викладачів із привʼязаним чатом).
- **Архів лише для персоналу.** `GET /api/public/meta` віддає `publicHistoryFrom` — «сьогодні» мок-сервера (з
  переведеним часом стенда) мінус `changesHistoryDays` з `handlers/settings.ts` (типово 7, 0..365). Запит без
  `Authorization: Bearer …` (гість) до давніших замін, розкладу з `from` раніше за понеділок тижня межі чи файлів
  давнього розпорядження отримує 404 `urn:rozklad:problem:history-not-public` з `publicHistoryFrom` у тілі, як core і
  notification (`historyNotPublic`, `isStaffRequest`, `mockPublicHistoryFrom` у `handlers/meta.ts`); ICS гостя
  починається з того ж понеділка. Підпис і роль токена мок не перевіряє — лише наявність. У тестах обробника
  персонал — `headers: { Authorization: 'Bearer …' }`, у e2e — `loginWithMockRoles(page, 'TEACHER')`.
- **E2E завжди з моками і гостем.** `playwright.config.ts` стартує власний `vite` з `VITE_USE_MOCKS=1`,
  `VITE_DEV_AUTH_ROLES=''` (змінні процесу важливіші за локальні `.env*`) на `PW_PORT`; `reuseExistingServer: false`,
  бо чужий dev-сервер на тому ж порту (без моків або з ролями) дав би хибні результати. Ролі в тесті —
  `loginWithMockRoles(page, 'ADMIN')` з `web/e2e/support/mock-auth.ts`; диспетчер (`e2e/dispatcher.spec.ts`) пише
  `rozklad.mockRoles` сам, бо помічник поки знає лише ADMIN і TEACHER.
- **Незмоковані запити:** у браузері — `bypass` (йдуть на проксі як є), у Vitest — `error`, щоб тест не ходив
  у мережу тихо.
- **Затримка і збої — одна прослойка** `controlHandler` перед обробниками областей (лише в браузері):
  `real` затримка (100–400 мс) або `VITE_MOCK_DELAY`/`?mockDelay=`; `?mockError=<400–599|network>` і
  `&mockErrorPath=` в адресі сторінки чи запиту. Хибне значення прапорця — помилка, а не тиша.
- **Стан областей — у сховищах** `createMockStore`/`createMockCollection`, які скидаються після кожного тесту
  (`src/test/setup.ts`) і через `window.__rozkladMocks.reset()`. У браузері стан живе до перезавантаження.
- **Помилки як у core:** `type` `urn:rozklad:problem:<slug>` (slug-и з `ProblemTypes`), українські `title`/`detail`,
  `requestId` у тілі й заголовку `X-Request-Id`, `errors[]` за полем, `conflicts[]`, `code` для 422.
  Обробник може кинути таку відповідь (`throw notFound(...)`) — MSW підтримує це офіційно; правило ESLint
  `only-throw-error` для `src/mocks` дозволяє кидати `Response`.
- **Дані — без вигадок.** Таблицю розбирає `web/scripts/mocks/extract_timetable.py` за правилами DOMAIN §10–11
  (обʼєднані клітинки, чисельник/знаменник, підгрупи «/» і «(п)», прізвище в клітинці дисципліни); виправлено
  одруківки DOMAIN §10 і ще дві очевидні («Вернигорв», «Шидлорвська»). Повні назви — лише відомих абревіатур і
  спеціальності КІ; решта — абревіатура з `needsReview: true`. Місткість, корпус, циклова комісія, розмір групи,
  ім'я викладача — `null`; `lessonKind` — `MIXED` (у таблиці не вказано). Ініціали куратора підтягуються до
  прізвища в заняттях, якщо однофамільців немає; «Харченко» без ініціалів розвʼязується за дисципліною.
- **Генератор розкладу** матеріалізує шаблон за DOMAIN §6: парність (19.10.2026 — 8 тиждень, знаменник),
  період з ефектом DAY_OFF чи SUSPEND (практика, НС) прибирає пари групи, ONLINE ставить `online`, дні поза
  семестром — `studyDay: false`. `DayDto.practices` — усі SUSPEND-періоди дня з `kind` і `room` (для групи порожньо,
  якщо день для неї вихідний); `note` — назви вихідних і SUSPEND, потім ONLINE, потім INFO. Періоди зі сховища
  календаря (`options.periods`) знімають пари в публічному розкладі; інші області без них беруть фікстури.
  Зміни накладаються через `overlay(date, lessons)` на всі заняття дати, тож заміну видно групі й обом викладачам.
  id занять детерміновані (`mockId`), тож посилання й кеш стабільні між перезавантаженнями.
- **Види періодів** (`fixtures/calendar.ts → PERIOD_KINDS`, сховище `periodKinds` у `handlers/calendar.ts`,
  ендпоінти в `handlers/period-kinds.ts`): 15 вбудованих видів з графіка 2026/27 за рішеннями власника (І, Д, А —
  SUSPEND, Р і ВКР — INFO, НС — SUSPEND з ауд. 401). Перевірки й тексти помилок — як у контракті; `?dryRun=true`
  рахує дати, групи й пари шаблону від сьогодні, живих замін не знає (`conflicts` порожні). Зміна виду одразу
  оновлює `periodKind` і старий `kind` у його періодах. Старий `kind` у запиті періоду перекладається на вбудований вид.
- **НС 4КІ1 16.11–27.11.2026, ауд. 401** — справжній рядок графіка, у фікстурах як `source: IMPORT` з ключем імпорту.
  Тому в 4КІ1 на ці дні пар немає, облік годин 4КІ1 рахує на два тижні менше (тести обліку оновлено), а
  розпорядження 16–27.11 несуть примітку НС.
- **Імпорт графіка** (`handlers/calendar-import.ts`): `POST /api/admin/import/calendar-periods` (dryRun і запис:
  поділ за семестрами року, upsert за ключем лише рядків IMPORT, ручні — у `manual`, зайві IMPORT видаляються,
  `group_semester` у власному сховищі) і чернетка `ACADEMIC_CALENDAR_XLSX` для `handlers/import.ts`. ДЕМО-прогони:
  НС 4КІ1 (справжній, без змін), НС 4КІ2, зимові канікули через межу семестру, НС 4ЕА1 у січні (до II семестру
  системи лише частково, як у §1 проєкту рішення) і невідомий код «Ф» — блокує, доки вид не додано чи код не
  пропущено. Пари мок не перераховує (`lessons` — нулі).
- **Потоки:** один викладач, та сама дисципліна й аудиторія в кількох груп одночасно — спільний `streamId`.
- **Залежності для сторінок:** `@tanstack/react-virtual` (віртуалізація великих сіток), `vite-plugin-pwa@2`
  (підтримує Vite 8).

## Як перевірити

```bash
cd web
npm run dev:mock                         # http://localhost:5180, адмінка й кабінет без сервісу входу
npx vitest run src/mocks src/auth        # фікстури, генератор, meta/search, kit, сховища, SSE, ролі
PW_PORT=5180 npx playwright test         # e2e з моками: оболонка + e2e/mocks.spec.ts
python -I web/scripts/mocks/extract_timetable.py seed/schedule-2025-26.xlsx web/src/mocks/fixtures/timetable.data.ts  # з кореня
```

## Відомі обмеження

- Стан у памʼяті не переживає перезавантаження сторінки (так задумано: завжди відомий початковий стан).
- Довгий потік SSE через Service Worker перевірено в Chromium (e2e); інші браузери не перевірялися.
