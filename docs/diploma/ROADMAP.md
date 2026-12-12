# Diploma «Платформа» — build roadmap v2

Branch `diploma`, main worktree `C:/Users/Dell/Desktop/study/коледж/4 курс/курсач/rozklad-diploma`.
v2 of 2026-11-20: v1 plus every blocker and major of the critique and the cheap minors, re-checked against the code.
This file is self-contained: a lane reads only this file and the code. Feature ids (F-, J-, S-, C-, D-, R-, P-, A-,
M-) are stable; lane ids changed (big lanes are split into `a`/`b`/`c`).

## 0. Owner summary (українською)

Що матиме платформа після всіх хвиль, простими словами:

- **Журнал викладача**: таблиця як у Google Sheets (вже є), плюс контрольні періоди (КП) з поясненням «як вийшла
  оцінка», семестрова оцінка за формулою, закриття відомості й академборги, перекличка з телефона навіть без
  інтернету, живе оновлення, експорт у Excel/Word/PDF, план тем із програми.
- **Кабінет студента** (вхід через Google): «Сьогодні» з розкладом своєї підгрупи й замінами, «Мої оцінки» з
  поясненням, «Мої пропуски» в годинах, рейтинг і борги; Telegram-бот надсилає нові оцінки й заміни лише в
  особистий чат.
- **Куратор**: «Моя група» — огляд, пропуски в годинах, довідки, ризики, картка студента, відомість за семестр,
  борги, доступи студентів.
- **Документи**: список групи, звіти про пропуски, зведена й екзаменаційна відомості, рейтинговий список,
  реєстр стипендії, табель — у DOCX, XLSX і PDF з попереднім переглядом.
- **Рейтинг**: формула як налаштування, коефіцієнти, чернетка → затвердження → публікація.
- **ШІ без персональних даних**: імпорт списку групи з будь-якого Excel, міграція журналу з Sheets, питання
  звичайною мовою, чернетки коментарів. Імена студентів у ШІ не передаються. Без ключа на стенді працює
  позначений «демо-ШІ».
- **Google Classroom** (ідея власника, 30.11.2026): на початку року викладач одним натиском створює класруми для
  всіх своїх журналів («Дисципліна · Група · 2026/27»), коди зберігаються біля журналу. Вкладка «Класруми» показує
  «група — дисципліна — викладач — клас — код», є кнопки «Надіслати групі через бота» і «Експорт для куратора»,
  куратор додається співвикладачем. Потрібні акаунти коледжу в Google Workspace for Education (з gmail Google не
  дає створювати активні класи); на стенді працює позначений «демо-Classroom».
- **Усе на телефоні**: нижня панель для кожної ролі, аркуші замість діалогів, перевірка на 360/390/768/1440.
- **Окремий дипломний стенд** (`rozklad-diploma`): курсовий стенд зупиняється, але його бази не чіпаються.
  Стенд одразу має синтетичні демо-дані: групи, студентів, оцінки за семестр, борги, демо-входи студента й куратора.
- **Порядок**: спочатку «мінімум для захисту» (позначено MVP), потім решта. Кожна хвиля закінчується робочим
  стендом, який перевірено в браузері.
- Від тебе потрібні лише: ключ Anthropic і денний бюджет (необовʼязково), id групи «test for bot» для білого
  списку Telegram, відповіді коледжу з §11 (до того діють значення за замовчуванням із §10).

## 1. Context (verified in the code on 2026-11-20)

- Phase 1a is committed: HEAD `10a42a68` (web editing W4–W6) on top of `e9253d78`, `e870703d` (core journal) and
  `79d3cb65` (contingent). An integration/review pass still has 17 modified web files (`git status`).
  **G0 = `git status --porcelain` in the main worktree is empty.** Nothing starts before G0.
- Core modules (`ModularityTests.everyPlannedModuleIsDetected`, `containsExactlyInAnyOrder`): shared, catalog,
  calendar, load, timetable, substitution, order, accounting, identity, settings, contingent, journal.
  `ArchitectureRulesTest` keeps entities and repositories in module base packages and forbids coursework packages
  (incl. `identity`, `settings`, `shared`) from depending on `contingent`/`journal`. The journal and contingent
  `package-info` say their entities/repositories "are readable by other modules" (nothing enforces an API).
- Core `SecurityConfig`: `/api/me` + `/api/me/**` TEACHER|ADMIN, `/api/events/stream` ADMIN|TEACHER, a fixed list of
  `/api/internal/**` paths for SERVICE_NOTIFICATION, `/api/internal/catalog/**` SERVICE_IMPORTER, then
  `/api/internal/**` and `anyRequest()` denyAll. No STUDENT role anywhere (core `Roles`, auth `Roles.HUMAN`).
- Service auth: auth client `rozklad-core` has `scopes: [accounts.manage]` and **no roles** (used only by
  `identity/internal/AccountsApiConfig`). Auth holds no client for core. Gateway routes `Path=/api/import/**` to the
  importer; `PrivatePathFilter.PRIVATE` hides only `/api/internal/**`, `/api/admin/import/**`,
  `/api/import/ai/parse-absence/**`. nginx blocks `/auth/internal/`, proxies `/auth/**`, `client_max_body_size 25m`.
- Importer AI: `AiConfig` picks `FakeAiAdapter` (scripted test data) for provider `fake`, `AnthropicAiAdapter` with
  a key, otherwise `DisabledAiAdapter`. `ai_usage.purpose` has CHECK `ck_ai_usage_purpose` (V1), so a new purpose
  needs a migration. Importer migrations: V1, V2.
- Core has no POI dependency and no `spring.servlet.multipart` (default 1 MB). The root pom manages `poi-ooxml`
  6.0.0. The importer accepts 21 MB uploads.
- `settings` (coursework) is one `SystemSettings` record + `SettingKey` enum with one global `settings.version`.
- Notification: `BindingType.ADMIN_CHAT.fitsChat(GROUP)` is true; `bot/InlineQueries` exists. Migrations: notification
  V1..V9, auth V1_001..V1_104, core calendar V1_200..V1_204, contingent V2_100..V2_101, journal V2_200..V2_203.
  Flyway `out-of-order` is on only in core.
- Web: `app/routes.ts` (`LayoutKind = 'public'|'teacher'|'admin'|'bare'`, `navFor(layout)`), `api/types.ts`
  `Role = 'ADMIN'|'TEACHER'|'SERVICE'`, layouts `Root/Public/Teacher/AdminLayout`, `components/shell/*`, MSW registry
  globs `mocks/handlers/*.ts`. Playwright projects `desktop` and `mobile` (360×780); `e2e/shell.spec.ts` checks
  `project.name === 'mobile'`; port from `PW_PORT` (default 5180, `--strictPort`). The service worker
  (`api/page-cache-route.ts`) excludes only `/invite/` and `/password/` from the page cache.
- Stand: `infra/docker-compose.yml` has `name: rozklad`, images `rozklad/<svc>:dev`, network subnet `172.29.0.0/16`,
  `ip_range 172.29.1.0/24` (= `AUTH_TRUSTED_PROXIES`), volumes `pgdata`, `rabbitdata`, `redisdata`.
  `scripts/dev-stack.sh` hard-codes `rozklad-<svc>-1` and `rozklad_default`. Coursework containers exist (stopped);
  volumes `rozklad_pgdata`, `rozklad_rabbitdata`, `rozklad_redisdata`, `rozklad_caddy_lan_*`. The diploma worktree
  has no `.env`. `scripts/seed_demo.py` seeds only coursework data (no students, no journal).
- Build: JDK 25 via `source scripts/env.sh` (`MAVEN_OPTS=-Xmx640m`), surefire `*Test/*Tests`, failsafe `*IT` with
  Testcontainers, no coverage gate. Web scripts: `lint` (eslint + slop-check), `typecheck`, `test`, `build`, `e2e`.

## 2. Execution model

### 2.1 Roles

- **Lane agent**: one lane = one git worktree + one branch, ≤ ~2 h of agent work.
- **Integration agent** (one per wave): works in the main worktree on `diploma`; merges, edits the integration
  hotspots, runs the full verification, runs the diploma stand, walks the Done criteria, fixes, commits, cleans up.
- The owner authorised commits on `diploma` and on lane branches: short English messages (for example
  `feat(core): journal read API and change events`), **no `Co-Authored-By` or any other trailer**. Never push.

### 2.2 Lane lifecycle

1. Wait for G0 (wave 0a) or for the previous wave's Integration commit.
2. Create the worktree from the current `diploma` HEAD:
   `git -C "C:/Users/Dell/Desktop/study/коледж/4 курс/курсач/rozklad-diploma" worktree add "C:/Users/Dell/Desktop/study/коледж/4 курс/курсач/rozklad-lanes/<lane-id>" -b lane/<lane-id> diploma`
3. Work only inside that worktree. Never checkout, edit, build in or run state-changing git commands against the main
   worktree, other lanes' worktrees or the coursework worktree `.../курсач/rozklad`.
4. `cd web && npm ci` only if the lane touches `web/`. Backend: `source scripts/env.sh` first.
5. Own only the files in the lane's **Owns** line plus new files under paths it creates. Everything else is
   read-only. A non-owned change that is unavoidable goes into the handoff (step 8) for Integration.
6. Commit in small steps on `lane/<lane-id>`.
7. **Targeted checks only** (15 GB RAM, several lanes at once):
   - unit: `mvn -q -pl services/<svc> -am test -Dtest='ClassA,ClassB' -Dsurefire.failIfNoSpecifiedTests=false`
   - IT: `mvn -q -pl services/<svc> -am verify -Dtest=none -Dit.test='XIT,YIT' -Dsurefire.failIfNoSpecifiedTests=false -Dfailsafe.failIfNoSpecifiedTests=false`;
     **at most one Testcontainers run per lane at a time**; never a whole `mvn verify`.
   - never `mvn install` (it overwrites the shared `~/.m2` snapshots of `libs/*` other lanes use); never `-U`.
   - web: `npx vitest run <touched test files>`, `npm run lint`, `npm run typecheck`; Playwright only for the lane's
     own specs: `PW_PORT=<lane port> npx playwright test <files> --project=<...>`.
   - lanes never start the stand (lane 0a-1 is the exception). UI lanes check pages on Vite + MSW at the lane port.
8. Handoff: commit `docs/diploma/handoff/<lane-id>.md` with a Ukrainian user-facing changelog paragraph, doc and
   contract notes, what was verified and what was not, integration requests (non-owned edits, mounts), seed notes.
9. Final message: branch, last commit, checks run, open risks.

Concurrency: at most 4 lanes at the same time; within a wave MVP lanes start before Later lanes (§8). Each lane uses
its own port from the lane index (§9.0) for Vite and Playwright.

### 2.3 Integration lifecycle (per wave)

1. Start when all lanes of the wave report done (in MVP-only mode: all MVP lanes).
2. The main worktree must be clean. Merge in the wave's stated order:
   `git merge --no-ff lane/<id> -m "merge lane <id>: <short title>"`. Conflict on a file: its owner in this wave's
   ownership wins, the other side is re-applied by hand. Integration hotspots (§4.2) touched by a lane: keep the
   integration version, re-apply the lane's intent.
3. Edit integration hotspots: changelog and docs from the handoffs, the mounts listed under «Integration N»,
   `ReferenceData.java`, handoff requests. Delete `docs/diploma/handoff/`.
4. Full verification, serially, before the stand is up: `source scripts/env.sh && mvn verify`; in `web/`
   `npm ci` (if the lockfile changed), `npm run lint && npm run typecheck && npm test && npm run build && npm run e2e`
   and from wave 0b on `npm run e2e:responsive`.
5. Diploma stand (§3): stop the coursework stand if it runs, `scripts/dev-stack.sh up` (build), `prune`, `seed`,
   `seed-diploma`; walk every lane's Done criteria in a real browser (built-in browser or Playwright against
   `http://localhost:8088`) at 360, 390, 768 and 1440, light and dark for new pages; Sheets parity e2e of the wave.
   Fix, re-run the affected checks, commit.
6. Cleanup: `git worktree remove <path>` per lane (a dirty lane worktree is reported, not forced), then
   `git branch -d lane/<id>`; delete temporary files it created (Playwright output, screenshots outside the repo).
7. Leave the diploma stand running for the owner; stop it (`scripts/dev-stack.sh down`, data kept) when the next
   wave's lanes start. Never restart the coursework stand unless the owner asks.
8. Report: merged lanes, checks, walked criteria with viewports, what was not verified, deferred lanes.

## 3. Diploma stand

The diploma runs as its own compose project; the coursework data is never touched.

| | Coursework stand | Diploma stand |
|---|---|---|
| Compose project | `rozklad` (default) | `rozklad-diploma` |
| Containers | `rozklad-<svc>-1` | `rozklad-diploma-<svc>-1` |
| Network | `rozklad_default`, 172.29.0.0/16, ip_range 172.29.1.0/24 | `rozklad-diploma_default`, 172.30.0.0/16, ip_range 172.30.1.0/24 (next free /16 if taken) |
| Volumes | `rozklad_pgdata`, `rozklad_rabbitdata`, `rozklad_redisdata`, `rozklad_caddy_lan_*` | `rozklad-diploma_*` |
| Images | `rozklad/<svc>:dev` | `rozklad/<svc>:diploma` |
| Ports | 8088 and the rest | the same (only one stand runs at a time) |
| `.env` | `.../курсач/rozklad/.env` | `.../курсач/rozklad-diploma/.env` (gitignored) |

Why another subnet and tag: `docker compose stop` keeps the `rozklad_default` network and Docker refuses a second
network with an overlapping pool; with one image tag a diploma build would replace the images the coursework stand
starts with `--no-build`.

Rules for every agent:

- Stop the coursework stand only with `docker compose -p rozklad stop`. **Never** `down -v`, `docker volume prune`,
  `reset-data` or `reset-auth` against project `rozklad`.
- Diploma stand commands (main diploma worktree): `scripts/dev-stack.sh up [--time <Kyiv datetime>] [--no-telegram]`,
  `seed`, `seed-diploma`, `status`, `down`, `prune`. Default stand time for walks `2026-11-20T10:00` (inside a pair);
  a lane may name another time in its Done.
- After every rebuild: `docker image prune -f` and `docker builder prune -f --filter until=24h`
  (`scripts/dev-stack.sh prune`). Never prune volumes.
- Telegram: off (`--no-telegram`) unless a Done criterion needs it; on only while the coursework stand is stopped (one
  token = one poller). Messages may go **only** to the owner's private chat with the bot and the group «test for
  bot», enforced by `TELEGRAM_CHAT_ALLOWLIST` (notification drops and logs any other chat id, §5.6). Seeds never create
  Telegram bindings; the owner binds chats on the stand himself.
- Diploma `.env`: Integration 0a creates it once by copying the coursework `.env` (`cp`; never printed, never
  committed) and appending `ROZKLAD_PROJECT=rozklad-diploma`, `ROZKLAD_IMAGE_TAG=diploma`,
  `ROZKLAD_SUBNET=172.30.0.0/16`, `ROZKLAD_IP_RANGE=172.30.1.0/24`, `ROZKLAD_GATEWAY=172.30.0.1`,
  `APP_JOURNAL_GRADE_MAX=5`, `APP_AI_DEMO_FALLBACK=true`, `TELEGRAM_CHAT_ALLOWLIST=<value of TELEGRAM_OWNER_CHAT_ID>`
  (the group id is added when the owner gives it).
- AI: with `ANTHROPIC_API_KEY` the real Anthropic adapter answers; without it the importer uses the deterministic
  **demo provider** (§5.7) and the UI says «Демо-ШІ: відповіді-зразки, ключ не налаштовано».
- Demo logins (synthetic, demo seed only): admin `admin`, teacher/curator of 4КІ1 `krentsin`, teacher `nepyivoda`,
  students `student1` (4КІ1, subgroup 1), `student2` (4КІ1, subgroup 2, at risk), `student3` (3КІ1). Passwords
  live in `infra/dev/demo-users.env`. Group codes come from the coursework seed; 0b-7 picks existing ones.

## 4. Rules for all lanes

### 4.1 Ownership and contracts

1. One writer per file per wave. A lane owns the paths in its **Owns** line plus new files it creates; Integration
   owns §4.2. Anything else is read-only for the lane.
2. Contract-first: endpoints, DTO names and Java signatures in this file are the contract between lanes of one
   wave. A web lane codes against an MSW mock of the named DTO. A notification lane codes against a JSON fixture in
   `testdata/contracts/notify/<name>.json`; the core lane that serves it has a test that its controller output
   matches the same fixture. The serving lane owns that file; a same-wave consumer writes its own copy under
   `services/notification/src/test/resources/contracts/<name>.json` and Integration points its test at the shared
   file after the merge (no add/add conflict).
3. Java consumers never depend on an in-process API, a `libs/*` type or a web module another lane of the **same
   wave** adds (cross-service HTTP through rule 2 is allowed). Such features are placed one wave later or the type is
   pre-declared in an earlier wave (this roadmap already does it).
4. Web: new areas co-locate types and query keys in `api/<area>.ts` (`export const <area>Keys`). `api/types.ts` and
   `api/queryKeys.ts` change only by the wave's grid owner (gradebook types) or Integration.
5. New routes go into the lane's own `web/src/app/routes/<area>.routes.ts` (collected by glob after 0a). A lane never
   edits another area's route file; a new page of an existing area gets its own file
   (`claims.routes.ts`, `timesheet.routes.ts`).
6. New reports = new `ReportBuilder` `@Component` files; new AI purposes = new `importer/ai/purpose/<X>Spec.java` +
   `src/main/resources/ai-demo/<purpose>.json` + `src/test/resources/ai-fake/<purpose>.json` (enum values and the
   CHECK are pre-added in 0b-5a).
7. Security rows: a lane that adds core endpoints adds `services/core/src/test/resources/security-matrix/<lane-id>.csv`
   (one row per method + path; §5.3). It never edits `SecurityConfig` (the table is complete after 0a-4); a missing
   rule is an integration request.
8. Demo data: a lane whose Done needs data adds its own step file `scripts/seed_diploma/steps/w<wave>_<lane>_<area>.py`
   (runner from 0b-7 executes steps sorted by file name, idempotently). Synthetic generated names only.

### 4.2 Integration hotspots (no lane edits these)

`CHANGELOG-DIPLOMA.md`, `docs/ARCHITECTURE.md`, `docs/CONTRACTS.md` and `docs/CHANGELOG-CONTRACTS.md` (except the
wave's contract owner named in the wave), `services/core/src/test/java/.../support/ReferenceData.java`,
`services/core/.../shared/security/SecurityConfig.java` (after 0a), `web/src/app/routes/index.ts` (after 0a),
`web/src/api/types.ts` and `web/src/api/queryKeys.ts` (except the grid owner), the one-line mounts named under
«Integration N», `docs/diploma/handoff/**` (folded and deleted).

### 4.3 Engineering rules

1. Errors: ProblemDetail with a stable `code` and Ukrainian `detail`. Validation 400/422, foreign data 404 (never
   leak existence), forbidden role 403.
2. Optimistic locking (hard rule): every mutable row **and every whole-list or config PUT** carries `version`
   (body) or `If-Match` (ETag); stale → 409 ProblemDetail; each has a test. Named cases: topic-plan PUT and paste-apply
   (gradebook-level `topic_plan_version`), lesson log PUT (row version), final formula PUT (gradebook and college),
   rating scheme, coefficients (per row), extra-types catalogue (catalogue version), curator rule set, AI purpose
   settings, avatar visibility (avatar row version), notification preferences, excuses, notes, debts, claims.
3. SQL budgets asserted in ITs for every read endpoint (numbers in the lane).
4. Privacy: generated synthetic names only. Real college files (the 4КІ1 Sheets journal, real group lists, anything
   reachable through the owner's logged-in browser) may be opened only to study a format, in the session scratchpad;
   never copied into the repo, fixtures, the stand, logs or an LLM call. Research metrics run on synthetic workbooks.
5. Tests never message real Telegram chats (fake `TelegramApi` / `DisabledTelegramApi`).
6. UI text Ukrainian; code, identifiers, docs and commit messages English.
7. Diploma settings are owned by their module (own table with `version`), never added to the coursework `settings`
   module (`SettingKey`/`SystemSettings` stay untouched; DEC-31).
8. No new production dependencies. Approved devDependencies: `fake-indexeddb`, `@axe-core/playwright`. POI is already
   managed by the root pom.
9. Uploads (core): limits from `spring.servlet.multipart` (0a-4); the gateway passes signed-in multipart to
   `/api/admin/**`, `/api/me/**` and `/api/student/**` up to its 25 MB upload limit (other bodies 2 MB), so an upload
   endpoint lives under one of these prefixes; POI readers set `ZipSecureFile.setMinInflateRatio`,
   `setMaxEntrySize` and `IOUtils.setByteArrayMaxOverride`; only `.xlsx`, `.xls`, `.csv` (ODS is dropped, DEC-38);
   EXIF stripped from images.

### 4.4 Design quality (every UI lane, from wave 0b)

- Before UI code: read `docs/UI.md` and `web/DESIGN.md`; load the `frontend-design` and `better-interface` skills.
  The decisions come from this product and its users (teachers between pairs, students on phones), not from a house
  style.
- Each UI lane names one «wow moment» in its handoff (for example the КП breakdown sheet, the offline sync badge,
  the student «як вийшла оцінка» sheet) and makes it work at 360.
- Before handoff: Playwright screenshots on Vite + MSW at 360 and 1440 (light; dark too for new pages) of every new
  or changed page and opened sheet, reviewed against the two docs (spacing, type scale, tap targets ≥ 44 px, no
  horizontal overflow, empty/loading/error states, `prefers-reduced-motion`). Screenshots stay in the OS temp dir.
- Every new page gets rows in `web/e2e/responsive/<area>.pages.ts` (from 0b-6b) including dark mode, and phone
  landscape (915×412) for grid pages; print pages (`GradebookPrintPage`, claim slip) are checked at 360.
- Wave 4 has a final polish lane (4-5b); Wave 5 sweeps the whole app.

### 4.5 Sheets parity per wave

`docs/diploma/SHEETS-PARITY.md` (created in 0a-2, Appendix A) lists one line per Sheets habit with the delivering
lane. The lane that delivers an item adds `web/e2e/parity/<item-id>.spec.ts` (desktop + `phone-390`); Integration runs
`npx playwright test e2e/parity` every wave and ticks the item. The read-only «вивантажити у Sheets» path is the
per-group XLSX (J-07, lane 2-7a), which opens in Google Sheets with frozen header, legend and real numbers.

## 5. Boundaries, security and cross-cutting design

### 5.1 Core modules and allowed dependencies

Each new module is created in 0a-3 with `package-info.java` carrying
`@ApplicationModule(displayName = …, allowedDependencies = {…})` and one real public type (its API interface).
List `shared` explicitly unless it is declared an open/shared module (check the Spring Modulith version in use).

| Module | May depend on | Must not be used by |
|---|---|---|
| `contingent` (exists) | catalog, calendar, identity, settings, shared | coursework |
| `journal` (exists) | contingent, catalog, calendar, load, timetable, substitution, accounting, identity, settings, shared | coursework |
| `curator` | journal, contingent, assist, catalog, calendar, identity, settings, shared | coursework, journal, contingent, assist |
| `rating` | journal, contingent, curator, catalog, calendar, identity, shared | coursework, curator, journal |
| `reports` | journal, contingent, curator, rating, assist, catalog, calendar, load, accounting, timetable, identity, settings, shared | everyone (leaf) |
| `cabinet` | journal, contingent, curator, rating, catalog, calendar, timetable, substitution, identity, settings, shared | everyone (leaf) |
| `assist` | journal, contingent, catalog, calendar, identity, settings, shared | coursework, journal, contingent |
| `search` | journal, contingent, catalog, identity, shared | everyone (leaf) |
| `classroom` (3-8a) | journal, contingent, catalog, calendar, identity, settings, shared | everyone (leaf) |

ArchUnit (0a-3): the six new modules never depend on `@Entity` classes or `Repository` types of `journal` or
`contingent` (only `JournalQueries`, `ContingentQueries`, `CurrentStudent`, named facades, records and events);
coursework packages never depend on any of the eight diploma modules; outbound HTTP to other services goes only
through `shared.http.ServiceRestClients`; `ModularityTests` expects 18 modules (19 after 3-8a adds `classroom`).

`contingent` and `journal` must not use `assist` (assist depends on them: a cycle). Where they need AI (roster
layout 1-6a, Sheets column alignment 3-5a) they declare a public SPI in their own package
(`contingent/RosterLayoutAdvisor`, `journal/SheetsColumnAdvisor`, injected as `Optional`), implemented in
`assist/internal/{roster,sheets}/**` by the same lane; with no implementation the rules path runs.

### 5.2 Identity and contingent boundary

`identity` is coursework and must not know students or curators.

- `identity/UserProfileContributor` (SPI, 0a-3): `ProfileContribution contribute(CurrentUser user)`;
  `identity/ProfileContribution(String key, Object value)`. `MeController` merges all contributions into
  `UserProfile.extensions` (`Map<String, Object>`, omitted when empty; additive, the coursework JSON is unchanged).
- Implementations: `contingent/internal/StudentProfileContributor` → `extensions.student = {id, groupId, groupCode,
  subgroups}` (0b-2b); `curator/internal/CuratorProfileContributor` → `extensions.curatedGroups = [{id, code}]` (1-5a).
- `contingent/CurrentStudent` (public bean, 0b-2b): `Optional<StudentRef> current()`, `UUID requireStudentId()` →
  403 `ACCOUNT_NOT_LINKED_TO_STUDENT`; uses `identity.CurrentUserService` and `student.account_id`.
- `/api/me` serves STUDENT too (§5.3); student self-service data lives under `/api/student/**`.

### 5.3 Core security matcher table (written once in 0a-4; order matters)

| # | Matcher | Access |
|---|---|---|
| 1 | ASYNC/ERROR dispatch, `/actuator/health/**`, `/actuator/info`, api-docs | permitAll (as today) |
| 2 | `/api/public/**` | permitAll |
| 3 | `/api/admin/import/**` | ADMIN, SERVICE_IMPORTER (as today; also topic-plan apply from the importer) |
| 4 | `/api/admin/**` | ADMIN |
| 5 | `/api/me` (exact) | TEACHER, ADMIN, STUDENT |
| 6 | `/api/me/**` (journal, curator, reports, search, home, profile) | TEACHER, ADMIN |
| 7 | `/api/student/**` (cabinet, student documents, student search, rating claims) | STUDENT |
| 8 | `/api/capabilities` | TEACHER, ADMIN, STUDENT |
| 9 | `/api/assist/**` | TEACHER, ADMIN |
| 10 | `/api/events/stream` | TEACHER, ADMIN, STUDENT |
| 11 | the existing `/api/internal/changes/**`, `/api/internal/absences`, … list | SERVICE_NOTIFICATION (as today) |
| 12 | `/api/internal/notify/**` (all diploma internals for notification: students, journal pending, curator digests and alert acks, rating, debts, claims, student substitutions) | SERVICE_NOTIFICATION |
| 13 | `/api/internal/catalog/**` | SERVICE_IMPORTER (as today) |
| 14 | `/api/internal/**` | denyAll |
| 15 | `/actuator/**` | ADMIN |
| 16 | `anyRequest()` | denyAll |

Auth never calls core (claims are inverted, §5.8); no `SERVICE_AUTH` rule exists. Avatars are served by auth (§5.5),
so core has no avatar path.

`SecurityMatrixIT` (0a-4): enumerates every `RequestMappingHandlerMapping` method + pattern and requires a row in
`src/test/resources/security-matrix/*.csv` (`method,path,guest,STUDENT,TEACHER,ADMIN,SERVICE_NOTIFICATION,SERVICE_IMPORTER`
with `401|403|pass`, where `pass` = neither 401 nor 403). A mapping without a row fails the build; each row is called
with a token per role. 0a-4 writes `coursework.csv`, `contingent.csv`, `journal.csv`; lanes add `<lane-id>.csv`.

Notification (0a-4): STUDENT allowed on `/api/notify/bindings/me/**`, `/api/notify/preferences/me`,
`/api/notify/inbox/**`; `/api/internal/**` (documents, binding counts) SERVICE_CORE only. Importer: `/api/import/ai/assist/**`
SERVICE_CORE only. Gateway: `/api/import/ai/assist/**` added to `PrivatePathFilter.PRIVATE` (404 from outside).

### 5.4 Service-to-service auth

- Auth client `rozklad-core` gets `roles: [SERVICE, SERVICE_CORE]` next to `accounts.manage` (0a-4); `ProdGuard`
  keeps requiring its secret in prod.
- `Roles.SERVICE_CORE` in core, notification and importer.
- Core `shared/http/ServiceRestClients` (0a-4): one OAuth2 client-credentials `RestClient` factory
  (`forService(baseUrl, timeout)`); `identity/internal/AccountsApiConfig` is migrated to it; `reports` (`PdfClient`,
  0b-4b) and `assist` (`ImporterAssistClient`, 0b-5b) use it. Base URLs `app.services.notification-url`,
  `app.services.importer-url` in core `application.yml` (0a-4) and compose env (0a-1).

### 5.5 Files, avatars and downloads

- The SPA authenticates with a Bearer header (no cookies), so `<img src>` and `<a href>` to `/api/**` get 401.
  Every protected file goes through `web/src/lib/files.ts` (0b-4c): `fetchBlob(url)`, `useObjectUrl(url)` (revoked
  on unmount), `downloadFile(url, name)` (Web Share with files on phones when `navigator.canShare`, otherwise an
  `<a download>` blob link; iOS Safari opens the blob in a new tab). Used by document previews, exports, evidence
  photos.
- Avatars: auth serves `GET /auth/avatars/{accountId}?v={version}&sig={hmac}` (permitAll; HMAC-SHA256 over id +
  version with `AVATAR_URL_KEY`, two-key rotation; no expiry, the version changes when the photo or visibility
  changes; `Cache-Control: private, max-age=86400`). Core `identity/AvatarUrls.urlsFor(accountIds)` (2-6a) reads
  avatar versions through the accounts API and signs with the same key; callers use it only after their own access
  check (self, gradebook roster, curator, admin; DEC-08). Same origin, so CSP `img-src 'self'` holds. The ID token
  `picture` is not used. `DocumentStore` keeps files as `bytea` in `report_job` (≤ 20 MB, 7-day retention job; DEC-42).

### 5.6 Telegram safety

- `NotificationKind.personal` (true for anything about one student: grades, absences, debts, rating, claims, КП
  results, student substitutions). `ChannelRouter` invariant (0b-3a): a personal kind goes only to a
  `ChatKind.PRIVATE` chat bound as `TEACHER` or `STUDENT` **to the addressed account**; never to `GROUP_CHAT`,
  `ADMIN_CHAT` (which may be a group) or `SUBSCRIBER`. The binding, the account and (for students) enrolment are
  re-checked right before send in the outbox sender; a failed check drops the message and logs the reason without
  content.
- Google Classroom codes (I-01) are group-level, not personal: kind `CLASSROOM_CODES` has `personal=false` and may
  go to the `GROUP_CHAT` bound to **that** group and to its students' private chats, never to another group's chat or
  to `SUBSCRIBER` chats; the allowlist applies as for every kind.
- `bot/InlineQueries` never returns per-student data. Personal menus («Мої оцінки», «Мої пропуски», «Мій рейтинг»)
  asked in a group answer «Доступно лише в особистому чаті з ботом».
- `app.telegram.chat-allowlist` (`TELEGRAM_CHAT_ALLOWLIST`, empty = no restriction, prod default empty): when set,
  the sender delivers only to listed chat ids and drops the rest (stand safety).
- Contracts on RabbitMQ carry ids only (DEC-09); bodies are fetched at send time from core
  `/api/internal/notify/**`; student digest bodies are redacted after 7 days; evidence photos from the bot are
  streamed to core and not kept in notification.
- Bot deep links open Telegram's in-app browser, where Google refuses OAuth (`disallowed_useragent`).
  `web/src/lib/inAppBrowser.ts` (1-3c) detects the Telegram/Instagram/Facebook webviews (`TelegramWebviewProxy`,
  `window.TelegramWebview`, UA markers) and the login and claim pages show «Відкрийте в браузері»: Android
  `intent://…#Intent;scheme=https;end`, iOS «Скопіювати посилання» + hint. Links sent by the bot also add
  `?from=tg` so the page can show the hint before the user tries to sign in.

### 5.7 AI and personal data

- Path: core `assist` (masking) → importer `/api/import/ai/assist/{purpose}` (SERVICE_CORE, hidden by the gateway)
  → provider. Importer keeps holding no student data (DEC-02).
- Core `RosterMasker` masks against the **actual roster of the caller's scope** (`ContingentQueries`): surnames with
  Ukrainian case endings and stems, first names, patronymics, common diminutives (dictionary file), initials, record
  book numbers, e-mails, phones, digit runs ≥ 6. It also sends a per-request salted hash list of the roster tokens;
  importer `AssistPayloadGuard` rejects (422 `AI_PAYLOAD_REJECTED`, before any paid call) a payload that contains any
  hashed token, an e-mail, a phone, a digit run ≥ 6, a Cyrillic name triple or initials outside the request's
  allowlist.
- Aggregates sent to AI (group pulse, pedrada narrative) suppress counts below 3 (`SmallCountSuppressor`: 1 and 2
  become «<3»; a category with < 3 students is merged into «інші»).
- `PiiCanary` (test support, 0b-5b): seeds marker students with single rare surnames and first names, scans every
  outgoing body; every AI lane runs it.
- Providers (importer `AiConfig`, 0b-5a): `anthropic` with key → Anthropic; `anthropic` without key and
  `app.ai.demo-fallback=true` → `DemoAiAdapter` (deterministic answers from `classpath:ai-demo/<purpose>.json`,
  usage rows with `provider=demo`, cost 0); without the flag → `DisabledAiAdapter` (as today); `fake` → tests.
  Core `GET /api/capabilities` returns `ai.mode = LIVE | DEMO | OFF` per purpose; `AiBadge` shows «Демо-ШІ» for DEMO.
- Purpose switches live in `assist` (`assist_purpose_setting`, versioned; DEC-31). Defaults DEC-10; the demo seed
  enables all purposes on the stand because its data is synthetic.

### 5.8 Claim codes (S-02)

- Core issues a code (10 chars Crockford base32 ≈ 50 bits, 72 h TTL, one active per student, revocable) and, through
  the existing core → auth accounts API, registers in auth `claim_ticket(hash, prepared_account_id, student e-mail
  domain rule, expires_at)`; core sets `student.account_id = prepared_account_id` with state GRANTED.
- The QR and the printed link encode `https://<host>/claim#<CODE>` (fragment: not sent to servers, not in referrers).
  `ClaimPage` reads the fragment, clears it with `history.replaceState`, and POSTs the code in the body to
  `/auth/claim/start` (rate-limited like `LoginThrottleFilter`, the code never logged); auth keeps the ticket in the
  session and starts Google sign-in; `GoogleAllowlist` creates the STUDENT account with the prepared id after Google
  proves the e-mail and marks the ticket used. Auth never calls core.
- The service worker never caches `/claim` (`page-cache-route.ts` exclusion + unit test).

### 5.9 Events and SSE names (pre-declared in 0a-4 `SseEventTypes`)

`journal.changed {gradebookId, revision}`, `inbox.changed {unread}`, `documents.ready {jobId}`. In-process events
(journal, 0b-1): `JournalEntriesChanged(gradebookId, groupId, revision, columnIds, studentIds, source, occurredAt)`,
`JournalStructureChanged(gradebookIds, reason)` (column sync moves/orphans, dictionary edits),
`JournalSemesterClosed(gradebookId, semesterId)` (3-1a). RabbitMQ contracts (ids only): `InboxChanged v1`
(0b-3b), `JournalEntriesChanged v1` (2-4a), `RatingSnapshotPublished v1` (4-1a).

## 6. Migration ranges (collision-free)

Every version below is owned by exactly one lane. A lane uses only its listed versions; a lane that needs one more
takes the next free number of **its module's** range and states it in the handoff. Out-of-order is on everywhere
(0a-4) so `develop` can keep adding its lower versions.

| Service / module | Range | Assigned |
|---|---|---|
| core `calendar` (diploma edit, top of calendar range) | `V1_290–V1_299` | `V1_290__calendar_control_period_kind` (1-1a) |
| core `contingent` | `V2_100–V2_199` (V2_100–V2_101 used) | `V2_102__contingent_student_claim` (1-3b), `V2_103__contingent_student_search_index` (3-6a, btree prefix index only, no `pg_trgm`) |
| core `journal` | `V2_200–V2_299` (V2_200–V2_204 used; V2_204 = `journal_entry_last_change_index` from the phase-1a fix) | `V2_210__journal_analytics_index` (0b-1, only if EXPLAIN needs it), `V2_211`–`V2_215` (1f-1 and Integration 1f: grade scale, column colour, `lesson_log`, group view, colour meaning), `V2_205__journal_control_period` (1-1a), `V2_206__journal_topic_plan_lesson_log` (2-1a: **ALTERs** `lesson_log` from `V2_213`, never creates it), `V2_207__journal_visibility_and_sources` (1-9), `V2_208__journal_finals_and_lock` (3-1a), `V2_209__journal_debt` (3-1a) |
| core `rating` | `V2_300–V2_399` | `V2_300__rating_scheme`, `V2_301__rating_coefficient` (1-7a), `V2_302__rating_snapshot` (4-1a), `V2_303__rating_extra` (3-2a) |
| core `curator` | `V2_400–V2_499` | `V2_400__curator_excuse`, `V2_401__curator_rule_set` (1-5a), `V2_402__curator_note` (2-5a), `V2_403__curator_alert` (3-3a) |
| core `cabinet` | `V2_500–V2_599` | `V2_500__cabinet_seen_and_feed_token` (2-3b) |
| core `reports` | `V2_600–V2_699` | `V2_600__report_job`, `V2_601__report_signatory` (0b-4b) |
| core `assist` | `V2_700–V2_799` | `V2_700__assist_suggestion`, `V2_701__assist_purpose_setting` (0b-5b) |
| core `search` | `V2_800–V2_899` | reserved, no tables |
| core `classroom` | `V2_900–V2_999` | `V2_900__classroom_link`, `V2_901__classroom_setting` (3-8a) |
| auth | `V1_200–V1_299` (develop keeps `V1_0xx`, `V1_1xx`) | `V1_200__account_role_student` (0b-2a), `V1_201__account_avatar`, `V1_202__authorization_meta` (2-6a), `V1_203__claim_ticket` (1-3b), `V1_204__google_classroom_grant` (3-8c) |
| notification | `V100–V199` (develop keeps `V10–V99`) | `V100__chat_binding_student` (1-4a), `V101__notification_preference` (0b-3a), `V102__inbox_item` (0b-3b), `V103__student_digest_queue` (2-4a), `V104__journal_reminder_dedupe` (3-3a), `V105__student_substitution_push` (2-4a), `V106__push_subscription` (4-5c, optional), `V107__classroom_dispatch` (4-4b) |
| importer | `V100–V199` (develop keeps `V3–V99`) | `V100__ai_purpose_assist` (0b-5a, mandatory: widens `ck_ai_usage_purpose`, adds `provider`) |
| scheduler | none | — |

Same-module, same-wave pairs are disjoint (for example 1-1a V2_205 and 1-9 V2_207 in wave 1; 3-1a V2_208–V2_209
alone in wave 3).

Develop merged into `diploma` on 12.12.2026 (releases 1.21–1.22.1) brought core `V1_811__ukrainian_collation`,
`V1_812__ukrainian_natural_collation` (identity/settings range; `V1_810` was already shared), auth
`V1_105__login_attempt_lookup` and notification `V10__email_notice_except_account`: all in develop's own ranges, none
in a diploma range above. On an existing diploma stand they apply out of order.

## 7. Feature catalogue (stable ids)

Tier: core = must for the defence, strong = should, nice = if time remains. MVP = in the defence cut (§8).

| Id | Feature | Tier | Lanes |
|---|---|---|---|
| F-01 | Seams: route files, nav meta, module skeletons + boundaries, security table + matrix, service auth, stand, office-docs lib | core | 0a-1…0a-5 |
| F-02 | `JournalQueries` + in-process journal events + server-side averages/absence hours | core | 0b-1 |
| F-03 | STUDENT role end-to-end | core | 0b-2a, 0b-2b, 0b-2c |
| F-04 | Notification kinds, `ChannelRouter`, preferences, inbox, `inbox.changed` relay | core | 0b-3a, 0b-3b |
| F-05 | Documents: office-docs, convert endpoint, `reports` module, file plumbing, DocumentsPage | core | 0a-5, 0b-4a, 0b-4b, 0b-4c |
| F-06 | AI gateway with roster masking, demo provider, capabilities | core | 0b-5a, 0b-5b, 0b-5c |
| F-07 | Mobile shell primitives, role-aware bottom bar, viewport matrix | core | 0b-6a, 0b-6b |
| F-08 | Diploma demo seed (new id; extended by every later lane) | core | 0b-7 (+ step files) |
| J-01 | Control periods (КП) computed on read, override with reason, breakdown | core | 1-1a, 1-1b |
| J-02 | Topic plan + lesson log + suggestions from the program | core | 2-1a, 2-1c |
| J-03 | Module/semester finals, formula presets, explanation, close/reopen (lock) | core | 3-1a, 3-1b |
| J-04 | Academic debts on close, liquidated by retake | core | 3-1a |
| J-05 | `/me/journal/now` roll call + offline queue | core | 1-2a, 1-2b |
| J-06 | SSE `journal.changed` live refresh with cell flash | core | 1-2a, 1-1b |
| J-07 | XLSX per gradebook and per group (read-only Sheets path), archival DOCX/PDF | core | 2-7a |
| J-08 | Row summaries (client-side), highlight rules, density, Ctrl+F | strong | 2-1b |
| J-09 | Phone gradebook + tablet touch ergonomics | core | 2-2 (phone), 3-1b (tablet) |
| J-10 | Plan → timetable → journal reconciliation «Стан журналів» | strong | 3-4b |
| J-11 | Teacher reminders (inbox + Telegram) | core | 3-3a |
| J-12 | Sheets parity checklist as e2e (grows every wave) | core | 0a-2 (list), lanes (specs), 5-2 (journeys) |
| J-13 | Rule-based anomaly hints (`warnings[]`) | strong | 3-1a, 3-1b |
| S-01 | Student account provisioning by contingent e-mail + lifecycle | core | 1-3a, 1-3c |
| S-02 | Claim codes with QR slip (fragment), completed after Google sign-in | strong | 1-3b |
| S-03 | Student Telegram binding + student bot menu | core | 1-4a, 1-4b (binding), 2-4a (menus) |
| S-04 | Student «Сьогодні»: my subgroup timetable, substitutions, ICS | core | 2-3b, 2-3c |
| S-05 | «Мої оцінки» with visibility flags and «як вийшла оцінка» | core | 1-9, 2-3a, 2-3c |
| S-06 | «Мої пропуски» in hours | core | 1-9, 2-3a, 2-3c |
| S-07 | Student digests (Telegram + inbox), student substitution push | core | 2-4a, 4-4a (КП results, debts) |
| S-08 | «Мій рейтинг»: forecast, what-if, official place | strong | 3-2a, 3-2b (forecast), 4-1a, 4-1b (place) |
| S-09 | «Мої борги» | strong | 4-2a, 4-2b |
| S-10 | Group-list import from any Excel/CSV, masked LLM fallback | core | 1-6a, 1-6b |
| S-11 | Weekly study summary | nice | 4-4b |
| S-12 | PWA install + Web Push | nice | 4-5c (optional) |
| C-01 | Curator module, access, «Моя група» | core | 1-5a, 1-5b |
| C-02 | Group overview dashboard | core | 1-5a, 1-5b |
| C-03 | Attendance in hours, excuses, thresholds | core | 1-5a, 1-5b |
| C-04 | Grades summary across disciplines | core | 2-5a, 2-5b |
| C-05 | Student card, private notes, group labels | core | 2-5a, 2-5b |
| C-06 | Transparent risk rules (versioned rule set) | core | 1-5a (store), 2-5a, 4-2a (debts) |
| C-07 | Curator inbox/Telegram: daily absences, thresholds, debts | core | 3-3a, 4-4a (debts) |
| C-08 | Student access and engagement panel | strong | 3-3b |
| C-09 | Debts view with retake dates | core | 4-2a, 4-2b |
| C-10 | AI group pulse (pseudonymised, k≥3) | nice | 4-3b |
| D-01 | Attendance reports (group month, department month) | core | 3-4a |
| D-02 | Зведена відомість + відомість семестрового контролю | core | 4-2a, 4-2b |
| D-03 | Rating list, scholarship register, draft order | core | 4-1a, 4-1b |
| D-04 | Teacher timesheet «Мій табель» | strong | 2-7b |
| D-05 | Group roster document (first builder) | core | 0b-4b |
| D-06 | Pedagogical council report with charts + AI narrative | strong | 4-3a |
| D-07 | Natural-language report finder (catalogue only) | nice | 4-3a |
| D-08 | Admin journal overview widget | strong | 3-6b |
| R-01 | Rating scheme as configuration, coefficients, calculator | core | 1-7a, 1-7b |
| R-02 | Rating snapshots draft → approved → published | core | 4-1a, 4-1b |
| R-03 | Extra-points claims with evidence | strong | 3-2a, 3-2b (web), 4-4b (bot) |
| P-01 | Profile page for every role | core | 1-4b |
| P-02 | Google avatars via auth, signed version-keyed URLs, hide switch | strong | 2-6a, 2-6b |
| P-03 | Notification preferences matrix UI | core | 1-4c |
| P-04 | Notification centre (bell, inbox page, badge) | core | 2-4b |
| P-05 | Active sessions, sign-out everywhere | strong | 2-6a, 2-6b |
| P-06 | Ctrl+K private search + quick actions | core | 3-6a |
| P-07 | Role-aware homes with a rule-based summary | core | 3-6b |
| A-01 | Sheets journal migration + research metric | strong | 3-5a, 3-5b |
| A-02 | Natural-language questions → whitelisted DSL | strong | 3-7a, 3-7b, 4-5a (palette) |
| A-03 | Comment drafting with masking | nice | 3-7a, 3-7b |
| M-01 | Coursework overflow fixes at 320–430 px | core | 1-8 (+ 1-3c, 1-6b) |
| M-02 | Design polish pass | strong | 4-5b |
| M-03 | Phone-friendly exports | strong | 0b-4c (helper), 4-5b |
| M-04 | Whole-app mobile audit, cross-role e2e, real stand | core | 5-1, 5-2, 5-3 |
| I-01 | Google Classroom: a class per gradebook created in one click, codes beside the journal, curator as co-teacher, «Класруми» page, curator export, codes sent to the group through the bot (owner idea, 2026-11-30) | strong | 3-8a, 3-8b, 3-8c, 4-4b (bot) |

## 8. Cut line: defence MVP vs later

**Defence MVP storyline** (what must work on the stand for the defence): a teacher marks attendance from a phone
(offline too) and grades in the grid and on the phone; КП and the semester final explain themselves; the statement
is closed and debts appear; a student signs in, sees today, own grades with «як вийшла оцінка», absences in hours,
and gets a Telegram digest; the curator sees the group overview, attendance with excuses, risks, grades, the
semester statement and debts; the admin downloads the roster, attendance report, statement and the approved rating
list in DOCX/XLSX/PDF; a messy group list is imported with masked AI help; everything works at 360.

- **MVP lanes**: all of 0a and 0b; 1-1a, 1-1b, 1-2a, 1-2b, 1-3a, 1-3c, 1-4a, 1-4b, 1-4c, 1-5a, 1-5b, 1-6a, 1-6b,
  1-7a, 1-7b, 1-9; 2-1b, 2-2, 2-3a, 2-3b, 2-3c, 2-4a, 2-4b, 2-5a, 2-5b, 2-7a; 3-1a, 3-1b, 3-4a; 4-1a, 4-1b, 4-2a,
  4-2b, 4-5b; 5-1, 5-2, 5-3.
- **Later lanes**: 1-3b, 1-8; 2-1a, 2-1c, 2-6a, 2-6b, 2-7b; 3-2a, 3-2b, 3-3a, 3-3b, 3-4b, 3-5a, 3-5b, 3-6a, 3-6b,
  3-7a, 3-7b, 3-8a, 3-8b, 3-8c; 4-3a, 4-3b, 4-4a, 4-4b, 4-5a, 4-5c.
- Scheduling: within a wave the MVP lanes start first; Later lanes of the same wave run after them under the same
  ownership table. In **MVP-only mode** the workflow skips Later lanes; no MVP lane depends on a Later lane (where
  a Later lane would add something an MVP lane can use, the MVP lane states the fallback).
- Milestones: after wave 2 MVP the student/curator/teacher daily flows are demoable; after wave 4 MVP the full
  storyline; wave 5 proves it on all viewports.

## 9. Waves and lanes

```mermaid
flowchart LR
  G0[G0: main worktree clean] --> W0a[0a: seams, stand, office-docs]
  W0a --> W0b[0b: foundations + demo seed]
  W0b --> W1[1: КП, roll call, student access, profile, curator I, list import, rating engine, visibility]
  W1 --> W2[2: phone grid, student cabinet, digests and bell, curator II, exports]
  W2 --> W3[3: finals and debts, attendance reports + Later: points, reminders, Sheets, search, ask, Classroom]
  W3 --> W4[4: rating approval, statement and debts, polish + Later: pedrada, Telegram III]
  W4 --> W5[5: mobile audit, cross-role journeys, real stand]
```

### 9.0 Lane index

Port = Vite/Playwright `PW_PORT` for lanes that run the web app (5100 + wave × 100 + №; wave 0a = 0, 0b = 1).
Sizes are agent hours. «Merge» = Integration's merge order inside the wave.

| Wave | № | Lane | Features | Cut | h | Port | Merge |
|---|---|---|---|---|---|---|---|
| 0a | 1 | 0a-1 Diploma stand | F-01 | MVP | 1.5 | — | 5 |
| 0a | 2 | 0a-2 Web seams | F-01, J-12 list | MVP | 1.5 | 5102 | 4 |
| 0a | 3 | 0a-3 Module seams | F-01 | MVP | 1.5 | — | 1 |
| 0a | 4 | 0a-4 Security and config seams | F-01 | MVP | 2 | — | 2 |
| 0a | 5 | 0a-5 Office-docs library | F-05 | MVP | 2 | — | 3 |
| 0b | 1 | 0b-1 Journal read API | F-02 | MVP | 2 | — | 1 |
| 0b | 2 | 0b-2a Student role: auth | F-03 | MVP | 1.5 | — | 2 |
| 0b | 3 | 0b-2b Student role: core | F-03 | MVP | 1.5 | — | 3 |
| 0b | 4 | 0b-2c Student role: web | F-03 | MVP | 1 | 5204 | 12 |
| 0b | 5 | 0b-3a Notification kinds, router, preferences | F-04 | MVP | 2 | — | 4 |
| 0b | 6 | 0b-3b Inbox and live relay | F-04 | MVP | 1.5 | — | 5 |
| 0b | 7 | 0b-4a PDF convert endpoint | F-05 | MVP | 1 | — | 6 |
| 0b | 8 | 0b-4b Reports module | F-05, D-05 | MVP | 2 | — | 7 |
| 0b | 9 | 0b-4c Documents web and file plumbing | F-05, M-03 | MVP | 1.5 | 5209 | 13 |
| 0b | 10 | 0b-5a Importer assist and demo AI provider | F-06 | MVP | 2 | — | 8 |
| 0b | 11 | 0b-5b Core assist and PII masking | F-06 | MVP | 2 | — | 9 |
| 0b | 12 | 0b-5c AI web components | F-06 | MVP | 1 | 5212 | 14 |
| 0b | 13 | 0b-6a Responsive primitives and role nav | F-07 | MVP | 2 | 5213 | 10 |
| 0b | 14 | 0b-6b Viewport matrix harness | F-07 | MVP | 1.5 | 5214 | 11 |
| 0b | 15 | 0b-7 Diploma seed v1 | F-08 | MVP | 2 | — | 15 |
| 1 | 1 | 1-1a КП backend | J-01 | MVP | 2 | — | 1 |
| 1 | 2 | 1-1b КП web, grid owner | J-01, J-06 flash | MVP | 2 | 5302 | 10 |
| 1 | 3 | 1-2a Now/today API and SSE relay | J-05, J-06 | MVP | 1.5 | — | 2 |
| 1 | 4 | 1-2b Offline roll call web | J-05, J-06 | MVP | 2 | 5304 | 11 |
| 1 | 5 | 1-3a Student accounts | S-01 | MVP | 1.5 | — | 3 |
| 1 | 6 | 1-3b Claim codes | S-02 | Later | 2 | 5306 | 17 |
| 1 | 7 | 1-3c Student access web | S-01, M-01 | MVP | 1.5 | 5307 | 12 |
| 1 | 8 | 1-4a Student Telegram binding | S-03 | MVP | 1.5 | — | 4 |
| 1 | 9 | 1-4b Profile and Telegram link | P-01, S-03 | MVP | 2 | 5309 | 13 |
| 1 | 10 | 1-4c Preferences matrix | P-03 | MVP | 1 | 5310 | 14 |
| 1 | 11 | 1-5a Curator I backend | C-01, C-02, C-03, C-06 store | MVP | 2 | — | 5 |
| 1 | 12 | 1-5b Curator I web | C-01, C-02, C-03 | MVP | 2 | 5312 | 15 |
| 1 | 13 | 1-6a Roster import backend | S-10 | MVP | 2 | — | 6 |
| 1 | 14 | 1-6b Roster import web | S-10, M-01 | MVP | 1.5 | 5314 | 16 |
| 1 | 15 | 1-7a Rating engine backend | R-01 | MVP | 1.5 | — | 7 |
| 1 | 16 | 1-7b Rating config web | R-01 | MVP | 1.5 | 5316 | 9 |
| 1 | 17 | 1-8 Coursework phone fixes | M-01 | Later | 2 | 5317 | 18 |
| 1 | 18 | 1-9 Journal visibility | S-05, S-06 | MVP | 1.5 | — | 8 |
| 2 | 1 | 2-1a Topic plan backend | J-02 | Later | 2 | — | 9 |
| 2 | 2 | 2-1b Grid II, grid owner | J-08, S-05 teacher side, J-07 menu | MVP | 2 | 5402 | 5 |
| 2 | 3 | 2-1c Topic plan web | J-02 | Later | 2 | 5403 | 13 |
| 2 | 4 | 2-2 Phone gradebook | J-09 | MVP | 2 | 5404 | 6 |
| 2 | 5 | 2-3a Student reads | S-05, S-06 | MVP | 2 | — | 1 |
| 2 | 6 | 2-3b Cabinet schedule, ICS, notify internals | S-04, S-07 | MVP | 2 | — | 2 |
| 2 | 7 | 2-3c Student cabinet web | S-04, S-05, S-06 | MVP | 2 | 5407 | 7 |
| 2 | 8 | 2-4a Student digests and substitution push | S-07, S-03 menus | MVP | 2 | — | 3 |
| 2 | 9 | 2-4b Notification centre web | P-04 | MVP | 1.5 | 5409 | 8 |
| 2 | 10 | 2-5a Curator II backend | C-04, C-05, C-06 | MVP | 2 | — | 4 |
| 2 | 11 | 2-5b Curator II web | C-04, C-05, C-06 | MVP | 2 | 5411 | 10 |
| 2 | 12 | 2-6a Avatars and sessions backend | P-02, P-05 | Later | 2 | — | 11 |
| 2 | 13 | 2-6b Avatars and sessions web | P-02, P-05 | Later | 1 | 5413 | 14 |
| 2 | 14 | 2-7a Gradebook exports | J-07 | MVP | 2 | — | 12 |
| 2 | 15 | 2-7b Teacher timesheet | D-04 | Later | 1.5 | 5415 | 15 |
| 3 | 1 | 3-1a Finals, lock, debts backend | J-03, J-04, J-13 | MVP | 2 | — | 1 |
| 3 | 2 | 3-1b Finals web and tablet, grid owner | J-03, J-09 tablet, J-13 | MVP | 2 | 5502 | 3 |
| 3 | 3 | 3-2a Extra points and forecast backend | R-03, S-08 | Later | 2 | — | 4 |
| 3 | 4 | 3-2b Student rating page and claims web | R-03, S-08 | Later | 2 | 5504 | 10 |
| 3 | 5 | 3-3a Reminders and curator alerts | J-11, C-07 | Later | 2 | — | 5 |
| 3 | 6 | 3-3b Curator access panel | C-08 | Later | 1.5 | 5506 | 11 |
| 3 | 7 | 3-4a Attendance reports | D-01 | MVP | 2 | 5507 | 2 |
| 3 | 8 | 3-4b Journal health | J-10 | Later | 2 | 5508 | 12 |
| 3 | 9 | 3-5a Sheets migration backend | A-01 | Later | 2 | — | 6 |
| 3 | 10 | 3-5b Sheets migration wizard | A-01 | Later | 2 | 5510 | 13 |
| 3 | 11 | 3-6a Search and palette | P-06 | Later | 2 | 5511 | 7 |
| 3 | 12 | 3-6b Role homes and admin widget | P-07, D-08 | Later | 2 | 5512 | 14 |
| 3 | 13 | 3-7a NL ask and drafting backend | A-02, A-03 | Later | 2 | — | 8 |
| 3 | 14 | 3-7b Ask page and draft button | A-02, A-03 | Later | 1.5 | 5514 | 15 |
| 3 | 15 | 3-8a Google Classroom backend | I-01 | Later | 2 | — | 16 |
| 3 | 16 | 3-8b Classrooms web | I-01 | Later | 1.5 | 5516 | 18 |
| 3 | 17 | 3-8c Teacher Google grant for Classroom | I-01 | Later | 1.5 | — | 17 |
| 4 | 1 | 4-1a Rating snapshots and official lists | R-02, D-03, S-08 | MVP | 2 | — | 1 |
| 4 | 2 | 4-1b Rating approval web | R-02, D-03, S-08 | MVP | 1.5 | 5602 | 4 |
| 4 | 3 | 4-2a Statement and debts backend | D-02, C-09, S-09, C-06 | MVP | 2 | — | 2 |
| 4 | 4 | 4-2b Statement and debts web | D-02, C-09, S-09 | MVP | 2 | 5604 | 5 |
| 4 | 5 | 4-3a Pedrada report and report finder | D-06, D-07 | Later | 2 | 5605 | 7 |
| 4 | 6 | 4-3b Curator pulse | C-10 | Later | 1.5 | 5606 | 8 |
| 4 | 7 | 4-4a Telegram III: debts, rating, КП | S-07, C-07, S-08 | Later | 2 | — | 3 |
| 4 | 8 | 4-4b Telegram III: claims, weekly summary, Classroom codes | R-03, S-11, I-01 | Later | 2 | — | 9 |
| 4 | 9 | 4-5a Palette ask mode | A-02 | Later | 1 | 5609 | 10 |
| 4 | 10 | 4-5b Polish and phone exports | M-02, M-03 | MVP | 2 | 5610 | 6 |
| 4 | 11 | 4-5c PWA push (optional) | S-12 | Later | 2 | 5611 | 11 |
| 5 | 1 | 5-1 Responsive sweep | M-04 | MVP | 2 | 5701 | 1 |
| 5 | 2 | 5-2 Cross-role journeys and parity | J-12, M-04 | MVP | 2 | 5702 | 2 |
| 5 | 3 | 5-3 Real stand verification | M-04 | MVP | 2 | — | 3 |

---

### Wave 0a — Seams, stand, office-docs (5 lanes, all MVP)

Starts at G0. Lanes are independent; ownership is disjoint by construction.

**0a-1 «Diploma stand»** — F-01
- Owns: `scripts/dev-stack.sh`, `infra/docker-compose.yml`, `infra/docker-compose.{google-mock,lan,no-telegram}.yml`,
  `docs/RUNNING.md` (new section «Diploma stand»), `.env.example` (documented keys, no values).
- Compose: `name: ${ROZKLAD_PROJECT:-rozklad}`; images `rozklad/<svc>:${ROZKLAD_IMAGE_TAG:-dev}`; network
  `subnet: ${ROZKLAD_SUBNET:-172.29.0.0/16}`, `ip_range: ${ROZKLAD_IP_RANGE:-172.29.1.0/24}`,
  `gateway: ${ROZKLAD_GATEWAY:-172.29.0.1}`; `AUTH_TRUSTED_PROXIES: ${ROZKLAD_IP_RANGE:-172.29.1.0/24}`. Pre-declare
  every diploma env var with an empty-safe default so later lanes never edit compose: core
  `APP_JOURNAL_GRADE_MAX`, `APP_SERVICES_NOTIFICATION_URL`, `APP_SERVICES_IMPORTER_URL`, `AVATAR_URL_KEY`; auth
  `AVATAR_URL_KEY`; importer `APP_AI_DEMO_FALLBACK`; notification `TELEGRAM_CHAT_ALLOWLIST`. Defaults keep the
  coursework stand byte-for-byte equivalent (`docker compose config` diff only in names when the vars are unset).
- Script: `project` = `$ROZKLAD_PROJECT`, else `ROZKLAD_PROJECT=` from `.env`, else `rozklad`; passed as `-p` and
  exported. Every `rozklad-<svc>-1` → `$project-<svc>-1`, `rozklad_default` → `${project}_default`,
  `recreate_old_network` checks the project's own `ROZKLAD_IP_RANGE`. Guards: (1) on branch `diploma` or `lane/*`
  with project `rozklad` → refuse («курсові томи належать курсовому стенду»); (2) `up` refuses while another
  `rozklad*` project has running containers and prints `docker compose -p <other> stop`; (3) `reset-data`,
  `reset-auth` print the project and refuse `rozklad` from a diploma worktree. New subcommands: `prune`
  (`docker image prune -f` + `docker builder prune -f --filter until=24h`, run at the end of a building `up`),
  `seed-diploma [step…]` (runs `scripts/seed_diploma/run.py` when present, else says «ще немає»), `config` (prints
  project, network, subnet, image tag). Before choosing 172.30.0.0/16 the lane checks `docker network inspect` of all
  networks for overlap and documents the chosen range.
- Tests: `bash -n`; `scripts/dev-stack.sh config` for both projects; `docker compose -p rozklad config` equals the old
  rendering except comments. The lane may start the diploma stand once (`--no-telegram`) after confirming the
  coursework stand is stopped, then `down` (never `-v`).
- Done: the diploma stand comes up healthy on 8088 and `status` shows `rozklad-diploma`; `docker volume ls` still
  lists the coursework volumes with unchanged `CreatedAt`; the coursework images keep their image ids.

**0a-2 «Web seams»** — F-01, J-12 (list)
- Owns: `web/src/app/routes.ts` → `web/src/app/routes/{index.ts, public.routes.ts, admin.routes.ts, teacher.routes.ts,
  journal.routes.ts}` and `routes.test.ts`; import sites of `@/app/routes`; `api/types.ts` (only `Role += 'STUDENT'` and the
  three §5.9 SSE events in `ServerEventMap`, so later lanes use the existing `useServerEvent` without editing types);
  `layouts/RootLayout.tsx`, new `layouts/StudentLayout.tsx` (header, `<Outlet/>`, safe-area padding,
  `<BottomTabBar layout="student"/>`); `components/shell/BottomTabBar.tsx` (accepts `student`); `docs/UI.md`
  (conventions of §4.1 and §4.4); new `docs/diploma/SHEETS-PARITY.md` (Appendix A); `web/e2e/parity/README.md`.
- `index.ts` collects `import.meta.glob('./*.routes.ts', { eager: true })`, sorts by a `rank` field, keeps `ROUTES`,
  `ACTIVE_ROUTES`, `navFor` for callers. `LayoutKind += 'student'`. Route meta gains `nav.roles?: Role[]`,
  `nav.tab?: 'primary' | 'more'`, `nav.when?: (me: MeProfile) => boolean` (for the derived curator via
  `extensions.curatedGroups`); `navFor(layout, ctx?)` filters by role and `when`.
- Tests: `routes.test.ts` (unique ids/paths across files, role and `when` filters), lint, typecheck, vitest of touched
  files, existing `e2e/shell.spec.ts` on its two projects.
- Done: the app behaves as before at 360 and 1440 (header nav, bottom tabs, Ctrl+K pages).

**0a-3 «Module seams»** — F-01
- Owns: new core packages `curator`, `cabinet`, `rating`, `reports`, `assist`, `search` (each `package-info.java` with
  `allowedDependencies` from §5.1 and one public interface: `CuratorQueries`, `CabinetQueries`, `RatingQueries`,
  `ReportCatalog`, `AssistFacade`, `SearchQueries`); `ModularityTests` (18 modules); `ArchitectureRulesTest` (base and
  controller package lists += 6; coursework ↛ all 8 diploma modules; new rule `diplomaModulesUseJournalAndContingentThroughApi`
  (no `@Entity`/`Repository` of journal or contingent from the six); leaf rule: nothing depends on `reports`,
  `cabinet`, `search`; outbound HTTP only via `shared.http`, with `identity.internal` exempted until Integration 0a
  removes the exemption after merging 0a-4, which migrates `AccountsApiConfig`); `journal/package-info.java` and
  `contingent/package-info.java` (Javadoc: other modules read through `JournalQueries`/`ContingentQueries`);
  `identity/UserProfileContributor.java`, `identity/ProfileContribution.java`, `identity/UserProfile.java`
  (`extensions`), `identity/web/MeController` (merge) (§5.2).
- Tests: `ModularityTests`, `ArchitectureRulesTest`, a `MeController` slice test (no contributors → JSON unchanged;
  two contributors merged).
- Done: `mvn -pl services/core -am test -Dtest='ModularityTests,ArchitectureRulesTest,MeController*'` green.

**0a-4 «Security and config seams»** — F-01
- Owns: auth `application.yml` (`rozklad-core` roles, Flyway `out-of-order: ${FLYWAY_OUT_OF_ORDER:true}`) and auth
  `ProdGuard` (prod still requires the core client secret); `Roles.java` in core (`STUDENT`, `SERVICE_CORE`),
  notification and importer (`SERVICE_CORE`); new core `shared/http/ServiceRestClients.java`;
  `identity/internal/AccountsApiConfig.java` (migrated to it); core `SecurityConfig.java` (table §5.3); new
  `SecurityMatrixIT` + `security-matrix/{coursework,contingent,journal}.csv`; `shared/sse/SseEventTypes.java` (§5.9);
  core `application.yml` (`spring.servlet.multipart.max-file-size: 20MB`, `max-request-size: 21MB`,
  `app.services.notification-url`, `app.services.importer-url`, `app.services.timeout: 10s`); notification and importer
  `application.yml` (Flyway out-of-order; notification multipart 21 MB for convert) and their `SecurityConfig` (§5.3);
  gateway `PrivatePathFilter` + its test; the deploy Caddy route test if it lists private paths.
- Tests: `SecurityMatrixIT`, `PrivatePathFilterTest`, notification and importer security slice tests, the existing
  accounts-API IT of identity (by name).
- Done: matrix green for all current endpoints; `/api/import/ai/assist/x` from outside → 404 at the gateway;
  a core token with SERVICE_CORE reaches notification `/api/internal/documents/**` in a slice test.

**0a-5 «Office-docs library»** — F-05
- Owns: new `libs/office-docs/**`, root `pom.xml` (module + dependencyManagement entry), `.github/workflows/ci.yml`,
  `sonar-project.properties`.
- `ReportDocument` blocks: Title, KeyValueHeader, Table (grouped headers, row styles, separator rules after row N,
  column widths), Paragraph, Signatures, PageBreak, Watermark («ЧЕРНЕТКА»); `DocxReportWriter`; `XlsxReportWriter`
  (XSSF, SXSSF above 1,000 rows; frozen panes, real dates/numbers, fills, print setup, legend sheet, sheet names
  ≤ 31 chars). Times New Roman (DEC-12). `poi-ooxml` from the parent-managed version (no new library).
- Tests: round-trip reopen with XWPF/XSSF (grid widths, merges, fonts, orientation, freeze, cell types, Cyrillic);
  SXSSF 2,000 rows; watermark present.
- Done: `mvn -q -pl libs/office-docs test` green; a sample DOCX and XLSX written to the OS temp dir open in Word/Excel
  (LibreOffice is fine) with Cyrillic intact.

**Integration 0a** — merge 0a-3, 0a-4, 0a-5, 0a-2, 0a-1. Writes `docs/ARCHITECTURE.md` (modules table §5.1,
migration ranges §6, security §5.3/§5.4), `CHANGELOG-DIPLOMA.md`. Creates the diploma `.env` (§3), brings up the
diploma stand with build, `prune`, runs `seed` (coursework data). Walk: public schedule, teacher sign-in, admin
pages and the existing gradebook at 360 and 1440 behave as on the coursework stand.

---

### Wave 0b — Foundations and demo seed (15 lanes, all MVP)

Ownership: `journal/**` → 0b-1. `services/auth/**`, `infra/dev/demo-users.env` → 0b-2a. Core `contingent/**`,
`identity/internal/{AccessService,InviteService}.java` → 0b-2b. Web `auth/**`, `hooks/useCurrentUser*`, `api/me.ts`,
`mocks/handlers/me.ts`, `layouts/StudentLayout.tsx`, `app/routes/student.routes.ts`, `pages/student/**`,
`e2e/support/mock-auth.ts` → 0b-2c. Notification (except `documents/**`, `inbox/**`) incl. its `SecurityConfig` and
`application.yml`, web `api/notify-preferences.ts` → 0b-3a. Notification `inbox/**`, `libs/contracts`, contract docs,
core `shared/messaging/**` (new relay file only), web `api/inbox.ts` → 0b-3b. Notification `documents/**`,
notification `Dockerfile` → 0b-4a. Core `reports/**`, `services/core/pom.xml` → 0b-4b. Web `lib/files.ts`,
`components/documents/**`, `pages/admin/DocumentsPage.tsx`, `documents.routes.ts`, `api/reports.ts` → 0b-4c.
`services/importer/**` → 0b-5a. Core `assist/**`, core test `support/PiiCanary*` → 0b-5b. Web `components/ai/**`,
`api/assist.ts`, the admin AI-usage page → 0b-5c. Web `components/ui/**`, `components/shell/**`,
`layouts/{Teacher,Admin}Layout.tsx`, nav meta in the four 0a route files, `web/DESIGN.md`, `pages/dev/**` → 0b-6a.
`web/playwright.config.ts`, `web/e2e/support/layout.ts`, `web/e2e/responsive*`, `web/e2e/shell.spec.ts`, `web/e2e/parity/**`,
`web/package.json` + lockfile (devDependency `@axe-core/playwright`) → 0b-6b. `scripts/seed_diploma/**` → 0b-7.

**0b-1 «Journal read API»** — F-02
- Goal: every later module reads the journal through one public API and reacts to its events.
- Public `JournalQueries` + records in the journal base package: `gradebooksOfGroup(groupId, semesterId)`;
  `gradebooksVisibleTo(teacherId, semesterId)` (owner, substitute, curator); `gradeAggregates(groupId, semesterId)` →
  (studentId, gradebookId, disciplineId, average, gradedCount, lastControlPeriod, twos, notCertified);
  `absenceHours(groupId, from, to)` → (studentId, date, pair, disciplineId, hours, excused=false until 1-9);
  `studentAbsences(studentId, from, to)`; `pendingAttendance(teacherId, date)`, `pendingAttendanceOn(date)`;
  `fillStats(scope, from, to)`; `readersOf(gradebookId)` (owner, substitute and curator account ids). Rules: hours =
  `mark.absence_hours ?? AccountingQueries.hoursPerPair()`; ACTIVE LESSON columns only; inside membership spans;
  keyed by (student, date, pair) so streams and merged subgroups count once; averages via `GradeAverages` honouring
  `MarkAverageMode` and `counts_in_average`. No names in records (ids only).
- Events (§5.9): `JournalEntriesChanged` from `EntryBatchService`, `JournalHistoryService.restore`,
  `CustomColumnService`, `StudentLabelService`; `JournalStructureChanged` from `ColumnSync` (moves, orphans) and
  dictionary edits. `GradebookDto.hoursPerPair` added (for client-side row summaries). Grade scale
  `app.journal.grade-min/max` (code default 1..12; the stand sets 5, DEC-01); MSW mocks keep the code default.
- Shared fixture `testdata/journal-averages.json` (repo root) for JUnit now and vitest later.
- Tests: `JournalEventsScenarioIT` (Modulith `Scenario`: one batch → one event after commit), `JournalQueriesShapeTest`
  (no String name components), `JournalQueriesIT` (≤ 3 statements per call at 30 × 15 × 200; cancelled and orphaned
  excluded, «в» not an absence, membership ending mid-month, subgroup columns, stream counted once), `GradeAveragesTest`.
- Done (stand): the gradebook loads and saves as before; with grade max 5 typing 7 is refused in Ukrainian.

**0b-2a «Student role: auth»** — F-03
- `V1_200__account_role_student`; `Roles.STUDENT`, `Roles.STAFF = {ADMIN, TEACHER}` replacing `HUMAN` where password
  self-service, invites and password links are decided (`OwnAccountSecurityConfig`, `AccountAdministration`,
  `InternalAccountsController`, `DemoSeed`); STUDENT + staff on one account → 409 `ROLE_COMBINATION_FORBIDDEN`
  (DEC-15); `GET /internal/accounts?role&excludeRole&ids&page` (returns `avatarVersion`, `avatarHidden` later);
  `POST /internal/accounts/batch` (≤ 200, idempotent by core-chosen id). Demo seed only: `student1..3` with fixed
  UUIDs (listed in `infra/dev/demo-users.env`) and passwords; `ProdGuard` refuses the demo seed outside http issuers
  (test it with student accounts too). Password self-service is refused for STUDENT (the demo seed sets passwords
  directly).
- Tests: `GoogleAllowlistTest` (student bound by e-mail; consumer gmail and hd mismatch refused), role-combination
  test, `InternalAccountsControllerIT`, `ProdGuardTest`.
- Done: covered by 0b-2c's Done.

**0b-2b «Student role: core»** — F-03
- `contingent/CurrentStudent` and `ContingentQueries.studentByAccount(accountId)` (§5.2);
  `contingent/internal/StudentProfileContributor`; `PUT /api/admin/students/{id}/account {accountId, version}` (link
  an existing account; 409 when the account is staff or linked elsewhere); `AccessService` asks auth with
  `excludeRole=STUDENT`; `InviteService` refuses STUDENT (422 `STUDENT_GOOGLE_ONLY`); `security-matrix/0b-2b.csv`.
- Tests: `CurrentStudentIT` (`requireStudentId` 403 code), `MeStudentIT` (`/api/me` for STUDENT ≤ 3 statements with
  `extensions.student`), STUDENT → `/api/admin/**` and `/api/me/journal/**` 403 (matrix), `AccessServiceTest`,
  `InviteServiceTest`.

**0b-2c «Student role: web»** — F-03
- `auth/roles.ts` (`KNOWN_ROLES` += STUDENT), `useCurrentUser().isStudent` and `curatedGroups` from `extensions`;
  post-login STUDENT → `/s`; `RoleGate` sends STUDENT away from `/me` and `/admin` with a toast; `StudentLayout`
  polish; `student.routes.ts` with `/s` placeholder «Сьогодні» (`pages/student/TodayPage.tsx`); `api/me.ts` fields;
  MSW `mocks/handlers/me.ts`; `e2e/support/mock-auth.ts` STUDENT role. Design pass (§4.4): the student shell is the
  first student surface; set its tone in the handoff.
- Tests: redirect and gate vitest; e2e student landing on `phone-390` (project from 0b-6b; until merged use `mobile`).
- Done (stand): `student1` signs in with a password → `/s` with the student bar at 360; `/admin` returns to `/s`;
  teacher and admin sign-in unchanged; «Доступи» lists no students.

**0b-3a «Notification kinds, router, preferences»** — F-04
- `NotificationKind` (superset of `EmailKind`, names kept) with **all** diploma kinds pre-declared so later lanes
  never edit the enum: `STUDENT_GRADES_DIGEST`, `STUDENT_SUBSTITUTION`, `STUDENT_CONTROL_PERIOD`, `STUDENT_DEBT`,
  `STUDENT_RATING_PUBLISHED`, `STUDENT_WEEKLY`, `CLAIM_SUBMITTED`, `CLAIM_DECIDED`, `JOURNAL_REMINDER`,
  `CURATOR_DAILY`, `CURATOR_THRESHOLD`, `CURATOR_DEBTS`, `DOCUMENT_READY`; each with audience, `personal` flag (§5.6),
  per-channel defaults INAPP/TELEGRAM/EMAIL, switchable, digest modes.
- `ChannelRouter.decide(account, kind, now)` with quiet hours and the personal-data invariant; `V101__notification_preference`
  backfilled from e-mail preferences; `GET/PUT /api/notify/preferences/me` (`version`, 409 `PREFERENCES_CHANGED`);
  `/api/notify/email/me` stays as a facade; telegram sender: allowlist (§5.6) and re-check before send, then
  `telegram_allowlist_enforced=1` in `scripts/dev-stack.sh` (until then the diploma stand never starts Telegram);
  `bot/InlineQueries` without per-student data; group-chat answer for personal menus; `BotMenuItem` SPI
  (`bot/menu/**`) so later lanes add menu entries as new files.
- Web: `api/notify-preferences.ts` (`notifyPreferenceKeys`, hooks) + `mocks/handlers/notify-preferences.ts`.
- Tests: `ChannelRouterTest` (defaults, overrides, quiet hours, non-switchable security kinds, personal kind never to
  GROUP_CHAT/ADMIN_CHAT/SUBSCRIBER), `PreferencesIT` (stale PUT 409, GET 1 statement), `TelegramAllowlistTest`,
  `AdminChatInGroupIT`, `InlineQueriesTest`.
- Done (stand): «Сповіщення» page still loads and saves e-mail toggles.

**0b-3b «Inbox and live relay»** — F-04
- `V102__inbox_item`; `GET /api/notify/inbox?cursor&limit`, `GET …/unread-count`, `POST …/{id}/read`,
  `POST …/read-all`; `InboxWriter.write(accountId, kind, title, body, link, dedupKey)`; 90-day retention.
- Contract `InboxChanged v1 {accountId, unread}` in `libs/contracts` + `docs/CONTRACTS.md` +
  `docs/CHANGELOG-CONTRACTS.md` (this lane owns them in 0b); also pre-declares the record
  `RatingSnapshotPublished v1 {snapshotId, studentIds}` (no publisher yet; 4-1a publishes, 4-4a consumes); core `shared/messaging/InboxChangedRelay` →
  `SseAfterCommit.sendToUser(…, "inbox.changed", {unread})`.
- Web: `api/inbox.ts` (`inboxKeys`, hooks) + `mocks/handlers/inbox.ts`. No pages yet (2-4b).
- Tests: `InboxIT` (isolation, keyset paging, dedup on redelivery, retention), contract serialisation test,
  `InboxChangedRelayIT` (only the addressed user's stream).
- Done (stand): DevTools shows `GET /api/notify/inbox` 200 for a teacher and a student.

**0b-4a «PDF convert endpoint»** — F-05
- Notification `documents/DocumentsInternalController` `POST /api/internal/documents/convert` (docx|xlsx → pdf|png
  page, ≤ 20 MB, 413 above) on `LibreOfficeConverter` (+ calc filter) and `PdfPngRenderer`; `Dockerfile` adds
  `libreoffice-calc-nogui`; fonts with a Times New Roman metric alias (Liberation Serif).
- Tests: controller test with `FakePdfConverter`, SERVICE_CORE only (slice), size limit; real soffice IT only with
  `SOFFICE_PATH`.

**0b-4b «Reports module»** — F-05, D-05
- `V2_600__report_job` (job + `file bytea`, `params jsonb`, `data_revision`, 7-day retention job; DEC-42),
  `V2_601__report_signatory`; `ReportKind`, `ReportBuilder` SPI, `ReportCatalog`, `ReportAccess` (admin all; curator
  own group; teacher own gradebooks; student own documents), `DocumentJobService` (bounded executor; SSE
  `documents.ready` via `sendToUser`), `DocumentStore`, `PdfClient` (via `ServiceRestClients`, SERVICE_CORE).
  Endpoints: `GET /api/admin/reports/catalog`, `POST /api/admin/reports/{kind}?format=` (200 file | 202 job),
  `GET /api/admin/reports/jobs/{id}`, `…/file`, `…/preview.png?page=`; mirrored under `/api/me/reports/**` and
  `/api/student/me/documents/**`; 503 `CONVERTER_UNAVAILABLE` for PDF only. First builder `GroupRosterBuilder` (D-05)
  from `ContingentQueries.studentsOn`. `services/core/pom.xml` adds `office-docs` and `poi-ooxml` explicitly.
  `OrderDocxRenderer` is not refactored (DEC-11). `security-matrix/0b-4b.csv`.
- Tests: `ReportAccessTest` (curator other group 403), `DocumentJobIT` (to DONE, retention), `GroupRosterBuilderTest`,
  `PdfClientTest` (WireMock: 503 path, service token sent).

**0b-4c «Documents web and file plumbing»** — F-05, M-03
- `lib/files.ts` (§5.5) with tests (object URL revoked, iOS fallback branch, Web Share branch);
  `components/documents/{DownloadMenu, DocumentPreview, ParamsSheet}`; `api/reports.ts` + `mocks/handlers/reports.ts`;
  `pages/admin/DocumentsPage.tsx`; `documents.routes.ts` (nav «Документи», `more` on phones). Phone: one-column cards,
  params in a bottom sheet, preview fits width. Design pass (§4.4); wow moment: the live PNG preview.
- Done (stand): admin `/admin/documents` → «Список групи» of a seeded group → PNG preview with Cyrillic → DOCX, XLSX
  and PDF download; no side scroll at 360; with notification stopped PDF shows a Ukrainian 503 toast while DOCX works.

**0b-5a «Importer assist and demo AI provider»** — F-06
- `V100__ai_purpose_assist` (mandatory: widens `ck_ai_usage_purpose`, adds `provider`); `AiPurpose` +=
  `STUDENT_LIST_LAYOUT, PROGRAM_TOPICS, SHEETS_COLUMN_ALIGN, NL_QUERY, REPORT_INTENT, GROUP_SUMMARY, TEXT_DRAFT,
  PED_COUNCIL_NARRATIVE` (all now); `AiExtractionService.complete(purpose, instruction, schema, type)` extracted from
  the private call; `ai/purpose/AssistPurposeSpec` SPI (prompt, schema, model, effort, daily cap); `DemoAiAdapter`
  and the `app.ai.demo-fallback` switch in `AiConfig` (§5.7) with `src/main/resources/ai-demo/<purpose>.json` for
  every purpose (synthetic, deterministic); `FakeAiAdapter` reads `src/test/resources/ai-fake/<purpose>.json`;
  `assist/AssistController` `POST /api/import/ai/assist/{purpose}` (SERVICE_CORE); `AssistPayloadGuard` (§5.7, with the
  hashed deny-list).
- Tests: guard unit (single surname via hash list, e-mail, phone, digits, triples, initials); `AssistControllerIT`
  with the fake provider (usage rows, 422 before any provider call, 429 budget); `AiConfigTest` (key → Anthropic,
  no key + demo flag → demo, no key → disabled).

**0b-5b «Core assist and PII masking»** — F-06
- `V2_700__assist_suggestion` (masked output only, 7-day TTL), `V2_701__assist_purpose_setting` (versioned switches,
  DEC-10 defaults); public `AssistFacade`; `RosterMasker`, `PseudonymMap` (per request, memory only),
  `SmallCountSuppressor`, diminutives dictionary (`assist/internal/names-diminutives.txt`); `ImporterAssistClient`
  (via `ServiceRestClients`, 10 s); `GET /api/capabilities` (`ai.mode` per purpose, §5.7);
  `GET/PUT /api/admin/assist/purposes` (version, 409); ProblemDetails `AI_DISABLED` 503, `AI_BUDGET_EXCEEDED` 429,
  `AI_PAYLOAD_REJECTED` 422, `AI_ANSWER_INVALID` 502; test support `PiiCanary`; `security-matrix/0b-5b.csv`.
- Tests: `RosterMaskerTest` on generated rosters (case endings, apostrophes, double surnames, diminutives, initials),
  `SmallCountSuppressorTest`, `AssistFacadeIT` with a stubbed importer + `PiiCanary`, disabled path, 409 on purposes.

**0b-5c «AI web components»** — F-06
- `components/ai/{AiSuggestionPanel, AiBadge}` («ШІ-пропозиція · імена студентів не передаються»; «Демо-ШІ» when
  `mode=DEMO`), `api/assist.ts` + `useCapabilities`, mocks; admin AI page: per-purpose usage breakdown and the purpose
  switches (`/admin/ai`, own route file `ai.routes.ts`). Design pass (§4.4).
- Done (stand): `/dev/kitchen-sink` (rows added by Integration 0b from this lane's handoff; `pages/dev/**` is
  0b-6a's) shows the panel states at 360 and 1440; `/admin/ai` lists purposes
  with «Демо-ШІ» when no key is set.

**0b-6a «Responsive primitives and role nav»** — F-07
- `components/ui/{ResponsiveTable, BottomActionBar, StickySubHeader, FilterSheet, ActionSheet}`; `MoreMenu` as a
  Drawer on coarse pointers < 768; `Dialog` becomes a sheet below `md` (768) like Drawer; `BottomTabBar` ≤ 4 primary
  tabs + «Ще» (Drawer with `more` routes, profile link when the route exists, theme, sign-out) for teacher, student,
  admin; AdminLayout renders the bar below `lg`; nav meta per DEC-17 in the four 0a route files; UserMenu «Профіль»
  (when the route exists); `web/DESIGN.md` §11 documents the primitives **and the design direction for the new
  surfaces** (student cabinet, profile, curator, documents: tone, density, colour roles, one wow moment each);
  kitchen sink rows.
- Tests: vitest per primitive (matchMedia mock, aria, focus return); `navFor` ≤ 4 primary per role combination.
- Done (stand): at 360 a teacher sees «Сьогодні · Журнал · Розклад · Ще» with Відсутності, Побажання, Сповіщення under
  «Ще»; admin at 360 has a bottom bar; a dialog at 700 px opens as a sheet.

**0b-6b «Viewport matrix harness»** — F-07
- Playwright projects `phone-360` (360×780), `phone-390` (390×844, touch), `phone-412` (412×915), `tablet-768`
  (768×1024, touch), `desktop` (1440×900); heavy specs tagged `@desktop`; `e2e/shell.spec.ts` updated from
  `project.name === 'mobile'` to the phone projects; `e2e/support/layout.ts` (`expectNoHorizontalOverflow` listing
  offenders, `expectNotUnderTabBar`, `waitForSettled`, `snap`, `checkA11y` via `@axe-core/playwright`, devDependency
  approved); `e2e/responsive.spec.ts` discovers `e2e/responsive/*.pages.ts` (`{path, role, heading, open?, dark?,
  landscape?}`) and re-checks overflow inside opened sheets; `npm run e2e:responsive`; screenshots in gitignored
  `test-results/responsive`. Baseline rows for all coursework pages; known failures `fixme` with the M-01 list.
  Default `npm run e2e` runs `phone-360` + `desktop` only. Writes the phase-1a parity specs SP-01..SP-08
  (Appendix A) in `web/e2e/parity/`.
- Done: `npm run e2e:responsive` green (with the listed `fixme`s) on all five projects.

**0b-7 «Diploma seed v1»** — F-08
- `scripts/seed_diploma/{run.py, names.py, client.py (reuses seed_demo.Client), steps/w0b_7_students.py,
  steps/w0b_7_journal.py}`, `scripts/seed_diploma/test_*.py`. Deterministic (`random.Random(20261120)`).
- Data: 3–4 existing groups (4КІ1 first) × 25–32 students with generated Ukrainian-looking names (surname, first name,
  patronymic from built-in lists, gendered endings; never real people; a `[demo]` marker is not shown but every
  e-mail is `@demo.rozklad.local`), subgroups, funding mix, one expelled and one on academic leave; curators
  (`krentsin` for 4КІ1, `nepyivoda` for another group); demo accounts `student1..3` linked via
  `PUT /api/admin/students/{id}/account`; journal entries from semester start to the stand date through the admin batch
  API with reason «демо-дані» (grades 1..5 with per-student tendencies, 3 at-risk students with many «н» and 2s,
  some lates). Later lanes add steps (КП periods, excuses, coefficients, closed semester, debts, claims).
- Tests: `test_names.py` (deterministic, no duplicates in a group), `test_steps.py` (idempotent plan on a fake client).
- Done (stand): `scripts/dev-stack.sh seed-diploma` twice → no duplicates; the 4КІ1 gradebooks show a semester of
  entries; `student1` sees «Сьогодні» placeholder; curator `krentsin` exists for 4КІ1.

**Integration 0b** — merge order per §9.0. Mounts: none beyond handoffs. Reseed the stand (`seed`, `seed-diploma`).
Walk all Done criteria of 0b at 360/390/768/1440.

---

### Wave 1 — КП, roll call, student access, profile, curator I, list import, rating engine (18 lanes)

Ownership: journal hot files (`GradebookDtos`, `GradebookReadService`, `ColumnSync`, `CustomColumnService`), new
`journal/internal/controlperiod/**`, calendar module, order `noteTemplate` → 1-1a. Web grid set (`GradebookGrid`,
`GradebookPage`, `GradebookToolbar`, `GradebookColumnList`, `CellEditor`, `grid-model.ts`, `api/gradebook.ts`,
`api/types.ts`, `api/queryKeys.ts`, `mocks/handlers/gradebook.ts`, `journal.routes.ts`, `MyGradebooksPage`,
`components/gradebook/**`) → 1-1b. New `journal/internal/now/**`, `journal/web/MyJournalNowController.java`,
`journal/internal/JournalSseRelay.java` → 1-2a. Web `api/live.ts`, `api/sse.ts`, `lib/offline/**`,
`pages/teacher/{AttendanceNowPage,MyDayPage}.tsx`, `components/attendance/**`, `attendance.routes.ts`, web
`package.json` + lockfile (`fake-indexeddb`) → 1-2b. Core `contingent/internal/account/**`,
`contingent/web/{AdminStudentAccountController,InternalNotifyStudentController}.java`, new
`identity/AccountProvisioning.java` + `identity/internal/AccountProvisioningImpl.java` → 1-3a. `services/auth/**`, core
`contingent/internal/claim/**`, `contingent/StudentClaim*.java`, `contingent/web/StudentClaimController.java`, web
`pages/public/ClaimPage.tsx`, `pages/admin/ClaimSlipPage.tsx`, `claims.routes.ts`, `api/page-cache-route.ts` → 1-3b.
Web `pages/admin/StudentsPage.tsx`, `components/contingent/StudentCard.tsx`, `api/contingent.ts`,
`mocks/handlers/contingent.ts`, `lib/inAppBrowser.ts`, `pages/auth/LoginPage.tsx`, `public.routes.ts` → 1-3c. Notification
`binding/**`, `bot/**`, `core/CoreClient|RestCoreClient` → 1-4a. Web `pages/profile/**`, `components/profile/**`,
`components/notifications/TelegramLink.tsx`, `components/teacher/TelegramConnect.tsx`, `profile.routes.ts` → 1-4b.
Web `pages/teacher/MyNotificationsPage.tsx`, `components/notifications/PreferencesMatrix*`, `notify-settings.routes.ts`
→ 1-4c. Core `curator/**`
→ 1-5a. Web `pages/curator/**`, `components/curator/**`, `api/curator.ts`, `curator.routes.ts` → 1-5b. Core
`contingent/internal/roster/**`, `contingent/RosterLayoutAdvisor.java`, `assist/internal/roster/**`,
`contingent/web/AdminStudentImportController.java`, importer `ai/purpose/**`,
`ai-demo/**`, `ai-fake/**` → 1-6a. Web `pages/admin/StudentsImportPage.tsx`,
`components/contingent/{PastePreview,SubgroupAssignment}`, `admin.routes.ts`, new `api/roster-import.ts` +
`mocks/handlers/roster-import.ts` (not `api/contingent.ts`, which is 1-3c's) → 1-6b. Core `rating/**` → 1-7a. Web
`pages/admin/RatingPage.tsx`, `components/rating/**`, `api/rating.ts`, `rating.routes.ts` → 1-7b. `docs/UI.md`,
`components/import/**`, `components/generation/**`, coursework admin pages listed in 1-8, `web/e2e/responsive/admin.pages.ts` → 1-8 (other
lanes add rows in their own `<area>.pages.ts`). `JournalQueries` +
impl, `MarkService`, `LabelService`, `EntryBatchService`, journal base entities `JournalMark`, `JournalLabel`,
`JournalEntry`, `JournalEntryAudit`, `EntrySource`, new `journal/StudentJournalQueries.java` → 1-9.

**1-1a «КП backend»** — J-01
- `V1_290__calendar_control_period_kind` (builtin «Контрольний період», fixed UUID, effect INFO, new
  `period_kind.public_note` default true, false for КП) and filters in `CalendarQueries.periodsOn`, order notes and
  `noteTemplate`; `V2_205__journal_control_period` (`control_period_config` with `version`, `control_period_source`);
  pure `ControlPeriodCalculator` (PERIOD_AUTO|EXPLICIT, include kinds, mark modes, HALF_UP|FLOOR|CEIL, decimals,
  minGrades → «н/а — замало оцінок»); `ControlPeriodService` (public facade `journal/ControlPeriods` for later
  readers); `ColumnSync` creates and moves CONTROL_PERIOD columns at the period end; listener for `CalendarEdited`;
  system columns bypass `requireCustomKind` (teachers still cannot create one);
  `GET/PUT /api/me/journal/columns/{cid}/computation` (409 stale, 422 `OVERRIDE_REASON_REQUIRED`);
  `GradebookDto.derived[] {columnId, studentId, value, overridden, reason}`; `?range=kp1|kp2|all`; read ≤ 12
  statements; config audited as CONFIG. `security-matrix/1-1a.csv`. Seed step `w1_1a_control_periods.py` (КП1 for
  all seeded courses, one override with a reason).
- Tests: calculator table tests; `JournalControlPeriodIT` (period created → column; moved → re-anchored, override
  kept; deleted → kept read-only); read budget; public `/g/…` notes and order notes without КП.

**1-1b «КП web, grid owner»** — J-01, J-06 (flash)
- Distinct КП column + HoverDetails; `components/gradebook/ControlPeriodDialog.tsx` (sources checklist, rounding, live
  preview, breakdown «4 = (5+4+3+4)/4 = 4,0 → 4», override with reason); toolbar range filter; phone: breakdown sheet
  from `GradebookColumnList`; vitest for `grid-model` against `testdata/journal-averages.json`. Live: on `journal.changed {gradebookId, revision}` (MSW-simulated here) it flashes
  changed cells, shows an inline conflict when the open editor's cell changed. It subscribes through the existing
  `useServerEvent('journal.changed', …)` (type pre-declared by 0a-2), so it needs nothing from 1-2b. Parity specs
  `e2e/parity/{kp-average,live-refresh}.spec.ts`. Design pass; wow moment: the breakdown sheet.
- Done (stand): admin adds a КП for course 4 in `/admin/calendar` → the 4КІ1 gradebook shows «КП1» at its end;
  unticking a column changes the value; override needs a reason; public notes do not mention КП; at 360 the
  breakdown opens as a sheet; a second tab flashes cells after a save in the first.

**1-2a «Now/today API and SSE relay»** — J-05, J-06
- `journal/internal/now/NowService`, `journal/web/MyJournalNowController`: `GET /api/me/journal/now` (current or next
  pair as a merged roster; OWNER or SUBSTITUTE; ≤ 8 statements) and `GET /api/me/journal/today`;
  `JournalSseRelay` on `JournalEntriesChanged`/`JournalStructureChanged` → `JournalQueries.readersOf` →
  `sendToUser(…, "journal.changed", {gradebookId, revision})`, the author's session skipped. `security-matrix/1-2a.csv`.
- Tests: `NowServiceIT` (current, between pairs → next, stream merge, substitute scope), `JournalSseRelayIT` (A writes →
  B and curator notified, unrelated teacher not, no names in payload).

**1-2b «Offline roll call web»** — J-05, J-06
- `lib/offline/{queue, snapshot, coalesce, flush}.ts` (IndexedDB, no runtime dependency; 24 h snapshot, 7-day ops,
  wiped on logout; DEC-19); `pages/teacher/AttendanceNowPage.tsx` at `/me/journal/now` (`attendance.routes.ts`):
  sticky pair header with countdown, ≥ 48 px rows, tap cycles present → «н» → «в», long press →
  `components/attendance/MarkPickerSheet.tsx`, «Усі присутні», sync badge with `aria-live`, conflict list;
  MyDayPage «Відмітити присутність»; `api/live.ts` adds default `journal.changed` invalidation (on a higher revision) and handles
  `inbox.changed` (sets the unread count). DevDependency `fake-indexeddb` (approved). Design pass; wow moment: the
  sync badge going from «3 не синхронізовано» to «усе збережено». Parity spec `e2e/parity/phone-roll-call.spec.ts`.
- Tests: vitest with fake-indexeddb (coalesce, expiry, backoff, conflicts); e2e `phone-390` offline → online with no
  duplicate audit rows (MSW).
- Done (stand, `--time 2026-11-20T10:00`): teacher at 390 opens `/me/journal/now`, marks three students offline, sees
  «3 не синхронізовано», goes online → synced; the grid in another tab flashes.

**1-3a «Student accounts»** — S-01
- Public `identity/AccountProvisioning` (role-agnostic: `ensureAccounts(batch of {accountId, email, role})`,
  `disable(accountId)`, `enable(accountId)`, `states(accountIds)` → NONE|GRANTED|SIGNED_IN|DISABLED). Core
  `contingent/internal/account/StudentAccountService` (lock per student, idempotent, 409 when the e-mail is a staff
  account), `AccountLifecycleJob` (disable after the 30-day grace, re-enable on return; DEC-20);
  `POST /api/admin/groups/{groupId}/student-accounts?dryRun=` (≤ 6 statements for 35 students),
  `POST|DELETE /api/admin/students/{id}/account`; DTO `accountState`; internal
  `GET /api/internal/notify/students/by-account/{accountId}` (for 1-4a; fixture
  `testdata/contracts/notify/student-by-account.json`). `security-matrix/1-3a.csv`.
- Tests: `StudentAccountServiceIT` with an in-memory provider (rerun idempotent, staff e-mail 409, lifecycle), dry-run
  budget, internal endpoint fixture test.

**1-3b «Claim codes»** — S-02 (Later)
- Core `V2_102__contingent_student_claim` (code hash, student, prepared account id, `version`, expires, revoked);
  `POST /api/admin/students/{id}/claim-code` and revoke (admin only here; curator issuance comes in 3-3b through the
  public `contingent/StudentClaims` facade this lane creates; DEC-21); `contingent/internal/claim/ClaimTicketClient`
  (own call to auth through `ServiceRestClients`, so it needs nothing from 1-3a); auth `V1_203__claim_ticket`,
  `POST /internal/accounts/claim-tickets`,
  `POST /auth/claim/start` (body, rate-limited, never logged), `GoogleAllowlist` claim branch (§5.8). Web
  `pages/public/ClaimPage.tsx` (`/claim#CODE`, phone-first, auto-uppercase, paste, «Ви — Прізвище І. з 4КІ1?»),
  `pages/admin/ClaimSlipPage.tsx` (A4 slip with QR, print CSS), `claims.routes.ts`; `/claim` excluded in
  `page-cache-route.ts` + unit test. QR rendering without a new dependency (small encoder in `lib/qr.ts` or an SVG
  from core). Seed step `w1_3b_claims.py` (one open code for a seeded student without an account). The
  «Відкрийте в браузері» banner on ClaimPage is mounted by Integration 1 (`lib/inAppBrowser.ts` is 1-3c's).
- Tests: claim race, expired/revoked 410, non-curator 403, log capture (code absent), auth IT with mock-oauth2-server,
  fragment cleared after read (vitest).
- Done (stand, `--google-mock`): admin prints a slip; `/claim#CODE` at 360 reaches the confirmation and completes with
  the mock Google sign-in; the address bar no longer shows the code.

**1-3c «Student access web»** — S-01, M-01
- StudentsPage account column (status chips) + «Надати доступ групі» dry-run sheet; StudentCard stacks below `sm`;
  `lib/inAppBrowser.ts` + the login-page banner «Відкрийте в браузері» (§5.6); `api/contingent.ts`, mocks. Design pass.
- Tests: vitest for the banner (Telegram UA, `TelegramWebviewProxy`), e2e with a Telegram user agent on `phone-390`.
- Done (stand): admin grants access to 4КІ1 and sees chips; the login page opened with a Telegram UA shows the banner.

**1-4a «Student Telegram binding»** — S-03
- `V100__chat_binding_student`: `BindingType.STUDENT` (PRIVATE only, personal TTL, digest allowed), one active chat per
  student; `BindingCodes` burns student codes posted in group chats and displaces an old chat; `MyTelegramBinding` for a
  teacher or a student (student id from core `GET /api/internal/notify/students/by-account/{id}` via
  `RestCoreClient`, fixture from 1-3a); a STUDENT mints codes only for itself; SUBSCRIBER chat upgraded; re-check
  before every send (enrolled, account enabled); `BindingFlow` greets a student by first name and offers settings and
  `/stop`.
- Tests: binding IT with fake `TelegramApi` (group-chat burn, displacement, other student 403, unlinked 422),
  `RestCoreClient` contract test on the fixture.

**1-4b «Profile and Telegram link»** — P-01, S-03
- `pages/profile/ProfilePage.tsx` at `/me/profile` and `/s/profile` (`profile.routes.ts`);
  `components/profile/{ProfileHeader, RoleBadges, SecuritySection, AppearanceSection, CompletenessRing}`;
  `components/notifications/TelegramLink.tsx` (QR on desktop, «Відкрити Telegram» on phones, polls while a code is
  shown); `TelegramConnect` becomes a thin wrapper so MyDayPage stays untouched. Design pass; wow moment: the
  completeness ring filling when Telegram connects.
- Done (stand): `student1` at 390 opens Профіль → ring, «Підключити Telegram» deep link (with Telegram on, the owner's
  own chat only).

**1-4c «Preferences matrix»** — P-03
- `MyNotificationsPage` rebuilt as `PreferencesMatrix` (table ≥ 640, cards < 640, undo toast, 409 reload message) on
  `api/notify-preferences.ts`; also reachable from the student profile through its own new
  `notify-settings.routes.ts` (`/s/notifications`; owned by 1-4c).
- Done (stand): teacher matrix is cards at 360 and a table at 1280; a stale save shows the reload message.

**1-5a «Curator I backend»** — C-01, C-02, C-03, C-06 (store)
- `V2_400__curator_excuse` (version), `V2_401__curator_rule_set` (absence thresholds 20/40, threshold scope, risk rule
  parameters; one versioned row; DEC-20, DEC-31); `CuratorAccess` (curated groups, ADMIN all, foreign group → 404);
  `CuratorQueries` (public: `curatedGroups(teacherId)`, `excuseRanges(groupId, from, to)`, `ruleSet()`);
  `CuratorProfileContributor` (`extensions.curatedGroups`, §5.2); `GET /api/me/curator/groups`,
  `…/{groupId}/overview?semesterId` (ETag, ≤ 8 statements), `…/{groupId}/attendance?semesterId&by=month|discipline`,
  `…/students/{sid}/absences`, CRUD `…/{groupId}/excuses` (If-Match); `GET/PUT /api/admin/curator/rules` (version);
  excuse notes never logged. `security-matrix/1-5a.csv`. Seed step `w1_5a_excuses.py` (two довідки).
- Tests: excuse overlap and threshold boundaries, `CuratorAccessIT` (foreign group 404), excuse 409, rules 409, budgets.

**1-5b «Curator I web»** — C-01, C-02, C-03
- `pages/curator/{CuratorHome, CuratorOverviewPage, CuratorAttendancePage}`, `components/curator/**` (KPI tiles 2×2
  on phones, heatmap with sticky names → student cards < 640, excuse dialog), `api/curator.ts`, mocks,
  `curator.routes.ts` (desktop nav «Моя група» with `nav.when` on `curatedGroups`; `more` on phones until 2-1b adds
  the switch); admin rules page `/admin/curator-rules` in the same route file. Design pass; wow moment: the heatmap
  collapsing into student cards.
- Done (stand): `krentsin` opens «Моя група» → tiles, attendance matrix; adds a довідка and unexcused hours drop; 320 px
  shows cards without side scroll.

**1-6a «Roster import backend»** — S-10
- `contingent/internal/roster/**`: `RosterWorkbookReader` (xlsx/xls/csv via POI with zip-bomb limits; ODS refused with
  a Ukrainian hint, DEC-38); header-synonym `LayoutDetector` with confidence; `ShapeMasker` (cells → `CYR_CAP_WORD×3`,
  `INITIALS`, `DIGITS(n)`, `EMAIL@domain`, `DATE`, funding tokens, `EMPTY`, `MERGED`; header rows verbatim only when
  no cell looks like a name and no token is in the hashed roster list; ≤ 30 rows; no file name);
  `AdminStudentImportController` `POST /api/admin/students/import/preview` (multipart) → `{mapping, mappingSource
  RULES|AI|DEMO, confidence, bulk}` through the existing `StudentBulkService` dry-run;
  `POST …/import/apply {suggestionId, overrides, version}`; `GET …/import/template.xlsx`; several groups in one sheet
  → one dry-run per detected group code. Importer: `ai/purpose/StudentListLayoutSpec` + `ai-demo` and `ai-fake`
  fixtures; the AI call goes through the SPI `contingent/RosterLayoutAdvisor` implemented in
  `assist/internal/roster/**` (§5.1; this lane owns both). `security-matrix/1-6a.csv`. Synthetic fixtures `testdata/rosters/*.xlsx` (8 messy workbooks, generated
  names) and `web/e2e/fixtures/roster-messy.xlsx`.
- Tests: reader on the 8 workbooks, masker unit, `PiiCanary` IT (no name part, record book or e-mail local part
  leaves core), AI disabled → RULES + manual mapping, zip-bomb rejected, out-of-range layout rejected.

**1-6b «Roster import web»** — S-10, M-01
- `pages/admin/StudentsImportPage.tsx` replaces the paste route in `admin.routes.ts`: dropzone + paste tab, «Ми
  зрозуміли так» role chips (list on phones), AI badge (DEMO aware), dry-run cards < 768; fixed `PastePreview` and
  `SubgroupAssignment` (stacked rows, full-width SegmentedControl). Design pass; wow moment: the chips snapping onto
  columns.
- Done (stand): at 360 upload `roster-messy.xlsx` → chips, reassign one column, dry-run, apply; with AI off the page
  asks for column roles.

**1-7a «Rating engine backend»** — R-01
- `V2_300__rating_scheme` (versioned jsonb record: scale max from `gradeScaleMax`, academic 90, extra cap 10, total
  cap 100, «на» = 0 in the denominator, «зар» policy, admission rules, limits 40/10 FLOOR, tie-break; academic ≥ 90%
  of total or 400), `V2_301__rating_coefficient` (per semester × specialty × course, default 1.0, copy previous,
  per-row version); pure `RatingCalculator` (BigDecimal, explanation); `GET/PUT /api/admin/rating/scheme`,
  `GET/PUT /api/admin/rating/coefficients?semesterId&specialtyId&course`; public
  `RatingQueries.coefficient(semesterId, specialtyId, course)` (read by 4-2a's statement builder); shared fixture
  `testdata/rating-cases.json` (vision example, «на», caps, 44 → 4/17). `security-matrix/1-7a.csv`. Seed step
  `w1_7a_coefficients.py`.
- Tests: calculator unit + property test (raising a grade never lowers the score), scheme 400, coefficient 409.

**1-7b «Rating config web»** — R-01
- `pages/admin/RatingPage.tsx` tabs «Формула» (live sample) and «Коефіцієнти» (paste from Sheets; steppers on phones),
  `components/rating/**`, `api/rating.ts`, mocks, `rating.routes.ts`; client calculator agrees with
  `testdata/rating-cases.json` (vitest). Design pass.
- Done (stand): admin sees the invariant error for a bad formula; edits coefficients at 360 with steppers.

**1-8 «Coursework phone fixes»** — M-01 (Later)
- Web only: import draft previews (`components/import/drafts/*`), `components/generation/ResultSummary`,
  `pages/admin/{OrdersPage, ChangesPage}` (640–1023 drill-down); read-only phone summaries with «Відкрийте на
  комп’ютері» for the TimetablePage editor, GenerationPage, CalendarPage timeline and LoadPage (DEC-18); `docs/UI.md`
  drops «admin works on tablet+»; `e2e/responsive/admin.pages.ts` rows un-`fixme`d.
- Done: `npm run e2e:responsive` green for every coursework page on all five projects.

**1-9 «Journal visibility»** — S-05, S-06 (backend)
- `V2_207__journal_visibility_and_sources` (`journal_mark.excused`, `journal_label.visible_to_student`,
  `journal_entry.comment_public`, audit sources `IMPORT`, `AI_ASSISTED`); `MarkService`/`LabelService` accept the
  flags; `EntryBatchService` writes `commentPublic`; `JournalQueries.absenceHours` fills `excused`; new public
  `StudentJournalQueries`: `studentGradebooks(studentId, semesterId)`, `studentEntries(studentId, gradebookId)` (own
  data only, future columns excluded, hidden comments and labels removed, DEC-16), `studentAbsences` with excused.
- Tests: `StudentJournalQueriesIT` (hidden comment and label absent, other students absent, excused hours), batch with
  `commentPublic`, budgets ≤ 4.

**Integration 1** — merge order per §9.0. Mounts: wire the V2_207 fields into `GradebookDtos`/`GradebookReadService`
(entry `commentPublic`, mark `excused`, label `visibleToStudent`; ≤ 20 lines; 1-1a owned these files this wave).
Reseed; walk; parity specs.

---

### Wave 2 — Phone grid, student cabinet, digests and bell, curator II, exports (15 lanes)

Ownership: journal hot files (`GradebookDtos`, `GradebookReadService`, `ColumnSync`, `CustomColumnService`), new
`journal/internal/topics/**`, `journal/JournalTopicQueries.java`, importer `program/**` + `ai/purpose/**` → 2-1a.
Web grid set (as in wave 1, minus `GradebookColumnList.tsx`, `components/gradebook/phone/**` and
`components/gradebook/topics/**`) + `DictionaryForms` → 2-1b. Web
`pages/teacher/TopicPlanPage.tsx`, `components/gradebook/topics/**`, `topics.routes.ts` → 2-1c. Web
`components/gradebook/GradebookColumnList.tsx`, new `components/gradebook/phone/**`,
`components/attendance/MarkPickerSheet.tsx` → 2-2.
`StudentJournalQueries` + impl, `cabinet/web/{MyGradesController,MyAbsencesController}`, `cabinet/internal/grades/**`
→ 2-3a. `cabinet/**` except 2-3a's files, `V2_500` → 2-3b. Web `pages/student/**`, `api/student.ts`,
`mocks/handlers/student.ts`, `student.routes.ts` → 2-3c. Notification (except `binding/**`), `libs/contracts` + contract
docs, new `journal/internal/JournalContractPublisher.java` → 2-4a. Web `components/shell/**`, `pages/inbox/**`,
`inbox.routes.ts`, `api/live.ts` → 2-4b. Core `curator/**` → 2-5a. Web `pages/curator/**`, `components/curator/**`,
`api/curator.ts`, `curator.routes.ts` → 2-5b. `services/auth/**`, `identity/AvatarUrls.java` + impl → 2-6a. Web
`components/ui/Avatar.tsx`, `components/profile/**` → 2-6b. New `journal/internal/export/**`,
`journal/web/GradebookExportController.java` → 2-7a. `accounting/AccountingQueries.java` (one new method), `reports/**`,
`pages/teacher/MyTimesheetPage.tsx`, `timesheet.routes.ts` → 2-7b.

**2-1a «Topic plan backend»** — J-02 (Later)
- `V2_206__journal_topic_plan_lesson_log` (`topic_plan_item`, `lesson_log` with row `version`,
  `gradebook.topic_plan_version`); `TopicPlanService`; pure `TopicSuggester` (kind match, a 4-hour item covers two
  pairs, cancelled pairs re-flow); `LessonLogService` (audited CONFIG); `LessonLogDto` filled;
  `GET/PUT /api/me/journal/gradebooks/{id}/topic-plan` (`version`), `POST …/topic-plan/paste?dryRun` (+ `version`),
  `GET …/topic-suggestions`, `POST …/topic-suggestions/accept`, `PUT /api/me/journal/columns/{cid}/log` (`version`);
  importer `program/TopicPlan` returns topic rows (section, title, hours per kind) + `ProgramTopicsSpec` fallback;
  importer applies through `POST /api/admin/import/journal/disciplines/{id}/topic-plan` (SERVICE_IMPORTER, matcher 3);
  public `JournalTopicQueries.topicProgress(gradebookIds)` (for 3-4b). `security-matrix/2-1a.csv`. Seed step
  `w2_1a_topics.py`.
- Tests: suggester unit; importer fixtures (table with titles; AI fallback via fake); IT accept → lesson_log + audit;
  stale plan 409; read ≤ 12.

**2-1b «Grid II, grid owner»** — J-08, S-05 (teacher side), J-07 (menu), J-09 (curator switch)
- Client-side row summaries (average, graded count, absence hours from `hoursPerPair`, lates) as sticky columns with
  sort, highlight rules in the legend, density toggle, Ctrl+F; CellEditor «Коментар бачить студент»;
  DictionaryForms «Видно студенту» (labels) and «Поважна причина» (absence marks); toolbar «Ще дії» gets «Excel (.xlsx)», «Word», «PDF для
  архіву» calling 2-7a endpoints through `lib/files.ts`; `MyGradebooksPage` switch «Мої журнали | Моя група» for
  curators; `?student=` row highlight. Parity specs `e2e/parity/{row-average,search,comments,export-sheets}.spec.ts`.
- Done (stand): summary columns sort by absences; a public comment is marked; Excel downloads from the toolbar.

**2-1c «Topic plan web»** — J-02 (Later)
- `components/gradebook/topics/LessonLogPanel` (side panel; Drawer on phones); `TopicPlanPage` at
  `/me/journal/:gradebookId/plan` (drag and keyboard reorder, paste preview, «Імпортувати з програми»); progress line
  «Пройдено 18 з 32 тем · відставання 2 пари». The panel mount in GradebookPage is done by Integration 2.
- Done (stand): ghost topics → «Прийняти всі до сьогодні»; the plan page reorders on a phone.

**2-2 «Phone gradebook»** — J-09 (phone)
- `GradebookColumnList.tsx` becomes `PhoneColumnView` (same props) with `ColumnChips` (snap carousel, today centred,
  swipe) and rows opening `MarkPickerSheet` (grades from the dictionary, marks, label, comment, history);
  `PhoneStudentView` (timeline with average and absences); `?view=col|student&student=`; writes through
  `useGradebookWriter` with source PHONE. The one-line `canEdit` change in `GradebookPage` (drop `&& !narrow`; curator
  stays read-only) is done by Integration 2. Parity spec `e2e/parity/phone-grading.spec.ts`. Design pass.
- Tests: vitest picker (aria, keyboard), chips, writer source; e2e `phone-360` (two «н» and a 5, reload, undo toast;
  curator has no picker).
- Done (stand, after Integration): a teacher grades from a phone at 360; the curator stays read-only.

**2-3a «Student reads»** — S-05, S-06
- `StudentJournalQueries` adds КП values (via `journal/ControlPeriods` from 1-1a) and explain data (formula,
  sources, rounding, override reason); cabinet `GET /api/student/me/grades?semesterId` (≤ 6 statements),
  `…/grades/{gradebookId}` (≤ 5; foreign → 404), `…/grades/{gid}/columns/{cid}/explain`,
  `GET /api/student/me/absences?semesterId` (≤ 3, excused split). `security-matrix/2-3a.csv`.
- Tests: no other students in any JSON, hidden comments absent, averages equal the teacher fixture, foreign 404,
  budgets.

**2-3b «Cabinet schedule, ICS, notify internals»** — S-04, S-07 (internals)
- `V2_500__cabinet_seen_and_feed_token`; `GET /api/student/me/schedule?from&to` (my subgroup by date, substitutions
  highlighted, ≤ 5 statements per week); ICS `GET /api/public/ics/{token}.ics` (timetable only, rotatable token via
  `POST /api/student/me/calendar-token`; the token is the only secret, no grades); «нові» badges from `cabinet_seen`;
  internal for notification (fixtures in `testdata/contracts/notify/`): `GET /api/internal/notify/students/{id}/digest?since=`
  (built only from `StudentJournalQueries`, so visibility rules hold), `GET …/students/{id}/bot-summary`,
  `GET /api/internal/notify/substitutions/{changeId}/students` (account ids of bound-eligible students in the affected
  subgroups on that date). `security-matrix/2-3b.csv`.
- Tests: subgroup by date, ICS rotation (old token 404), digest without hidden comment, fixture contract tests.

**2-3c «Student cabinet web»** — S-04, S-05, S-06
- `pages/student/{TodayPage, GradesPage, GradeDetailPage, AbsencesPage}`, «Як вийшла оцінка» sheet, ICS subscribe
  card; `api/student.ts`, mocks; `student.routes.ts` tabs Сьогодні · Оцінки · Пропуски · Ще (DEC-17). Design pass;
  wow moment: the «як вийшла оцінка» sheet. Responsive rows incl. dark.
- Done (stand): `student1` at 390 sees only subgroup-1 labs and a highlighted substitution; averages match the teacher
  grid; another group's gradebook URL shows the 404 page.

**2-4a «Student digests and substitution push»** — S-07, S-03 (menus), §12 item
- Contract `JournalEntriesChanged v1 {gradebookId, groupId, studentIds, columnIds, occurredAt}` (ids only) + both
  contract docs; `journal/internal/JournalContractPublisher` (outbox, new file).
- Notification `V103__student_digest_queue`, `V105__student_substitution_push`: `studentdigest/**` (debounce 30 min
  after the pair's last edit or evening 19:00, quiet hours, corrected or deleted grades go out in final state or not
  at all, bodies redacted after 7 days, inbox items via `InboxWriter`); substitution consumer: on a published change,
  ask core `…/substitutions/{changeId}/students` and send `STUDENT_SUBSTITUTION` to each student's private chat + inbox;
  `bot/menu/` items «Сьогодні», «Мої оцінки», «Мої пропуски», «Налаштування» (private chats only; group → hint).
  Deep links add `?from=tg`.
- Tests: fake `TelegramApi` ITs (3 edits → 1 message, deleted grade not sent, GROUP_CHAT/ADMIN_CHAT/SUBSCRIBER never
  receive, quiet hours defer, substitution reaches only the affected subgroup), contract test, no grade values in the
  event, `RestCoreClient` fixture tests.
- Done (stand, Telegram on, owner bound as `student1` via `/start`): a teacher grades `student1`; after the
  dev-shortened debounce the owner's private chat gets «Нові оцінки · 4КІ1 / … — 5 (20.11)»; nothing reaches the group.

**2-4b «Notification centre web»** — P-04
- `components/shell/{NotificationBell, NotificationPanel}` in PublicHeader and AdminTopBar, bottom-bar badge,
  `pages/inbox/InboxPage.tsx` (`/me/inbox`, `/s/inbox`, `inbox.routes.ts`), slide-in highlight for new items;
  `api/live.ts` keeps the `journal.changed` handling and sets the unread count on `inbox.changed`, 60 s polling + on-focus fallback
  (DEC-04). Design pass.
- Done (stand): a teacher grades a seeded student; `student1`'s bell at 390 shows 1 unread and the item opens the
  discipline with the cell highlighted.

**2-5a «Curator II backend»** — C-04, C-05, C-06
- `V2_402__curator_note` (version); `GET …/{groupId}/grades?semesterId` (≤ 4), `GET …/students/{sid}` card, notes CRUD
  (If-Match; DEC-22), group labels through a new public `journal/JournalStudentLabels` facade (new file; audited);
  pure `RiskRules` on the 1-5a rule set + `GET …/{groupId}/risks`. `security-matrix/2-5a.csv`. Seed step
  `w2_5a_notes.py`.
- Tests: rule boundaries; notes access (gradebook owner 403, admin ok); 409; budgets.

**2-5b «Curator II web»** — C-04, C-05, C-06
- `pages/curator/{CuratorGradesPage, CuratorStudentsPage, CuratorStudentPage}` (accordion on phones, sticky tabs),
  links to `/me/journal/:id?student=`; risk-rule editor on `/admin/curator-rules` with a live count. Design pass.
- Done (stand): curator filters «ризик» at 360, opens a card, adds a note; a group label appears in the legend.

**2-6a «Avatars and sessions backend»** — P-02, P-05 (Later)
- Auth `V1_201__account_avatar` (bytes, version, hidden), `V1_202__authorization_meta`; `GoogleIdentity.picture`;
  `AvatarFetcher` (`*.googleusercontent.com` only, 2 s, 512 KB, re-encode 256 px, EXIF stripped, default silhouette →
  none); `GET /auth/avatars/{accountId}?v&sig` (§5.5); `GET /api/account/avatar`, `PUT …/visibility` (`version`),
  `DELETE`; `GET /api/account/sessions`, `DELETE …/{id}`, `POST …/revoke-others`, `GET /api/account/sign-ins`;
  `/internal/accounts` returns `avatarVersion`, `avatarHidden`. Core `identity/AvatarUrls.urlsFor(accountIds)`: reads
  versions through the accounts API (cached 5 min) and signs; callers call it only after their own access check (self,
  gradebook roster, curator, admin; DEC-08).
- Tests: fetcher unit (other host refused, size, EXIF); IT with mock-oauth2 + WireMock image; tampered signature 404;
  visibility 409; revoke-others keeps the caller; `AvatarUrlsTest`.

**2-6b «Avatars and sessions web»** — P-02, P-05 (Later)
- `Avatar` gets `src` with the initials fallback; `components/profile/{SessionsList, AvatarVisibility}` in the profile
  «Безпека» section. UserMenu `src` is wired by Integration 2.
- Done (stand, `--google-mock`): profile «Безпека» lists two sessions from two browsers; «Вийти на інших пристроях»
  works and the copy explains the token TTL; the hide switch falls back to initials.

**2-7a «Gradebook exports»** — J-07
- `journal/internal/export/GradebookXlsx` (per gradebook; per group a sheet per discipline via SXSSF; legend; the
  «Журнал занять» sheet is added in wave 3 by 3-1a when 2-1a is merged, since 2-1a is in this wave; КП values with the override reason as a cell comment), `GradebookPrintDocument`
  (`ReportDocument` from `libs/office-docs` for the archival DOCX; PDF via notification convert called through
  `ServiceRestClients`, because `journal` must not depend on `reports`);
  `journal/web/GradebookExportController`: `GET /api/me/journal/gradebooks/{id}/export.xlsx|.docx|.pdf`,
  `GET /api/me/journal/groups/{groupId}/export.xlsx?semesterId` (owner own disciplines, curator the group, admin all;
  ETag = revision). The group XLSX is the read-only «вивантажити у Sheets» path (opens in Google Sheets).
  `security-matrix/2-7a.csv`.
- Tests: POI reopen (frozen panes, numeric grades, real dates, Cyrillic sheet names ≤ 31 chars, fills); access IT;
  budget ≤ 3 + disciplines.
- Done (stand): «Excel» from the gradebook opens with frozen header and legend; the group XLSX imports into Google
  Sheets read-only (owner check, optional).

**2-7b «Teacher timesheet»** — D-04 (Later)
- New read method `AccountingQueries.ledgerLessons(teacherId, month)` over the existing ledger;
  `reports/internal/TeacherTimesheetBuilder` +
  `GET /api/me/reports/timesheet?month=`; `pages/teacher/MyTimesheetPage.tsx` (`timesheet.routes.ts`, `more` on phones).
- Tests: timesheet totals equal the accounting ledger.
- Done (stand): «Мій табель» at 390 matches the accounting totals.

**Integration 2** — merge order per §9.0. Mounts: `GradebookPage` `canEdit` for phones; LessonLogPanel mount (if
2-1c merged); UserMenu avatar `src` (if 2-6b merged). Reseed; walk; parity specs.

---

### Wave 3 — Finals and debts, attendance reports (MVP) + points, reminders, Sheets, search, ask, Classroom (Later) (17 lanes)

Ownership: journal hot files, `JournalQueries`, new `journal/{JournalFinals,JournalDebts}.java`, `journal/internal/finals/**`,
`journal/internal/export/**` (final column and, if 2-1a merged, the «Журнал занять» sheet) → 3-1a. Web grid set +
`GradebookSettingsPage` → 3-1b. Core `rating/**` → 3-2a. Web `pages/student/RatingPage.tsx`, `pages/admin/RatingPage.tsx`
(catalogue tab), `components/rating/**`, `api/rating.ts`, `rating.routes.ts`, `claims-review.routes.ts` → 3-2b.
Notification except `binding/internal/**`, core
`curator/**` except 3-3b's files, new `journal/web/InternalJournalPendingController.java` → 3-3a. Core
`curator/internal/access/**`, `curator/web/CuratorAccessController.java`, `curator/web/CuratorClaimController.java`,
web `pages/curator/CuratorAccessPage.tsx`, `curator-access.routes.ts` → 3-3b. Core `reports/**` (except 3-4b's
files), web `pages/teacher/AbsenceReportPage.tsx`, `reports.routes.ts` → 3-4a. Core `reports/internal/reconciliation/**`,
`reports/web/ReconciliationController.java`, web `pages/teacher/JournalHealthPage.tsx`, `journal-health.routes.ts` →
3-4b. Core `journal/internal/sheets/**`, `journal/SheetsColumnAdvisor.java`, `assist/internal/sheets/**`,
`journal/web/SheetMigrationController.java`, importer `ai/purpose/SheetsColumnAlignSpec.java` + its fixtures → 3-5a. Web `components/sheets-migration/**` → 3-5b. Core
`search/**`, `V2_103`, web `components/shell/CommandPalette*`, `api/search.ts` → 3-6a. Core `cabinet/**`, web
`components/home/**`, `pages/teacher/MyDayPage.tsx`, `pages/student/TodayPage.tsx`, `pages/admin/DashboardPage.tsx` →
3-6b. Core `assist/**` except `assist/internal/sheets/**`, importer `ai/purpose/{NlQuerySpec,TextDraftSpec}.java` +
fixtures → 3-7a. Web
`pages/ask/**`, `ask.routes.ts`, `components/ai/DraftButton.tsx` → 3-7b. Core `classroom/**`, `V2_900`–`V2_901`, the
module lists in `ModularityTests` and `ArchitectureRulesTest` → 3-8a. Web `pages/classroom/**`,
`components/classroom/**`, `api/classroom.ts`, `mocks/handlers/classroom.ts`, `classroom.routes.ts`,
`e2e/responsive/classroom.pages.ts` → 3-8b. Auth `google/classroom/**`, `V1_204`, web
`components/profile/ClassroomGrant.tsx` → 3-8c. `libs/contracts`: untouched (DEC-29).

**3-1a «Finals, lock, debts backend»** — J-03, J-04, J-13
- `V2_208__journal_finals_and_lock` (kinds SEMESTER_FINAL and EXAM; `final_formula` with `version` (college or
  gradebook scope, presets, weights, rounding); `gradebook.closed_at/by` + close log), `V2_209__journal_debt`
  (OPEN|LIQUIDATED, due_date, liquidated_grade, version); `WeightedAverageCalculator` with `Explanation`;
  ControlForm-aware via load; `GET/PUT …/gradebooks/{id}/final-formula` (`version`), `GET …/finals`, `POST …/close`
  (checklist result), `POST …/reopen` (ADMIN, reason, If-Match), college default
  `GET/PUT /api/admin/journal/final-formula` (`version`); writes after close → 409 `FINALS_LOCKED`;
  `JournalSemesterClosed`; debts opened on close and liquidated by a retake entry (DEC-23); public `JournalFinals`
  (`finalsOf(groupId, semesterId)`, `closedState(groupIds, semesterId)`) and `JournalDebts` (`debtsOf(groupId|studentId)`,
  `setDueDate(debtId, date, version)`); batch `warnings[]` (55 on a 5-point scale, grade on a cancelled pair, student on
  leave). `security-matrix/3-1a.csv`. Seed step `w3_1a_closed_semester.py` (previous semester closed for 4КІ1 with
  three debts, one liquidated).
- Tests: presets, exam/credit, «на» = 0 with coefficient kept, rounding table; IT lock 409, admin reopen audited, debt
  open/liquidate, stale formula 409; warnings.

**3-1b «Finals web and tablet, grid owner»** — J-03, J-09 (tablet), J-13
- Pinned final column with an explanation popover; formula editor with live preview in `GradebookSettingsPage`;
  «Закрити відомість» checklist (sheet on phones); lock badge; tablet: name column 160 px below 1024, tap → picker on
  coarse pointers, grid height from CSS vars, narrow query `(max-width: 767.98px), (max-height: 500px) and (pointer:
  coarse)`; `AnomalyHint` in CellEditor. Parity specs `e2e/parity/{finals,lock}.spec.ts`. Design pass; wow moment: the
  explanation popover.
- Done (stand): a preset gives a final column explaining «4 = КП1 4 ×0,5 + КП2 5 ×0,5 = 4,5 → 5»; closing shows the
  checklist; a later write is refused with a clear message; typing 55 suggests 5; tablet-768 tap opens the picker;
  landscape 915×412 shows the phone list.

**3-2a «Extra points and forecast backend»** — R-03, S-08 (Later)
- `V2_303__rating_extra` (achievement types catalogue with `version`, claims, evidence ≤ 5 MB image/pdf, EXIF stripped);
  `POST/GET /api/student/me/rating/claims`, `GET /api/me/curator/claims`, `POST /api/me/curator/claims/{id}/approve|reject`
  (If-Match; curator via `CuratorQueries`), `GET/PUT /api/admin/rating/extra-types` (`version`);
  `GET /api/student/me/rating` (forecast from `JournalQueries.gradeAggregates`, labelled «прогноз»),
  `POST /api/student/me/rating/simulate` (rate-limited, minimal improvement set, no other students).
  `security-matrix/3-2a.csv`. Seed step `w3_2a_claims.py`.
- Tests: server agrees with `testdata/rating-cases.json`; self-approve 403; double approve 409; deadline; evidence
  access; upload validation.

**3-2b «Student rating page and claims web»** — R-03, S-08 (Later)
- `pages/student/RatingPage.tsx` (score ring, scholarship line, 44 px steppers, «Найкоротший шлях до стипендії», claim
  wizard with camera upload), curator claims queue (swipe cards on phones), admin catalogue tab; evidence previews via
  `lib/files.ts`. Design pass.
- Done (stand): a student at 390 moves a stepper and the forecast changes; submits a claim with a photo; the curator
  approves it on a phone.

**3-3a «Reminders and curator alerts»** — J-11, C-07 (Later)
- Core: `journal/web/InternalJournalPendingController` `GET /api/internal/notify/journal/pending?since=`;
  `V2_403__curator_alert` (unique per student, semester, kind, threshold); `curator/internal/AlertEvaluator` (after
  commit of `JournalEntriesChanged` + nightly), `GET /api/internal/notify/curator/digests?date`,
  `POST /api/internal/notify/curator/alerts/ack` (idempotent). Fixtures in `testdata/contracts/notify/`.
- Notification `V104__journal_reminder_dedupe`: `JournalReminderJob` (every 5 min, one per column, quiet hours,
  preference) → inbox + the teacher's private chat with a button to `/me/journal/now?column=`; `MorningDigest` adds
  «Чекають заповнення: N пар»; the substitute confirmation gets «Відмітити присутніх»; `CuratorDigest` at 16:30 (skips
  non-study and empty days) and threshold alerts to the curator's private chat; e-mail reminder to students without
  Telegram (if the e-mail channel is on).
- Tests: fake `TelegramApi` ITs (one per pair, quiet hours, only PRIVATE TEACHER bindings), fixed-Clock scheduler, ack
  idempotency, budgets (all groups ≤ 5), fixture contract tests.
- Done (stand, time after an empty pair): the teacher's inbox item opens roll call for that pair; the curator's inbox
  shows the daily summary (dev cron).

**3-3b «Curator access panel»** — C-08, S-02 (curator issuance) (Later)
- Core `GET /api/me/curator/groups/{id}/students/access` (account states via `AccountProvisioning.states`, Telegram
  counts via notification `GET /api/internal/bindings/students?groupId` (SERVICE_CORE; served by this lane in
  notification `binding/internal/**` as a new file — the only notification file it owns)),
  `POST /api/me/curator/students/{id}/claim-code` (if 1-3b is merged, through its public `StudentClaims` facade);
  `pages/curator/CuratorAccessPage.tsx` (ring «24/31 підключено», issue codes, «Нагадати»). `security-matrix/3-3b.csv`.
- Done (stand): the access panel works at 360.

**3-4a «Attendance reports»** — D-01
- `reports`: `AbsenceMonthlyBuilder` (per discipline, total, поважні/неповажні from `excused` marks ∪ curator excuse
  ranges via `CuratorQueries.excuseRanges`; DEC-14), `DepartmentAbsenceBuilder` (async; names for ADMIN only);
  `GET /api/me/reports/absences?groupId&from&to`, admin mirror; web `pages/teacher/AbsenceReportPage.tsx` (table, cards
  at 360, download via `DownloadMenu`), `reports.routes.ts`. Seed: none (uses existing data). `security-matrix/3-4a.csv`.
- Tests: cancelled pair excluded, «в» excluded, substitute pair once, subgroup only, budgets ≤ 4.
- Done (stand): the October report for 4КІ1 → table (cards at 360) → Excel, DOCX, PDF.

**3-4b «Journal health»** — J-10 (Later)
- `reports/internal/reconciliation/ReconciliationService` (plan from `AccountingQueries.progressOfGroups`, held from
  `JournalQueries`, empty past pairs, orphans, topic lag via `JournalTopicQueries` when 2-1a is merged);
  `GET /api/me/reports/reconciliation?semesterId` + admin mirror; `JournalHealthPage` «Стан журналів» (bars per
  discipline, one-click fixes, stacked cards on phones).
- Tests: fact parity with `DisciplineProgress.fact`; budgets ≤ 4.
- Done (stand): «Стан журналів» lists an empty past pair and «Відмітити» opens roll call.

**3-5a «Sheets migration backend»** — A-01 (Later)
- `journal/internal/sheets/**`: reader with zip-bomb limits; date normaliser («24.вер.», «01.Жов», «09.13», «М.1»,
  «КП», «Л.р.1»); candidate slots from the timetable; Hungarian assignment (date distance, weekday, kind); local student
  matching (exact → normalised → fuzzy with confirmation); duplicate-row merge; AI only for unresolved columns with
  masked headers, the slot list and per-column statistics (no rows) via `SheetsColumnAlignSpec`, called through the
  SPI `journal/SheetsColumnAdvisor` implemented in `assist/internal/sheets/**` (§5.1);
  `POST /api/me/journal/gradebooks/{id}/migration/preview` (multipart), `POST …/migration/apply {suggestionId,
  overrides, gradebookRevision}` → one entries batch with source IMPORT, undoable as one op; metrics logged.
  Research harness on synthetic `testdata/sheets/*.xlsx` (rules / +timetable / +AI accuracy). `security-matrix/3-5a.csv`.
- Tests: normaliser table, aligner on synthetic semesters with swaps and cancellations, `PiiCanary` (a surname in a
  header is masked), AI off → UNRESOLVED but apply works, 409 on revision.

**3-5b «Sheets migration wizard»** — A-01 (Later)
- `components/sheets-migration/**` wizard (upload → column ribbon with confidence → students → tinted preview → apply
  with undo; full-screen steps on phones). The toolbar entry is added by Integration 3. Design pass.
- Done (stand): upload the synthetic messy workbook, re-target one column, apply, then undo the whole import.

**3-6a «Search and palette»** — P-06 (Later)
- `search`: `GET /api/me/search?q&limit=8` (typed hits; scope from `JournalQueries.gradebooksVisibleTo` and
  `ContingentQueries`; students only for staff with access; ≥ 2 chars; `Cache-Control: no-store`; ≤ 5 statements;
  `V2_103` btree prefix index), `GET /api/student/search?q` (pages and own disciplines only). CommandPalette groups
  «Журнали», «Студенти», «Викладачі» (avatars when 2-6a is merged); quick actions «Відмітити присутність на поточній
  парі», «Відкрити журнал наступної пари», «Підключити Telegram»; UA-layout fix (typing in the Latin layout).
  `security-matrix/3-6a.csv`.
- Tests: scope ITs (out-of-scope student → nothing; curator; admin; student finds no students); budgets; vitest palette.
- Done (stand): Ctrl+K «ко» finds own gradebook and a student in scope; a student's palette finds no other students.

**3-6b «Role homes and admin widget»** — P-07, D-08 (Later)
- `cabinet/internal/HomeService`: `GET /api/me/home` (teacher + curator sections) and `GET /api/student/me/home`
  (≤ 6 statements per section); `GET /api/admin/journal/overview?date` (fill rate, pairs without attendance; via
  `JournalQueries.fillStats`); `components/home/**` with a rule-based one-line summary; MyDayPage becomes the teacher
  home; student TodayPage gets the summary; admin DashboardPage «Журнали» widget. `security-matrix/3-6b.csv`. Design
  pass; responsive rows light and dark.
- Done (stand): `/me` reads «Сьогодні 3 пари, 1 заміна, журнал за вчора заповнено»; the admin widget shows the fill rate.

**3-7a «NL ask and drafting backend»** — A-02, A-03 (Later)
- `assist`: `QueryDsl` (whitelisted metrics, scope, period, comparator, threshold, groupBy, limit ≤ 100), rule grammar
  first and `NlQuerySpec` second (input masked against the caller's roster, §5.7), resolver to ids, executor over
  public queries only (≤ 5 statements), caller scope enforced; `GET /api/assist/query?q=` → `{dsl, interpretation,
  source}`, `POST /api/assist/query/run`; `POST /api/assist/draft` (`TextDraftSpec`, roster names and diminutives
  masked, pseudonyms mapped back locally). `security-matrix/3-7a.csv`.
- Tests: 30 phrasings; DSL validator; curator other group 403; `PiiCanary` («чому Коваль має 40 год» never leaves with
  the surname); 429; AI off → rules only.

**3-7b «Ask page and draft button»** — A-02, A-03 (Later)
- `pages/ask/AskPage.tsx` at `/me/ask` (editable interpretation chips, results table or cards, CSV/XLSX via
  `lib/files.ts`); `components/ai/DraftButton.tsx` (wired into CellEditor and the curator card by Integration 3).
  Design pass.
- Done (stand): «хто має більше 20 год пропусків у 4КІ1 за жовтень» → chips → a table with names (rules path).

**3-8a «Google Classroom backend»** — I-01 (Later)
- New core module `classroom` (`package-info.java` with the §5.1 dependencies, public `ClassroomQueries`);
  `ModularityTests` expects 19 modules. `V2_900__classroom_link` (`gradebook_id` unique, `course_id`, `alias`,
  `enrollment_code`, `alternate_link`, `course_state`, `owner_email`, `created_by`, `created_at`, `version`),
  `V2_901__classroom_setting` (name template, default `{discipline} · {group} · {years}`; section `{group}`; add the
  curator as co-teacher on/off; provider; `version`).
- `ClassroomGateway` port, provider from `app.classroom.provider`:
  - `fake` (stand default and tests): deterministic course ids and 7-character codes, labelled «демо-Classroom»;
  - `domain`: a Google Workspace service account with domain-wide delegation impersonates the gradebook owner's
    college e-mail, creates the course `ACTIVE` (an admin-created course is `PROVISIONED` by default) and adds the
    curator through `courses.teachers.create`;
  - `teacher`: uses the teacher's own grant from 3-8c (auth `POST /auth/internal/google/classroom-token`, fixed here:
    `{accountId}` → `{accessToken, expiresAt}`; 3-8a codes against a JSON fixture, Integration 3 runs the pair); the
    curator gets an invitation, since only admins add teachers directly.
  Plain REST through `shared.http` unless the owner approves the Google client library (DEC-30). Check every call,
  field and scope against the current Classroom REST reference; never guess.
- Idempotent create: project alias `p:rozklad-<gradebookId>`; `ALREADY_EXISTS` reads the course and links it, so a
  second «Створити відсутні» creates nothing. Linking an existing course the teacher picks from
  `courses.list?teacherId=me` replaces creation where the class already exists.
- Endpoints: `GET /api/me/classroom` (teacher: own gradebooks; curator: the group; links, codes, state),
  `POST /api/me/classroom/create {gradebookIds[]}` (per-row result, partial failure reported per row, Google 429/503
  → ProblemDetail), `POST /api/me/classroom/link`, `DELETE /api/me/classroom/{gradebookId}` (unlinks only, never
  deletes or edits the Google course), `GET /api/me/classroom/export.{xlsx,pdf}?groupId` (curator and admin;
  office-docs, PDF through the convert endpoint), `GET/PUT /api/admin/classroom/settings`, `GET /api/admin/classroom`.
  The gradebook owner writes; curator, VIEWER and admin read. `security-matrix/3-8a.csv`.
- `ClassroomCodesSender` port, no-op until 4-4b; `POST /api/me/classroom/send {groupId}` answers `capability=false`
  while no sender exists.
- No real Google calls in CI; `-Dclassroom.live=true` smoke only against a test Workspace account the owner names.
  `.env.example`: `CLASSROOM_PROVIDER`, `CLASSROOM_SA_KEY_FILE`, `CLASSROOM_DOMAIN` (placeholders). Seed step
  `w3_8a_classroom.py` (fake links for 4КІ1).
- Tests: name template; second batch creates 0; partial failure; unlink keeps the course; curator and VIEWER read,
  another teacher 403; one provider contract test run against `fake` and against `domain` with WireMock.

**3-8b «Classrooms web»** — I-01 (Later)
- `pages/classroom/ClassroomsPage.tsx` at `/me/classroom` (teacher; in «Ще» on phones) and the curator's group view:
  table «Група · Дисципліна · Викладач · Клас · Код · Стан» (cards below 768); «Створити відсутні» with a preview of
  the names, per-row progress and errors; copy code, open in Classroom, «Прив'язати наявний»; «Надіслати групі через
  бота» (hidden while `capability=false`); «Експорт для куратора» (XLSX/PDF through `lib/files.ts`); admin settings
  tab with the name template and a live example. Design pass.
- Done (stand, fake provider): `krentsin` creates classes for all own gradebooks at 360 and 1440, a second click
  creates nothing, the curator of 4КІ1 downloads the list.

**3-8c «Teacher Google grant for Classroom»** — I-01 (Later)
- Auth: incremental Google consent for `classroom.courses` and `classroom.rosters`, TEACHER and ADMIN only, `hd` = the
  college domain; refresh token encrypted at rest (`V1_204__google_classroom_grant`, key from `.env`), revoked on
  «Відключити» and on sign-out everywhere; `POST /auth/internal/google/classroom-token` (SERVICE_CORE only) returns a
  short-lived access token, never the refresh token. `components/profile/ClassroomGrant.tsx` («Google Classroom:
  підключено / Підключити»), mounted on the profile by Integration 3.
- Tests: no grant → 409 «Підключіть Google Classroom»; tokens never logged; revoke; a personal gmail account is
  refused with a hint that Google allows active classes only for Workspace accounts.

**Integration 3** — merge order per §9.0. Mounts: Sheets-migration toolbar entry (if 3-5b merged); DraftButton wiring
(if 3-7b merged); ClassroomGrant on the profile and a «Classroom» link in the gradebook header (if 3-8b and 3-8c
merged). Reseed; walk; parity specs.

---

### Wave 4 — Rating approval, statement and debts, polish (MVP) + pedrada, Telegram III, palette (Later) (11 lanes)

Ownership: core `rating/**`, new `reports/internal/rating/**` → 4-1a (the `RatingSnapshotPublished v1` record is
pre-declared in 0b-3b; `libs/contracts` untouched). Web `components/rating/**`, `api/rating.ts`, `rating.routes.ts`,
`pages/admin/RatingPage.tsx` («Рейтинги» tab), new `components/rating/OfficialPlaceCard.tsx` → 4-1b. Core
`reports/internal/{GroupSemesterSummary,ControlSheet}Builder.java`, `curator/**` except `curator/internal/pulse/**` and
`curator/web/PulseController.java`, new `journal/web/InternalNotifyDebtController.java`,
`cabinet/web/MyDebtsController.java` → 4-2a. Web `pages/curator/**`, `components/curator/**` (except
`GroupPulseCard.tsx`), `pages/student/**`, `api/curator.ts`, `api/student.ts`, `curator.routes.ts`,
`student.routes.ts` → 4-2b. Core
`reports/internal/{PedCouncil*,ReportIntent*}`, importer `ai/purpose/{PedCouncilNarrativeSpec,ReportIntentSpec}.java` +
fixtures, web `pages/admin/DocumentsPage.tsx`, `components/documents/**` → 4-3a. Core `curator/internal/pulse/**`,
`curator/web/PulseController.java`, importer `ai/purpose/GroupSummarySpec.java` + fixtures, web
`components/curator/GroupPulseCard.tsx` → 4-3b. Notification except `bot/menu/Claim*`, `claims/**`, `weekly/**` and
`push/**` → 4-4a.
Notification `bot/menu/Claim*`, `claims/**`, `weekly/**` → 4-4b. Web `components/shell/CommandPalette*` → 4-5a. Web
`components/shell/**` (rest), the grid set, `MyGradebooksPage`, `web/DESIGN.md`, `components/ui/**` → 4-5b.
`services/notification` `push/**`, web `sw` push handler, `vite` PWA config → 4-5c.

**4-1a «Rating snapshots and official lists»** — R-02, D-03, S-08 (place)
- `V2_302__rating_snapshot` (+ rows with the scheme copied); drafts only from closed gradebooks (409 lists the open ones
  via `JournalFinals.closedState`); funding as of the 1st of the month after the session; FLOOR limits; tie-break;
  approve (protocol № and date, If-Match) → immutable; publish; `RatingQueries` (official place for a student);
  publishes `RatingSnapshotPublished v1 {snapshotId, studentIds}` (record from 0b-3b); builders `RatingListBuilder` (header
  «ЗАТВЕРДЖЕНО», counters, bold rules after the limits, not-admitted section), `ScholarshipRegisterBuilder`,
  `ScholarshipOrderDraftBuilder` (DOCX), DRAFT watermark — new files in `reports/internal/rating/**` owned by this
  lane; internal for 4-4: `GET /api/internal/notify/rating/students/{id}/summary`, and when R-03 is merged
  `POST /api/internal/notify/rating/claims` (evidence streamed) and `…/claims/{id}/decision` (fixtures).
  `security-matrix/4-1a.csv`. Seed step `w4_1a_rating.py` (a draft for the previous semester).
- Tests: 44-student fixture → rules after rows 4 and 17; immutability; stale If-Match; ≤ 12 statements for 150
  students; student JSON without other names.

**4-1b «Rating approval web»** — R-02, D-03, S-08 (place)
- «Рейтинги» tab (animated ranked list, limit lines, cards on phones, approve dialog with protocol), downloads via
  `DownloadMenu`; `components/rating/OfficialPlaceCard.tsx` (place, line, missing points) mounted by Integration 4 on
  the student RatingPage (3-2b) or, if absent, on the GradesPage header. Design pass; wow moment: the limit line
  sliding into place.
- Done (stand): admin computes, approves and downloads the list (DOCX, PDF, XLSX); `student1` sees the place.

**4-2a «Statement and debts backend»** — D-02, C-09, S-09, C-06 (complete)
- `GroupSemesterSummaryBuilder` (coefficients, «на»/2 highlighted, level counts, абсолютна і якісна успішність, hours;
  XLSX with formulas), `ControlSheetBuilder` (екзаменаційна/залікова with record book numbers); curator
  `GET …/{groupId}/statement`, `GET …/{groupId}/debts`, `PUT …/debts/{id}` (retake date via `JournalDebts.setDueDate`,
  If-Match); risk rules include debts; `cabinet/web/MyDebtsController` `GET /api/student/me/debts`;
  `journal/web/InternalNotifyDebtController` `GET /api/internal/notify/debts?since=` (fixture for 4-4a).
  `security-matrix/4-2a.csv`.
- Tests: success percentages, «на» counted as not passed, XLSX `FormulaEvaluator` equals server values, access, 409.

**4-2b «Statement and debts web»** — D-02, C-09, S-09
- Curator «Відомість за семестр» page (heatmap; cards on phones), debts page with inline retake date, student
  «Мої борги» section (in «Ще» or on GradesPage). Design pass.
- Done (stand): the curator opens the statement at 1280 and 360, exports XLSX, sets a retake date; `student2` sees the
  debt with its deadline, `student1` sees «Боргів немає».

**4-3a «Pedrada report and report finder»** — D-06, D-07 (Later)
- `PedCouncilBuilder` (async, aggregates only, POI XDDF charts editable in Word); `PedCouncilNarrativeSpec` through a
  whitelist serializer (no student fields, k < 3 suppressed); `ReportIntentSpec` (catalogue + codes only, validated
  against `ReportCatalog`); on 503 the report is produced without the text. DocumentsPage search field (⌘K-style on
  desktop, top field on phones); «Звіт для педради» with an editable draft labelled «Згенеровано ШІ, перевірте перед
  використанням» («Демо-ШІ» when DEMO).
- Tests: serializer rejects student fields; `PiiCanary`; unknown kinds rejected; AI-off fallback.
- Done (stand): «пропуски 2КІ1 за жовтень» pre-fills a card; the pedrada DOCX opens with charts.

**4-3b «Curator pulse»** — C-10 (Later)
- Weekly pulse from pseudonymised aggregates (k < 3 suppressed; S-tokens mapped back locally), stored as an `assist`
  suggestion keyed by group + week (no curator table; DEC-40), per-curator quota; `GroupPulseCard` mounted on the
  curator overview by Integration 4.
- Tests: `PiiCanary`, suppression, quota 429, AI off → card hidden with a hint.

**4-4a «Telegram III: debts, rating, КП»** — S-07, C-07 (debts), S-08 (Later)
- Debt digests after `JournalSemesterClosed` (pulled from `/api/internal/notify/debts`), curator debts digest, retake
  reminder 3 days before, consumer for `RatingSnapshotPublished` (private message + inbox), КП results in the student
  digest, bot menu «Мій рейтинг» (place, line, missing points; private only).
- Tests: fake `TelegramApi` only; group chats never receive; fixture contract tests.
- Done (stand): `student2`'s inbox shows the opened debt and the published rating.

**4-4b «Telegram III: claims, weekly summary»** — R-03 (bot), S-11 (Later)
- Extra-points claim in the bot with a photo streamed to core (no copy kept, EXIF stripped in core) and the curator's
  inline «Погодити / Відхилити» (callback re-checks binding and curator role); optional Sunday summary from a
  deterministic builder.
- Classroom codes (I-01): `POST /api/internal/classroom-codes` (SERVICE_CORE) posts «Класруми групи …» with class
  names and codes to the `GROUP_CHAT` bound to that group (kind `CLASSROOM_CODES`, `personal=false`, §5.6) and,
  optionally, to its students' private chats; one send per group per hour (`V107__classroom_dispatch`). Core
  `classroom/internal/send/**` implements `ClassroomCodesSender` through `ServiceRestClients`.
- Tests: callback role check; no photo bytes persisted in notification; codes never reach another group's chat;
  the allowlist drops non-listed chats; fake Telegram API only.

**4-5a «Palette ask mode»** — A-02 (Later)
- CommandPalette «?» mode on `/api/assist/query`. Done (stand): Ctrl+K «?» answers from the palette.

**4-5b «Polish and phone exports»** — M-02, M-03
- Final design pass over every diploma surface with the critic loop (screenshots at 360 and 1440, light and dark):
  count-ups, shared-element transition (View Transitions with fallback), real-shaped skeletons, empty states with a
  next action, `MyGradebooksPage` cards with progress; phone exports through `lib/files.ts` everywhere; reduced-motion
  checks; `web/DESIGN.md` updated. Fixes in files other lanes of wave 4 own (curator, student, documents pages) go
  into the handoff for Integration 4 or to 5-1.
- Done (stand): slop-check passes; exports work from a phone; the critic finds no blocker at 360/1440.

**4-5c «PWA push (optional)»** — S-12 (Later)
- `V106__push_subscription`, Web Push behind a profile switch, no new runtime dependency unless the owner approves one
  (VAPID signing is otherwise skipped and the lane reports it). Only if time remains.

**Integration 4** — merge order per §9.0. Mounts: `OfficialPlaceCard`, `GroupPulseCard` (if 4-3b merged). Reseed;
walk; parity specs.

---

### Wave 5 — Whole-app audit and proof (3 lanes, MVP)

**5-1 «Responsive sweep»** — M-04. Owns layout-only fixes (CSS/markup) in `web/src/**`, no behaviour changes, plus
`web/e2e/responsive/**` and `web/e2e/support/**`. Runs
`npm run e2e:responsive` on all five projects × light/dark × roles (guest, teacher, curator, admin, student), opens
every sheet and dialog, fixes overflow, tap targets < 44 px, content under the tab bar, input zoom (< 16 px), axe
violations. Done: zero offenders; screenshots reviewed by a critic.

**5-2 «Cross-role journeys and parity»** — J-12, M-04. Owns `web/e2e/**` except `support/` and `responsive/`. `e2e/journeys/*.spec.ts`:
teacher roll call offline → student digest and bell → curator threshold alert → admin documents → finals close → debt
→ rating draft and approval → the student's place (steps of deferred Later lanes are skipped and listed);
`e2e/parity/*` consolidated, one test per Appendix A item on desktop and `phone-390`. Done: green on all projects.

**5-3 «Real stand verification»** — M-04. Owns `web/e2e-real/**`, `playwright.real.config.ts`,
`docs/diploma/VERIFICATION.md`. On the diploma stand (`up`, `seed`, `seed-diploma`): real-stand responsive specs on
tablet and phone, PDF through LibreOffice, Telegram through the fake API (and, with the owner present, one real
message to the owner's private chat), the Telegram in-app-browser hint on a real phone if available. Lists what was not
verified (real phones, real Google avatars, real Telegram chats beyond the owner's). Done: a verified/unverified report.

**Final Integration**: changelog, architecture and contract docs, full `mvn verify`, web lint/typecheck/test/build/e2e
and `e2e:responsive`, stand walk of the whole storyline (§8), cleanup of all lane worktrees and branches.

## 10. Decisions (ADR)

**ADR-D1: Diploma build plan.** Status: accepted (owner-authorised execution model, 2026-11-20).
Context: seven area maps overlap (КП, finals, debts, absence hours, inbox, avatars, AI import) and touch the same
hotspots; the machine has 15 GB RAM; several agents run in parallel; the coursework stand and data must stay intact.
Decision: one public journal read API split into narrow interfaces, six new core modules with declared allowed
dependencies and fixed migration ranges, per-area web route files, SPIs for reports, AI purposes, profile
contributions and bot menus, one complete security table with a matrix test, lanes in their own worktrees with
targeted checks, one Integration per wave on a separate diploma stand, MVP lanes first.
Alternatives considered: (a) one shared worktree with lanes writing in place — rejected: shared `target/`, `dist/`,
ports and the stand collide, and nothing can be reverted per lane; (b) sequential single agent — rejected: too slow
for the scope; (c) feature branches merged straight into `diploma` without Integration — rejected: no single owner of
docs, mounts, full verification and the browser walk.
Consequences: more up-front seams (0a/0b) in exchange for lanes that do not collide; each diploma module can be
dropped without touching the coursework; Integration is the serial bottleneck (one per wave).
Would justify more complexity: a second machine (parallel full verifies), a real college pilot (prod deploy, backups,
monitoring of the new modules), a department-head role (approval workflows).

| # | Decision | Reversal cost |
|---|---|---|
| DEC-01 | Superseded by D-F1 (OWNER-FEEDBACK-2026-11-20): a scale per gradebook (FIVE 1–5, TWELVE 1–12, HUNDRED 0–100) from the gradebook, else the discipline default, else the college default (FIVE); `app.journal.grade-max` is only the system's upper bound (code default 100, the stand 100); «на» = 0; the rating converts 12- and 100-point grades to 5 points by the table in the journal settings (`JournalGradeScales.ratingConversion()`). | config |
| DEC-02 | Rosters and Sheets journals are parsed in core; importer sees only masked structure or headers and holds no student data. | medium |
| DEC-03 | Finals, lock and debts belong to `journal`; others read them through `JournalFinals`, `JournalDebts`, `JournalQueries`, `StudentJournalQueries`. | medium |
| DEC-04 | The in-app inbox lives in notification; core relays `inbox.changed` over SSE; 60 s polling + on-focus fallback. | medium |
| DEC-05 | Curator stays derived from `curator_teacher_id`; curator API under `/api/me/curator/**`; web uses `nav.when`. | low |
| DEC-06 | Student API `/api/student/**`, student web `/s/*`; profile at `/me/profile` and `/s/profile`. | low |
| DEC-07 | Students sign in with Google only; the demo seed gives `student1..3` passwords for local checks (ProdGuard refuses outside dev). | low |
| DEC-08 | Avatars: cached in auth, served at `/auth/avatars/{id}` with version-keyed HMAC; a student's photo visible to the student, their gradebook teachers, curator, admin; «hide my photo». | low |
| DEC-09 | No grade values on RabbitMQ (ids only); content fetched at send time; student digest bodies redacted after 7 days. | low |
| DEC-10 | AI per purpose: in prod on by default only for non-personal inputs (program topics, roster shapes, sheet headers, report intent); off for student aggregates or free text (pulse, pedrada narrative, LLM ask, drafting) until the college agrees. The demo seed turns all on (synthetic data). Rules paths always complete. | config |
| DEC-11 | PDF only through notification's LibreOffice; no LibreOffice in core; `OrderDocxRenderer` refactor deferred. | low |
| DEC-12 | New documents use Times New Roman (Liberation Serif alias in the container). | low |
| DEC-13 | Rating: FLOOR limits, 40% total with 10% special inside, «зар» excluded, unrounded BigDecimal scores, approved snapshots immutable, approval = ADMIN until a commission role exists. | config |
| DEC-14 | Excused absence = mark flag `excused` OR inside a curator excuse range. | low |
| DEC-15 | One account cannot be STUDENT and staff (409). | medium |
| DEC-16 | Students see grades, marks, КП, finals and topics; teacher comments and labels only when flagged visible. | config |
| DEC-17 | Phone tabs: teacher «Сьогодні · Журнал · Розклад · Ще»; student «Сьогодні · Оцінки · Пропуски · Ще» (Рейтинг, Профіль, Сповіщення in «Ще»); admin «Сьогодні · Заміни · Журнали · Ще»; curator via «Мої журнали | Моя група». | low |
| DEC-18 | Wide admin tools (timetable editor, generator, semester timeline, load) get read-only phone summaries; everything else fully usable on phones. | medium |
| DEC-19 | Offline roll call caches names on teacher phones for 24 h, wiped on logout. | low |
| DEC-20 | Defaults: thresholds 20 and 40 unexcused hours per semester; curator summary 16:30, skipped on empty days; student digest 19:00; quiet hours 22:00–07:30; 30-day grace after expel. | config |
| DEC-21 | Claim codes by admin (wave 1) and the group's curator (3-3b); 72 h TTL; ≈ 50 bits; QR in the URL fragment. | config |
| DEC-22 | Curator notes follow the group (current curator + admin). | low |
| DEC-23 | The teacher closes the statement; admin reopens with a reason; a retake adds a new audited value and liquidates the debt. | low |
| DEC-24 | Semester final default: average of КП, HALF_UP; EXAM preset 0.5 semester + 0.5 exam; credit → «зар»/«нз». | config |
| DEC-25 | Telegram Mini App deferred; the PWA phone mode is the demo. | — |
| DEC-26 | New core modules: `curator`, `cabinet`, `rating`, `reports`, `assist`, `search` with `allowedDependencies` (§5.1). | medium |
| DEC-27 | Gradebook XLSX/print stays inside `journal`; cross-module documents live in `reports`. | low |
| DEC-28 | Migration ranges as in §6, out-of-order on in every service. | coordinate before merging to develop |
| DEC-29 | Reminders, digests and debts are pulled by notification from `/api/internal/notify/**`; only `InboxChanged`, `JournalEntriesChanged`, `RatingSnapshotPublished` are contracts. | low |
| DEC-30 | DevDependencies `fake-indexeddb` and `@axe-core/playwright` approved by the owner; no new production dependencies. | low |
| DEC-31 | Diploma settings are owned by their modules in versioned tables (curator rule set, AI purposes); coursework `settings` untouched. | low |
| DEC-32 | Service calls use `SERVICE_CORE` tokens from the `rozklad-core` client through `ServiceRestClients`; auth never calls core. | low |
| DEC-33 | Protected files are fetched with the Bearer token into blobs (`lib/files.ts`); no cookie auth on `/api`. | low |
| DEC-34 | Claim redemption is inverted: core registers a hashed ticket in auth; auth completes it after Google sign-in. | medium |
| DEC-35 | Without an API key the stand uses a labelled deterministic demo AI provider; prod without a key stays disabled. | config |
| DEC-36 | The diploma stand is compose project `rozklad-diploma` with own network, volumes and image tag; one stand at a time. | low |
| DEC-37 | Telegram personal kinds only to the addressee's private chat; the stand restricts chats with an allowlist. | low |
| DEC-38 | ODS uploads are refused with a hint (POI cannot read them); xlsx, xls, csv supported. | low |
| DEC-39 | Counts below 3 are suppressed in any aggregate sent to an LLM. | config |
| DEC-40 | The curator pulse is stored as an `assist` suggestion; no curator table for it. | low |
| DEC-41 | Security rows live in per-lane CSV files checked by `SecurityMatrixIT`. | low |
| DEC-42 | Generated documents are stored as `bytea` in `report_job` (≤ 20 MB, 7 days). | low |
| DEC-43 | Demo data is one runner with per-lane step files; synthetic names only. | low |
| DEC-44 | Google Classroom (I-01): one class per gradebook linked by a project alias; providers `fake` (stand), `domain` (Workspace domain-wide delegation) and `teacher` (own grant); the system only creates courses, adds co-teachers and reads codes, never deletes or edits a course; class codes are group-level and may go to the group's own chat. | config |

## 11. Questions only the college can answer (defaults in §10 apply meanwhile)

1. Grade scale for current grades and finals (5 or 12 points)? Is a conversion table needed? (D-F1: per gradebook; the
   12→5 table defaults to 1–3 → 2, 4–6 → 3, 7–9 → 4, 10–12 → 5 and is a setting the college confirms.)
2. КП bounds this year; do they differ by course; is a КП grade mandatory; what is shown below N grades?
3. The semester final rule (КП average? weights with modules and the exam?) and rounding; how «зар/незар» is recorded.
4. Is there an excused-absence mark (з, зк, нп) or only certificates? Which documents count, and who records them?
5. Absence thresholds (per month or semester, unexcused only?) and what happens at the threshold.
6. Who closes a відомість and when? Does a retake replace the final or add a new entry?
7. Rating: limit 40 or 45%; is the 10% inside it; «зар» in the average; extra points above 10; exclusion rules;
   where coefficients come from; the official extra-points catalogue and who approves claims.
8. Official VTC forms: зведена відомість, екзаменаційна/залікова відомість, rating list with protocol, scholarship
   order, attendance report, group list (samples, signatories).
9. Will the college provide students' corporate e-mails (or Workspace Directory read)? Pilot one group or all?
   How long does an expelled or graduated student keep read access?
10. May pseudonymised aggregates of grades and absences go to an external AI provider, or only non-personal documents?
11. May student names be cached on teachers' phones for 24 h? May teachers see student photos?
12. Do minors need consent for Telegram grade digests? Do students want an e-mail channel?
13. Which data may students see: teacher comments, labels, group averages? Is the published rating list with names
    visible to all students, or only one's own place and the thresholds?
14. Is a department-head role needed for department-wide lists and approvals?
15. Which documents does the pedagogical council expect each semester, and in which format?
16. Google Classroom: do teachers and students have accounts on the college's Google Workspace for Education domain?
    Who is its admin, and will they allow a service account with domain-wide delegation, or should each teacher
    connect their own account? Is there a naming rule for classes? Who sends class codes today, and may the bot post
    them in the group chat?

Owner (not the college): the Anthropic key and daily budget for the stand (optional, demo AI otherwise); the chat id
of the group «test for bot» for `TELEGRAM_CHAT_ALLOWLIST`; which real phone is used in 5-3; a test Google Workspace account for the Classroom smoke (3-8a); whether to run Later lanes
or stop at the MVP.

## 12. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Coursework data damaged by diploma work | separate compose project, network, volumes, image tag; guards in `dev-stack.sh`; stop only with `-p rozklad stop`; never prune volumes |
| RAM exhaustion with parallel lanes | ≤ 4 lanes, targeted checks, one Testcontainers run per lane, stand down during lane work, full verify only in Integration before the stand starts |
| Shared `~/.m2` corrupted by lanes | no `mvn install`, no `-U`; reactor builds with `-am` |
| Same-wave hidden dependencies | rule §4.1.3 (Java consumers one wave later), narrow public interfaces, JSON fixtures for cross-service contracts |
| Merge conflicts on hotspots | per-area route files, co-located API types, SPIs (builders, AI specs, profile contributors, bot menus), per-lane CSV/seed/handoff files, explicit ownership tables, merge order |
| Coursework boundary broken | `identity` SPI, ArchUnit + Modulith `allowedDependencies`, `ModularityTests` list |
| Endpoint without a security rule | complete matcher table + `SecurityMatrixIT` fails on a mapping without a row |
| Grade-scale mismatch reworks КП, finals, rating | DEC-01 as config; calculators read the scale |
| КП leaks into public notes or orders | `public_note=false`, filters, IT on public notes and order notes |
| Wrong-person account linking exposes grades | hd check, Google proves the e-mail, «Ви — …?», fragment codes, curator panel, audit |
| Minors' data in Telegram | personal kinds only to the addressee's private chat, re-check before send, inline queries clean, allowlist on the stand, ids-only contracts, 7-day redaction, fake API in tests |
| LLM receives personal data | roster-based masking incl. single surnames and diminutives, hashed deny-list in the importer guard, k < 3 suppression, `PiiCanary` in every AI lane, real files never leave the scratchpad |
| AI invisible on the stand | labelled demo provider without a key; demo seed enables all purposes |
| Empty demo | 0b-7 seed + per-lane steps; Integration reseeds before each walk |
| Wrong scholarship lists | scheme as config, explanation per row, immutable approved snapshots, commission approval |
| PDF converter outage | async jobs, DOCX/XLSX unaffected, 503 ProblemDetail |
| Files fail on phones (Bearer, iOS) | `lib/files.ts` with Web Share and iOS fallbacks, checked in 5-3 |
| Google sign-in blocked in Telegram's browser | in-app browser detection + «Відкрийте в браузері» |
| Migration collisions with develop | high diploma ranges + out-of-order (DEC-28); re-check on merge |
| Design quality slips | design pass per UI lane, screenshots at 360/1440, polish lane 4-5b, sweep 5-1 |
| Scope overrun | MVP cut (§8), lanes ≤ 2 h, MVP-only mode |
| Google Classroom refuses or duplicates (personal gmail cannot create active classes, OAuth verification of Classroom scopes, quotas) | Workspace accounts (§11 Q16), an internal OAuth app in the college domain, batches with backoff, project-alias idempotency, unlink never deletes |
| iOS Safari jitter with the sticky virtualised grid | phone list views below 768; real-phone check in 5-3 |

## Appendix A. Sheets parity checklist (seed for `docs/diploma/SHEETS-PARITY.md`)

| Id | Sheets habit | Delivered by | Spec |
|---|---|---|---|
| SP-01 | Open the group/discipline sheet in two clicks | phase 1a | `parity/open-gradebook.spec.ts` (0b-6b writes it against phase 1a) |
| SP-02 | Type grades with keyboard, Tab/Enter moves | phase 1a | `parity/keyboard-entry.spec.ts` (0b-6b) |
| SP-03 | Paste a range from Excel/Sheets, fill down, undo | phase 1a | `parity/paste-fill-undo.spec.ts` (0b-6b) |
| SP-04 | «н» marks and own column kinds (КР, МКР) | phase 1a | `parity/marks-columns.spec.ts` (0b-6b) |
| SP-05 | Cell colours / labels as legend | phase 1a | `parity/labels.spec.ts` (0b-6b) |
| SP-06 | Frozen names and header | phase 1a | `parity/frozen.spec.ts` (0b-6b) |
| SP-07 | Change history of a cell | phase 1a | `parity/history.spec.ts` (0b-6b) |
| SP-08 | Print the sheet | phase 1a | `parity/print.spec.ts` (0b-6b) |
| SP-09 | КП average formula | 1-1b | `parity/kp-average.spec.ts` |
| SP-10 | Several teachers see changes live | 1-1b | `parity/live-refresh.spec.ts` |
| SP-11 | Attendance from the phone | 1-2b | `parity/phone-roll-call.spec.ts` |
| SP-12 | Row average and absence count columns | 2-1b | `parity/row-average.spec.ts` |
| SP-13 | Ctrl+F search | 2-1b | `parity/search.spec.ts` |
| SP-14 | Cell comments | 2-1b | `parity/comments.spec.ts` |
| SP-15 | «Вивантажити у Sheets» read-only (group XLSX) | 2-7a, 2-1b | `parity/export-sheets.spec.ts` |
| SP-16 | Grade from the phone | 2-2 | `parity/phone-grading.spec.ts` |
| SP-17 | Semester final formula | 3-1b | `parity/finals.spec.ts` |
| SP-18 | Lock the sheet after the session | 3-1b | `parity/lock.spec.ts` |
| SP-19 | Bring an old Sheets journal in | 3-5b (Later) | `parity/sheets-import.spec.ts` |
