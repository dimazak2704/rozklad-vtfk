# Architecture — «Розклад ВТФК»

Web system for Vinnytsia Technical Professional College (ВТФК): timetable (base schedule with
numerator/denominator weeks), automatic generation, daily substitutions with ranked candidates,
teacher notices and confirmation by e-mail and in the web cabinet, auto-generated orders («розпорядження») in
the college format, and hours accounting (plan vs fact).

**Coursework vs diploma.** The coursework runs without the Telegram bot: e-mail is the only push channel, the cabinet
(SSE) the in-app one. The bot (chats, group distribution, morning digest) stays in the code for the diploma branch and
is switched on with `TELEGRAM_ENABLED=true` (notification `app.telegram.enabled` plus a token; core
`app.features.telegram`, exposed to the web app as `features.telegram` of `/api/public/meta`). With it off nothing is
written to the Telegram queue, binding writes answer 409 `TELEGRAM_DISABLED`, and the web app hides every bot UI.

Companion specs (read them before coding):
- `docs/DOMAIN.md` — glossary, business rules, core DB schema, Excel/order formats.
- `docs/CONTRACTS.md` — REST endpoints and RabbitMQ events between services and the SPA.
- `docs/UI.md` — pages, routes, UX rules, «wow» features.

## 1. Runtime topology

```
Browser (React SPA, :5180 dev / :8088 nginx)
   │  OIDC Authorization Code + PKCE ──────────────► auth :8085 at <origin>/auth (sign-in service,
   │                                                 Spring Authorization Server; nginx/Caddy proxy /auth)
   ▼
gateway :8080 (Spring Cloud Gateway Server WebFlux: routing, CORS, rate limit, X-Request-Id)
   ├── /api/import/**     → importer      :8083   (files, parsers, AI extraction)
   ├── /api/notify/**     → notification  :8084   (e-mail settings and log, Telegram bot when on, bindings, deliveries)
   ├── /api/documents/**  → notification  :8084   (DOCX/PDF/PNG of orders)
   ├── /api/scheduler/**  → scheduler     :8082   (health/status only)
   └── /api/**            → core          :8081   (domain: catalog … accounting, SSE)

core ──(outbox via Spring Modulith → RabbitMQ topic exchange "rozklad.events")──► scheduler, notification
scheduler ──(events)──► core           notification ──(REST, client-credentials)──► core, importer
importer ──(REST, client-credentials)──► core

core ──(REST, client-credentials)──► auth /auth/internal/accounts (accounts of invites and «Доступи»)

PostgreSQL 18 :5433(host)/5432 — databases: core, scheduler, importer, notification, auth
RabbitMQ 4.4 :5672 (mgmt :15672)    Redis 8 :6379 (gateway rate limits; notification: cache, bot dialog state, idempotency)
Mailpit :8025 (dev SMTP sink; the stand's e-mail goes there)
```

Host port 5432 is taken by a local PostgreSQL service and 5173 by another dev server, therefore
Docker Postgres is published on **5433** and the Vite dev server runs on **5180** (`strictPort`).

Production: one Azure VM (https://rozklad-vtfk.swedencentral.cloudapp.azure.com), Caddy (TLS, `/auth` and `/api`
proxy) + `infra/deploy/compose.prod.yml`, deployed by `.github/workflows/deploy.yml`; details in `docs/DEPLOY.md`.

## 2. Stack (pinned)

| Area | Choice |
|---|---|
| JDK | Temurin **25** (`scripts/env.sh` finds it; `ROZKLAD_JAVA_HOME` overrides) |
| Backend | Spring Boot **4.2.0**, Spring Framework 7, Spring Security 7, Hibernate 7, **Jackson 3** (`tools.jackson.*`, `JsonMapper`) |
| Gateway | Spring Cloud **2026.0.0** (`spring-cloud-starter-gateway-server-webflux`) |
| Modular core | Spring Modulith **2.2.0** (JPA event publication registry + AMQP externalization) |
| Solver | Timefold Solver **2.8.0** (`timefold-solver-spring-boot-starter`, Boot 4 only) |
| DB | PostgreSQL 18 + Flyway (via `spring-boot-starter-flyway`) |
| Messaging | RabbitMQ 4.4 (`spring-boot-starter-rabbitmq`) |
| Cache/state | Redis 8 (`spring-boot-starter-data-redis`; gateway and notification only) |
| Auth | own service `auth`: `spring-boot-starter-security-oauth2-authorization-server` (Spring Authorization Server in Spring Security 7), Spring Session JDBC, Thymeleaf; services: `spring-boot-starter-oauth2-resource-server` |
| Docs/API | springdoc-openapi **3.2.1** |
| Office | Apache POI **6.0.0**, PDFBox **3.0.8**, LibreOffice headless in containers (DOC→DOCX, DOCX→PDF) |
| AI | `com.anthropic:anthropic-java` **3.16.0**; default model `claude-haiku-5-5`, vision fallback `claude-sonnet-5-5` (configurable) |
| Telegram | `org.telegram:telegrambots-longpolling` + `telegrambots-client` **10.4.0** |
| Tests | JUnit 5, AssertJ, Mockito, Testcontainers 2.x (Boot-managed), Spring Modulith test, ArchUnit |
| Frontend | React 19.3, TypeScript 6.0 (strict), Vite 8, React Router 8, TanStack Query 5, Zustand 5, Tailwind CSS 4.3, Radix (`radix-ui`), Motion 14, dnd-kit, cmdk, sonner, react-hook-form 7 + zod 4, oidc-client-ts + react-oidc-context, recharts 3, Vitest 5 + Testing Library, Playwright 1.65, ESLint 10 + typescript-eslint 8 |

Boot 4 gotchas: starters are modular (`spring-boot-starter-webmvc`, `spring-boot-starter-flyway`,
`spring-boot-starter-webmvc-test`, …); Jackson 3 packages are `tools.jackson.databind.*` while
annotations stay `com.fasterxml.jackson.annotation.*`; Security config is lambda DSL only.
**Verify any version-sensitive API with Context7 before relying on memory.**

## 3. Repository layout

```
rozklad/
├── pom.xml                      parent (Boot 4.2.0), BOMs, plugin management, modules
├── .mvn/maven.config            named file locks → safe parallel Maven runs
├── libs/contracts/              shared event payload records (ua.vtc.rozklad.contracts.*)
├── libs/office-docs/            diploma: one report model → DOCX and XLSX writers (plain Java on POI)
├── services/
│   ├── core/                    ua.vtc.rozklad.core      (Spring Modulith modular monolith)
│   ├── scheduler/               ua.vtc.rozklad.scheduler (Timefold)
│   ├── importer/                ua.vtc.rozklad.importer  (POI, AI extraction, normalization)
│   ├── notification/            ua.vtc.rozklad.notification (Telegram, documents, delivery)
│   ├── auth/                    ua.vtc.rozklad.auth      (sign-in: OIDC provider, accounts, sign-in page)
│   └── gateway/                 ua.vtc.rozklad.gateway
├── web/                         React SPA (Vite)
├── infra/
│   ├── docker-compose.yml       full stack (profiles: infra, app)
│   ├── docker-compose.*.yml     overlays: no-telegram (the coursework default), real-mail, lan, google-mock
│   ├── postgres/init.sql        databases + users per service
│   ├── dev/                     demo passwords, Google mock config (development only)
│   └── deploy/                  production overlay, Caddy, deploy scripts (docs/DEPLOY.md)
├── seed/                        demo data inputs (copied Excel, sample programs, sample order photos)
├── docs/                        specs (this file, DOMAIN, CONTRACTS, UI), RUNNING, DEPLOY, GOOGLE_SIGNIN,
│                                CHANGELOG-CONTRACTS, modules/
├── .github/workflows/           CI, CodeQL, deploy to production
└── scripts/                     env.sh, helper scripts
```

## 4. Services

### core (domain owner)
Owns ALL domain data: catalog, calendar, load, timetable versions, template lessons, dated
lessons, absences, changes (substitutions), orders, accounting, settings, teacher↔account link.
Spring Modulith application modules = direct sub-packages of `ua.vtc.rozklad.core`:

| Module | Responsibility |
|---|---|
| `shared` | base classes, errors (ProblemDetail), time (`Europe/Kyiv` clock, development stand time §7.1), SSE broadcaster, security helpers. Open module. |
| `catalog` | departments, specialties, groups, subgroups, teachers, cycle commissions, disciplines (+aliases), rooms, buildings, teacher↔discipline competence |
| `calendar` | academic years, semesters, week parity (+overrides), bell profiles, calendar periods (holidays, practice, study modes) |
| `load` | load items (навантаження): hours/week per group×discipline×semester, teachers, subgroup split |
| `timetable` | versions, template lessons, conflict checks, publication → materialized dated lessons, schedule queries (public), metrics, version diff, generation jobs (talks to scheduler via events) |
| `substitution` | absences, affected lessons, candidate ranking, changes, confirmation workflow |
| `order` | розпорядження: drafts per date, numbering, items, notes, publication, amendments |
| `accounting` | plan/fact/forecast per group×discipline, teacher substitution stats |
| `identity` | current user resolution, invites and password links, access grants («Доступи»), teacher↔account link; accounts live in `auth`; diploma: `AvatarUrls` signs account photo URLs (versions read from auth, cached 5 min) |
| `settings` | key/value system settings with typed accessors |
| `contingent` | diploma: students, group membership history, dated funding, subgroup assignments per semester and discipline, bulk paste from Sheets, the student-account link and `CurrentStudent` (`docs/modules/contingent.md`) |
| `journal` | diploma: gradebooks per semester × group × discipline, LESSON columns synced with the dated lessons on `ScheduleChanged`, marks and labels dictionaries, cells with an append-only audit and idempotent batches, per-request access (owner, substitute, curator, ADMIN), the gradebook read with ETag, own columns, student labels, CSV export; the read API `JournalQueries` and the in-process events `JournalEntriesChanged` / `JournalStructureChanged`; wave 1: control periods (`internal/controlperiod/`: a pure calculator and a native-SQL store, columns that follow the calendar's КП periods, API `ControlPeriods`), the now/today roll call (`internal/now/`), the SSE relay `journal.changed`, the student read `StudentJournalQueries` (`docs/modules/journal.md`); wave 2: the topic plan and lesson log (`internal/topics/`, API `JournalTopicQueries`), XLSX/DOCX/PDF exports (`internal/export/`, PDF through notification's converter), the public label facade `JournalStudentLabels`, the outbox publisher of `journal.entries.changed`; wave 3: semester finals, the closing lock and academic debts (`internal/finals/`, V2_208–V2_209, APIs `JournalFinals` and `JournalDebts`, event `JournalSemesterClosed`; while a statement is closed every grade write answers 409 `FINALS_LOCKED`), the Google Sheets migration (`internal/sheets/`, V2_218, SPI `SheetsColumnAdvisor` implemented in `assist`), the reminder feed for notification (`internal/notify/`, API `JournalDayActivity`) and the LESSON-column read `JournalLessonColumns` |
| `curator` | diploma: the curator's group (overview, excuses, rule set, notes, alerts); API `CuratorQueries`. Wave 1 tables `curator_excuse` (V2_400) and `curator_rule_set` (one row, V2_401); hours come from `JournalQueries`, excused = the mark flag or an excuse; adds `extensions.curatedGroups` to `/api/me` through `UserProfileContributor`. Wave 2: group grades, pure `RiskRules` with a live preview, the student card, notes (`curator_note`, V2_402, `If-Match`, curator and admin only) and group-wide labels through `journal.JournalStudentLabels`. Wave 3: threshold alerts (`curator_alert`, V2_403, `AlertEvaluator` after `JournalEntriesChanged` and nightly) and the daily summary feed for notification; the access panel (`internal/access/`: account states from auth, Telegram bindings from notification, claim codes through `contingent.StudentClaims`) |
| `cabinet` | diploma: the student cabinet: own grades with «як вийшла оцінка», absences, schedule by date and subgroup, «нові» marks (`cabinet_seen`) and the personal ICS feed (`cabinet_feed_token`, V2_500, SHA-256 of the token only); the notify internals for notification (digest, bot summary, substitution audience) are built from `StudentJournalQueries`, so the journal's visibility rules hold; API `CabinetQueries`. Wave 3: role homes (`GET /api/me/home`, `/api/student/me/home`) and the admin «Журнали» overview |
| `rating` | diploma: rating schemes, coefficients, extra points, snapshots; API `RatingQueries`. Wave 1: the scheme as a setting (V2_300) and coefficients per semester × specialty × course (V2_301); a pure `RatingCalculator` over `RatingCandidate`s (12/100 → 5 through `JournalGradeScales`), shared cases in `testdata/rating-cases.json`. Wave 3: extra points (V2_303: catalogue with `version`, types, claims, evidence with EXIF stripped), the curator's claims queue and the student forecast and what-if over the same calculator |
| `reports` | diploma: cross-module documents (DOCX/XLSX via `libs/office-docs`, PDF and page PNG via notification), report jobs kept 7 days, signatories; API `ReportCatalog`, SPI `ReportBuilder` (`docs/modules/reports.md`). Wave 3: absence reports `group-absences` and `department-absences` with a JSON read, and «Стан журналів» (`internal/reconciliation/`: plan from the ledger, held pairs from `JournalLessonColumns`) |
| `assist` | diploma: AI help through the importer with masking of personal data before anything leaves core, per-purpose switches, stored suggestions; API `AssistFacade` (`docs/modules/assist.md`). Wave 3: natural-language questions over a whitelisted `QueryDsl` (rules first, `NL_QUERY` second, caller scope before any read) and text drafts (`internal/ask/`), and the Sheets column advisor (`internal/sheets/`) |
| `search` | diploma: private search of the command palette (`GET /api/me/search`, `/api/student/search`): gradebooks and students in the caller's scope, teachers; native SQL on catalog, contingent and journal tables, prefix indexes `V2_103` |
| `classroom` | diploma (wave 3): one Google Classroom course per gradebook (`V2_900` links, `V2_901` settings), created idempotently through a `ClassroomGateway` (`fake` «демо-Classroom», `domain` service account, `teacher` own grant from auth), the curator's code list (XLSX/PDF); API `ClassroomQueries`, port `ClassroomCodesSender` (no-op until 4-4b); a leaf |

Rules: modules talk via public API types in their base package (e.g. `catalog.CatalogQueries`)
or via Spring application events (`@ApplicationModuleListener`). Internals live in sub-packages
(`catalog.internal…`). `ApplicationModules.of(CoreApplication.class).verify()` must pass.

**Diploma modules (DEC-26).** The six seams above exist since wave 0a; each starts with an empty API interface
that the lane delivering the feature fills. Each `package-info.java` declares
`@ApplicationModule(allowedDependencies = …)`; `ModularityTests` expects 19 modules (wave 3 added `classroom`) and pins these lists:

| Module | May depend on | Must not be used by |
|---|---|---|
| `contingent` | catalog, calendar, identity, settings, shared | coursework |
| `journal` | contingent, catalog, calendar, load, timetable, substitution, accounting, identity, settings, shared | coursework |
| `curator` | journal, contingent, assist, catalog, calendar, identity, settings, shared | coursework, journal, contingent, assist |
| `rating` | journal, contingent, curator, catalog, calendar, identity, shared | coursework, curator, journal |
| `reports` | journal, contingent, curator, rating, assist, catalog, calendar, load, accounting, timetable, identity, settings, shared | everyone (leaf) |
| `cabinet` | journal, contingent, curator, rating, catalog, calendar, timetable, substitution, identity, settings, shared | everyone (leaf) |
| `assist` | journal, contingent, catalog, calendar, identity, settings, shared | coursework, journal, contingent |
| `search` | journal, contingent, catalog, identity, shared | everyone (leaf) |
| `classroom` | journal, contingent, catalog, calendar, identity, settings, shared | everyone (leaf) |

`contingent` and `journal` declare no `allowedDependencies` yet; the ArchUnit rules below keep them away from
`curator`, `rating` and `assist`. Where they need AI they declare an SPI in their own package (for example
`contingent.RosterLayoutAdvisor`), implemented in `assist.internal` and injected as `Optional`. A port the other
way round (a leaf module that needed a same-wave type) is closed by a small adapter after the merge, for example
`reports.internal.StudentSelf`, implemented by `ContingentStudentSelf` over `ContingentQueries.studentByAccount`.

`ArchitectureRulesTest` (each new rule is proven against a deliberate violation in `ArchitectureRulesViolationTest`):
- entities and repositories stay in the module base package; controllers in the module's `web` package;
- coursework packages (including `identity`, `settings`, `shared`) never depend on any of the 9 diploma modules;
- `diplomaModulesUseJournalAndContingentThroughApi`: the six new modules never touch `@Entity` or `Repository`
  types of `journal`/`contingent`, only their query interfaces, records and events;
- the «must not be used by» column above (`curator`, `rating`, `assist`) and leaf rules for `reports`, `cabinet`,
  `search`, `classroom`;
- `outboundHttpOnlyThroughSharedHttp`: only `shared.http` builds HTTP clients (`RestClient.Builder`,
  `RestClient.create/builder`, `RestTemplate`, `WebClient`, request factories, `java.net.http`, `URLConnection`);
  injecting a ready `RestClient` is fine. Calls to outside services (Google Classroom, its OAuth token endpoint) use
  `shared.http.ExternalRestClients.forExternal(baseUrl, timeout)` (wave 3), a plain client without core's service
  token. The only exemption is `shared.web.RequestIdPropagationConfig`, a
  customizer that builds no client (move or rename it together with the rule).

**Journal events (wave 0b).** The journal announces its own writes with Spring application events published inside
the writer's transaction (`journal.internal.JournalEvents`), so `@ApplicationModuleListener`s of other modules get
them after the commit: `JournalEntriesChanged` (cell batches, history restore, own columns, student labels; carries
`actorAccountId` so a live relay can skip the author) and `JournalStructureChanged` (column sync, mark and label
edits used by a gradebook). They stay in process; the RabbitMQ contract `journal.entries.changed v1` arrives with
lane 2-4a in the `PlatformEvent` family (section 5).

**Profile contributions (identity SPI).** `identity` knows nothing about students or curators. Diploma modules
implement `identity.UserProfileContributor` (`ProfileContribution contribute(CurrentUser)`, camelCase key,
`ProfileContribution.absent(key)` = nothing for this caller); `MeController` merges them in `@Order` order into
`UserProfile.extensions` (omitted when empty). A duplicate key or a `null` contribution fails the request; a
contributor's exception is not swallowed.

### scheduler
Stateless-ish Timefold service. Consumes `generation.requested` (full problem snapshot), solves until the
timetable stops getting better (auto mode, capped by the server; older requests carry a fixed time limit),
emits `generation.progress` every ~2 s and `generation.completed` (solution + score analysis + metrics + why it
stopped). Supports stop (`generation.cancel`, the best timetable so far is returned). Keeps a small
`generation_job` table (own DB) for status/idempotency. No access to core DB.

### importer
Accepts uploads, stores files (own DB, bytea or filesystem volume), parses:
- `TIMETABLE_XLSX` — the college Excel format (deterministic POI parser; see DOMAIN §9);
- `DISCIPLINE_PROGRAM` — DOCX/DOC/PDF programs (deterministic table parser first, LLM fallback);
- `CURRICULUM` — scanned PDF curriculum (vision LLM) or XLSX;
- `ORDER_DOCUMENT` — DOCX or photo/screenshot of a розпорядження (POI for DOCX, vision LLM for images).
Produces a **draft** with a normalization report (matched / unknown / conflicts / suggestions) against a
catalog snapshot fetched from core, lets admin fix mappings, then **applies** via core REST.
Also serves `ai/parse-absence` (free text from the bot) and AI usage accounting with a daily budget.
AI access goes through a port (`AiExtractionPort`) with an Anthropic adapter and a deterministic fake
for tests. Import never writes core data directly.
Diploma (wave 0b): the assist API `POST /api/import/ai/assist/{PURPOSE}` (SERVICE_CORE only) answers core's
already masked requests for eight purposes (`ai/purpose/<X>Spec` components: prompt, closed JSON schema, model,
daily call cap). `AssistPayloadGuard` re-checks every payload before a paid call (salted hashes of the roster's
name forms sent by core, e-mails, phones, digit runs, name triples, initials) and the answer is checked against the
schema. Without `ANTHROPIC_API_KEY` and with `APP_AI_DEMO_FALLBACK=true` (refused in production) the
`DemoAiAdapter` answers assist purposes with labelled samples («Демо-ШІ») at no cost; imports and the bot never get
demo answers. `ai_usage.provider` records who answered (`docs/modules/importer.md`).

### notification
E-mail (own outbox `email_notice` → `email_message`, `EmailWorker`, SMTP; the push channel of the coursework) and,
when `TELEGRAM_ENABLED=true` (the diploma), the Telegram bot (long polling by default, webhook optional), chat bindings (group chats, teacher private
chats, admin chat), outbound queue with per-chat and global rate limiting, retries with backoff,
delivery log; renders orders to DOCX (POI, college layout) → PDF (LibreOffice) → PNG (PDFBox).
Consumes `order.published`, `substitution.confirmation-requested`, `substitution.status-changed`,
`substitution.teacher-replied`, `substitution.details-changed`, `absence.reported`, `absence.cancelled`,
`schedule.changed`, `timetable.version.published`, `generation.completed` (CONTRACTS §7). Calls core internal REST for confirmations and absences,
core public REST for schedule replies, importer for free-text absence parsing.
Diploma (wave 0b): `NotificationKind` (the coursework e-mail kinds plus all 13 diploma kinds) with per-account
preferences in `notification_preference` (channels in-app, Telegram and e-mail, digest mode, quiet hours; the
e-mail page is a facade over the same row). `ChannelRouter` decides per channel, and `TelegramTargetPolicy` keeps
personal kinds in the addressee's own private chat (diploma roadmap §5.6), checked again right before sending
(`RoutedDeliveryCheck`). `ChatAllowlist` (`TELEGRAM_CHAT_ALLOWLIST`) drops every other chat. The in-app inbox
(`inbox_item`, 90 days, `InboxWriter`) announces its unread count with `inbox.changed`. Core's documents are
converted by `POST /api/internal/documents/convert` (DOCX/XLSX to PDF or one page PNG, SERVICE_CORE only, one
LibreOffice conversion at a time; Times New Roman is metric-aliased to Liberation Serif in the image).
Diploma (wave 2): student digests (`studentdigest/`: `journal.entries.changed` → a per-student queue with a 30 min
debounce or the evening 19:00 digest, quiet hours, values read from core at send time, bodies redacted after 7 days)
and the substitution push to the affected students' private chats and inboxes; the student bot menu «Сьогодні»,
«Мої оцінки», «Мої пропуски», «Налаштування» answers in private chats only.

### auth
Sign-in service (`docs/modules/auth.md`): OIDC provider for the SPA, scripts and the service clients,
accounts with BCrypt passwords and Google bindings, lockout, sign-in sessions, the signing key. Own
database `auth`; core manages accounts through its internal API. Not behind the gateway: the browser
reaches it on the site's own origin under `/auth`. Roles `ADMIN`, `TEACHER` and (diploma) `STUDENT`; a STUDENT
account never carries a staff role (409 in the API, a trigger in the database), never has a password outside the
local demo seed and signs in with Google only on the college domain. Diploma (wave 2): account photos fetched from
Google (`*.googleusercontent.com` only, re-encoded, signed URL `/auth/avatars/{id}?v&sig`) and the own sessions API
(list, end one, end the others, sign-ins of 30 days).

### gateway
Routes (see topology), CORS for the SPA origins, Redis rate limiting per client (the subject of a valid
access token, checked against auth's JWKS, otherwise the IP) (`/api/public/**`,
the anonymous order documents, and a generous limit on every other route except SSE), 404 for the
service-to-service paths (`/api/internal/**`, `/api/admin/import/**`, `/api/import/ai/parse-absence`,
`/api/import/ai/assist/**`; the production Caddy `@api_private` matcher lists the same paths),
`X-Request-Id` generation/propagation, passes `Authorization` through. Services validate JWTs themselves.

### libs/office-docs (diploma)
`ua.vtc.rozklad:rozklad-office-docs`, plain Java on the parent-managed `poi-ooxml`, no Spring. One format-neutral
`ReportDocument` (A4 portrait or landscape, sections, blocks Title, KeyValueHeader, Table with grouped headers,
row styles, separator rules and typed cells, Paragraph, Signatures, PageBreak, optional «ЧЕРНЕТКА» watermark and a
legend) and two stateless writers behind `ReportWriter`: `DocxReportWriter` and `XlsxReportWriter` (one sheet per
section, real numbers and dates, frozen and print-repeated header, A4 fit-to-width, SXSSF above 1,000 rows).
Times New Roman everywhere (DEC-12). PDF is not produced here: it stays in notification's LibreOffice (DEC-11).
Consumers: core `reports` (wave 0b) and the gradebook export (wave 2).

## 5. Messaging

- Exchange `rozklad.events` (topic, durable). Routing keys = event names (`order.published`, …).
- Each consumer service declares its own durable queues bound to the keys it needs:
  `scheduler.q.generation`, `core.q.scheduler-results`, `notification.q.events`; each with a DLQ
  (`*.dlq`) via dead-letter exchange `rozklad.dlx`.
- Producers in core use **Spring Modulith event externalization** (`@Externalized("rozklad.events::<key>")`)
  with the JPA event publication registry ⇒ transactional outbox semantics.
  Other services publish with `RabbitTemplate` after commit.
- Payloads are JSON (Jackson 3) of records from `libs/contracts`; every event carries
  `eventId` (UUID), `occurredAt` (ISO instant), `version` (int).
- Consumers are **idempotent**: store processed `eventId` (table `processed_event` or Redis SETNX with TTL).
- Retries: Spring AMQP retry interceptor (3 attempts, exponential backoff) then DLQ.
- **Diploma event family.** New diploma events live in the sealed `PlatformEvent` family with its own topology class
  `PlatformEvents` (same exchange and envelope): `inbox.changed v1 {accountId, unread}` (notification to core) and
  the pre-declared `rating.snapshot.published v1` (no publisher yet), and `journal.entries.changed v1` (core to
  notification, ids only, through core's outbox: `EventExternalizationConfig.OUTBOUND_PLATFORM`; queue
  `notification.q.platform` with a DLQ). `RozkladEvent` stays closed, so the
  exhaustive coursework consumers keep compiling; later lanes add to `PlatformEvent`.
- **Inbox relay.** Each core instance declares its own exclusive auto-delete queue `core.q.inbox-relay.<random>`
  (TTL 60 s, no DLQ) bound to `inbox.changed` and forwards `{unread}` to the addressed account's SSE streams only.
  A lost hint is harmless: the web polls the unread count every 60 s, on focus and after an SSE reconnect.

## 6. Security

Sign-in service `auth` (`services/auth`, details in `docs/modules/auth.md`):
- One fixed issuer per environment: `http://localhost:8088/auth` in development (nginx of the `web`
  container), `https://<DOMAIN>/auth` on the server (Caddy). Containers fetch keys from
  `http://auth:8085/auth/oauth2/jwks` (`AUTH_JWKS_URI`), so resource servers configure the JWKS URI and
  validate `iss` against `AUTH_ISSUER` explicitly (custom `JwtDecoder` with
  `JwtValidators.createDefaultWithIssuer`) plus `aud` ∋ `AUTH_AUDIENCE` (`rozklad-api`).
- Roles: `ADMIN` (dispatcher / deputy director), `TEACHER`, `STUDENT` (diploma), `SERVICE` (+ the service's own
  `SERVICE_NOTIFICATION`, `SERVICE_IMPORTER` or `SERVICE_CORE`), in the flat `roles` claim;
  `TokenRoles` maps them to `ROLE_<NAME>` authorities. `sub` is the account UUID, `preferred_username` the
  actor name (`service-account-<client>` for services).
- Clients: `rozklad-web` (public, PKCE S256, redirect `<origin>/login/callback` and
  `<origin>/login/silent.html` for 5180, 5181 and 8088 in development), `rozklad-cli` (public, loopback,
  development only), `rozklad-notification` and `rozklad-importer` (`client_credentials`, roles `SERVICE` + `SERVICE_NOTIFICATION` / `SERVICE_IMPORTER`),
  `rozklad-core` (`client_credentials`, roles `SERVICE` + `SERVICE_CORE`, scope `accounts.manage` for the internal
  accounts API). Core asks for two registrations of this client: `rozklad-auth-admin` (scope `accounts.manage`,
  only the accounts API) and `rozklad-core-service` (no scope), so the token core sends to notification and the
  importer cannot be replayed against `/auth/internal/accounts`. `ProdGuard` refuses an https issuer without the
  `rozklad-core` secret.
- The SPA has no refresh token: it renews in a hidden iframe with `prompt=none` while the sign-in session lives.
- Demo users (development, fixed ids so core can link teachers and students): `admin` (ADMIN), `krentsin` and
  `nepyivoda` (TEACHER), `student1..3` (STUDENT, linked to demo students by `seed-diploma`); passwords in
  `infra/dev/demo-users.env`. The students exist only with an `http` issuer (`ProdGuard`).
- Core authorization is one table in `SecurityConfig` (order matters):

  | # | Matcher | Access |
  |---|---|---|
  | 1 | ASYNC/ERROR dispatch, `/actuator/health/**`, `/actuator/info`, api-docs | permitAll |
  | 2 | `/api/public/**` | permitAll |
  | 3 | `/api/admin/import/**` | ADMIN, SERVICE_IMPORTER |
  | 4 | `/api/admin/**` | ADMIN |
  | 5 | `/api/me` (exact) | TEACHER, ADMIN, STUDENT |
  | 6 | `/api/me/**` | TEACHER, ADMIN |
  | 7 | `/api/student/**` | STUDENT |
  | 8 | `/api/capabilities` | TEACHER, ADMIN, STUDENT |
  | 9 | `/api/assist/**` | TEACHER, ADMIN |
  | 10 | `/api/events/stream` | TEACHER, ADMIN, STUDENT |
  | 11 | the bot's `/api/internal/changes/**`, `/api/internal/absences`, … | SERVICE_NOTIFICATION |
  | 12 | `/api/internal/notify/**` | SERVICE_NOTIFICATION |
  | 13 | `/api/internal/catalog/**` | SERVICE_IMPORTER |
  | 14 | `/api/internal/**` | denyAll |
  | 15 | `/actuator/**` | ADMIN |
  | 16 | `anyRequest()` | denyAll |

  `SERVICE_CORE` and a bare `SERVICE` token open nothing in core. Ownership: a teacher may read/modify only
  their own absences, preferences and assigned changes (checked in services, not only by role).
- **Security matrix (DEC-41).** `SecurityMatrixIT` lists every handler method + path of core and requires exactly
  one row in `services/core/src/test/resources/security-matrix/*.csv`
  (`method,path,guest,STUDENT,TEACHER,ADMIN,SERVICE_NOTIFICATION,SERVICE_IMPORTER`, cells `401|403|pass`). Each
  row is called with a token per role through the production filter chain (no handler runs). A new endpoint
  without a row, a stale row or a duplicate fails the build; a lane adds its own `<lane-id>.csv`.
  `SecurityConfigTest` covers table rows that have no endpoint yet.
- Notification: STUDENT may use `/api/notify/bindings/me/**`, `/api/notify/preferences/me` and
  `/api/notify/inbox/**`; `/api/internal/**` (documents, binding counts for core) is SERVICE_CORE only.
  Importer: `/api/import/ai/assist/**` is SERVICE_CORE only (and hidden by the gateway).
- **Calls from core to other services** (DEC-32) go only through `shared.http.ServiceRestClients`:
  `forService(baseUrl, timeout)`, `notification()`, `importer()` (OAuth2 client credentials with the scopeless
  `rozklad-core-service` registration, connect timeout at most 5 s, `X-Request-Id` propagated, a 401/403 drops the
  cached token) and `forRegistration(…)` for the accounts API (`identity.internal.AccountsApiConfig`). Token
  endpoint failures surface as `OAuth2AuthorizationException`, timeouts as `ResourceAccessException`; callers map
  them to their own 503 problem. A misconfigured base URL or registration fails at startup.
  `notification()` and `importer()` return one shared client each; `forService` and `forRegistration` build a new
  client (its own JDK `HttpClient`, selector thread and connection pool) on every call, so a bean calls them once,
  in its constructor or a `@Bean` method, and keeps the result.
- Registration = invite: admin creates a teacher → `POST /api/admin/invites` → link `/invite/{token}`
  → teacher sets username/password → core creates or updates the account in `auth` through the internal
  API and links `teacher.account_id`. Passwords are BCrypt hashes in `auth`. Access by e-mail (Google or a
  password link) is granted on «Доступи» (`/admin/access`).
- Secrets only via env (`.env`, never committed). Telegram webhook (if enabled) checks the secret token header.

## 7. Configuration (env)

| Var | Used by | Default (dev) |
|---|---|---|
| `DB_HOST`/`DB_PORT` | all JVM services | `localhost`/`5433` (host), `postgres`/`5432` (compose) |
| `DB_NAME`,`DB_USER`,`DB_PASSWORD` | per service | `core`/`core`/`core`, … |
| `RABBIT_HOST`,`RABBIT_PORT`,`RABBIT_USER`,`RABBIT_PASSWORD` | core, scheduler, notification | `localhost`,`5672`,`rozklad`,`rozklad` |
| `REDIS_HOST`,`REDIS_PORT` | gateway, notification | `localhost`,`6379` |
| `AUTH_ISSUER` | resource servers, auth | `http://localhost:8088/auth` |
| `AUTH_JWKS_URI` | resource servers | `http://localhost:8085/auth/oauth2/jwks` (host), `http://auth:8085/auth/oauth2/jwks` (compose) |
| `AUTH_AUDIENCE` | resource servers | `rozklad-api` |
| `AUTH_TOKEN_URI` | core, notification, importer | `http://localhost:8085/auth/oauth2/token` (host), `http://auth:8085/…` (compose) |
| `AUTH_INTERNAL_URL` | core | `http://localhost:8085/auth/internal` |
| `CORE_AUTH_CLIENT_SECRET`, `NOTIFICATION_CLIENT_SECRET`, `IMPORTER_CLIENT_SECRET` | auth and the client | dev values in `.env.example` |
| `AUTH_*` of the sign-in service | auth | `docs/modules/auth.md`, `services/auth/src/main/resources/application.yml` |
| `CORE_URL`,`IMPORTER_URL` | notification, importer | `http://localhost:8081`, `http://localhost:8083` |
| `PUBLIC_WEB_URL` | core, notification | `http://localhost:5180` |
| `TELEGRAM_ENABLED` | notification, core | `false` (the coursework); `true` switches the bot on (the diploma) |
| `TELEGRAM_BOT_TOKEN`, `TELEGRAM_OWNER_CHAT_ID`, `TELEGRAM_MODE` (`POLLING`\|`WEBHOOK`), `TELEGRAM_WEBHOOK_SECRET`, `TELEGRAM_WEBHOOK_URL` | notification | from `.env`; used only with `TELEGRAM_ENABLED=true`; mode `POLLING` |
| `MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_FROM`, `MAIL_ALLOW_REAL_SMTP`, `MAIL_RECIPIENT_ALLOWLIST` | notification | empty `MAIL_HOST` = e-mail off; Mailpit in compose; details in `docs/modules/notification.md` «E-mail» |
| `ANTHROPIC_API_KEY`, `AI_MODEL_TEXT`, `AI_MODEL_VISION`, `AI_DAILY_BUDGET_USD` | importer | key from `.env`, `claude-haiku-5-5`, `claude-sonnet-5-5`, `2.00` (the diploma stand sets `5.00`, D-F4); per-purpose model, effort and token cap in `app.ai.purposes` (`application.yml`, chosen by `docs/diploma/AI-EVAL.md`), assist prompts versioned in `ai-prompts/<version>/` |
| `SOFFICE_PATH` | importer, notification | `soffice` (container), empty on host ⇒ conversion disabled gracefully |
| `ROZKLAD_STAND_TIME`, `ROZKLAD_STAND_TIME_ANCHOR` | core, importer, notification | empty = real time; development stand only, see §7.1 |
| `APP_SERVICES_NOTIFICATION_URL`, `APP_SERVICES_IMPORTER_URL`, `SERVICES_TIMEOUT` | core (`ServiceRestClients`) | `http://localhost:8084`, `http://localhost:8083` (host), `http://notification:8084`, `http://importer:8083` (compose and prod), `10s` |
| `UPLOAD_MAX_FILE_SIZE`, `UPLOAD_MAX_REQUEST_SIZE` | core (`spring.servlet.multipart`) | `20MB`, `21MB` (over the limit → 413 ProblemDetail) |
| `APP_JOURNAL_GRADE_MAX` | core | the system's upper bound of a grade (5..100), code default `100`; the scale itself is per gradebook (FIVE/TWELVE/HUNDRED, D-F1, `docs/modules/journal.md`); the diploma stand sets `100` |
| `AVATAR_URL_KEY`, `AVATAR_URL_KEY_PREVIOUS` | core, auth (the previous key: auth only) | unset: an http issuer (dev, stand) signs with a shared dev key, an https issuer has no photos (`AvatarGuard`); production: ≥ 32 random characters, the same for core and auth (`gen-secrets.sh` fills it); to rotate, move the old value to `…_PREVIOUS` |
| `STUDENT_DIGEST_DEBOUNCE`, `STUDENT_DIGEST_EVENING`, `STUDENT_DIGEST_POLL` | notification | `PT30M`, `19:00`, `PT1M`; the diploma stand shortens the debounce to `PT2M` |
| `app.journal.export.convert-timeout` | core | `200s` (PDF export through notification) |
| `APP_AI_DEMO_FALLBACK` | importer | unset; the diploma stand sets `true` (demo AI without a key, DEC-35) |
| `app.reports.*` (`retention`, `workers`, `queue-capacity`, `convert-timeout`, `stale-after`, `watchdog-interval`) | core | code defaults `7d`, `2`, `16`, `200s`, `15m`, `PT5M` (no YAML) |
| `app.assist.*` (`suggestion-ttl`, `timeout`, `status-ttl`, `status-failure-ttl`, `max-input-chars`) | core | code defaults `7d`, `10s`, `60s`, `15s`, `100000` |
| `AI_INTERACTIVE_TIMEOUT` | importer (assist and absence calls) | `10s`; keep it at or below core's `app.assist.timeout` |
| `TELEGRAM_CHAT_ALLOWLIST` | notification | empty = no restriction; the diploma stand lists the owner's chats (DEC-37) |
| `ROZKLAD_PROJECT`, `ROZKLAD_IMAGE_TAG`, `ROZKLAD_SUBNET`, `ROZKLAD_IP_RANGE`, `ROZKLAD_GATEWAY` | compose, `scripts/dev-stack.sh` | `rozklad`, `dev`, `172.29.0.0/16`, `172.29.1.0/24`, `172.29.0.1`; see §7.2 |
| `ROZKLAD_WEB_IP` | compose (web address, auth `AUTH_TRUSTED_PROXIES`), `scripts/dev-stack.sh` | `172.29.2.2`; must lie in `ROZKLAD_SUBNET` outside `ROZKLAD_IP_RANGE` |
| `ROZKLAD_GATEWAY_HOST_PORT` | compose (gateway port on 127.0.0.1), `scripts/dev-stack.sh` | `8080`; the diploma stand uses 18080 |

Never put an empty diploma key (for example `APP_JOURNAL_GRADE_MAX=`) into `.env`: Spring receives `""` and the
binding fails. Compose passes the pre-declared diploma variables only with `--env-file .env`, which
`scripts/dev-stack.sh` always adds.

### 7.1 Stand time (development only)

`ROZKLAD_STAND_TIME=2026-11-20T10:00` (Kyiv local time) turns the `Clock` bean of core, importer and
notification into a `StandClock`: real time plus a fixed offset, so the stand shows that moment at
`ROZKLAD_STAND_TIME_ANCHOR` (an ISO instant; empty = the service's start) and keeps ticking.
`scripts/dev-stack.sh up --time …` sets one anchor for all three services, so their clocks agree within
seconds. It exists to click through live states (current pair, today's substitutions) at any moment.

- **Follows the stand time:** everything that injects `Clock` for the domain: today, week, parity, current
  pair, `GET /api/public/meta`, substitution deadlines and reminders, orders, absences, the bot's «сьогодні»,
  `createdAt`/`updatedAt` auditing in core, the importer's daily AI budget. In notification the `@Scheduled`
  scheduler gets the shifted clock too, so the morning digest comes at 07:30 of the *stand* weekday, and the
  confirmation-deadline job compares deadlines with the stand time.
- **Keeps real time:** token validation (`NimbusJwtDecoder` with `JwtValidators`, which use their own
  `Clock.systemUTC()`; the bean is never wired in, `StandTimeTokenTest`), OAuth2 client-credential caching,
  HTTP/Rabbit timeouts, Redis TTLs, Flyway, logs; and, through `StandClock.real(clock)`: the Modulith outbox
  registry in core (`OutboxRealClock`: publication dates, staleness, resubmission, retention), dedup of
  processed events, invites and password links, the Telegram delivery outbox (leases, retries, max age), the
  Redis rate limiter, binding codes and the bot status check. Rows of those tables carry real timestamps.
- **Not shifted at all:** auth (sessions, tokens, login throttling) and scheduler (generation jobs have no
  domain dates, and its restart recovery compares job times with the process start).
- **Production refuses it.** With a public `https` `AUTH_ISSUER` or the Spring profile `prod`, a set
  `ROZKLAD_STAND_TIME` stops the service at startup (`StandClock.create`), like auth's `ProdGuard`.
- **Switching back.** Rows written under the stand time (substitution history, orders, audit columns) keep
  their future dates after a return to real time; use `reset-data` for a clean demo. Generation jobs started
  under one clock and finished under another can look stuck until the next run.

### 7.2 Diploma stand (DEC-36)

The diploma branch runs as its own compose project, so the coursework data is never touched. Only one stand runs
at a time (both use port 8088). Details and commands: `docs/RUNNING.md`, section «Diploma stand».

| | Coursework stand | Diploma stand |
|---|---|---|
| Compose project / containers | `rozklad` / `rozklad-<svc>-1` | `rozklad-diploma` / `rozklad-diploma-<svc>-1` |
| Network | 172.29.0.0/16, ip_range 172.29.1.0/24, web 172.29.2.2 | 172.30.0.0/16, ip_range 172.30.1.0/24, web 172.30.2.2 |
| Volumes | `rozklad_*` | `rozklad-diploma_*` |
| Images | `rozklad/<svc>:dev` | `rozklad/<svc>:diploma` |
| Gateway host port | 8080 | 18080 (`ROZKLAD_GATEWAY_HOST_PORT`) |
| `.env` | coursework checkout | diploma worktree (gitignored) |

`scripts/dev-stack.sh` takes the project from the shell, then `.env`, then `rozklad`. It refuses project `rozklad`
on the `diploma` and `lane/*` branches, refuses a non-`rozklad` project that keeps the `dev` tag or the 172.29
subnet, and refuses `up` while another `rozklad*` project runs. `prune` removes dangling images and build cache
older than 24 h (never volumes) and runs at the end of every building `up`; `config` prints the project, network
and tag; `seed-diploma` runs the diploma demo-data runner `scripts/seed_diploma/run.py` (one step file per lane,
safe to repeat; `scripts/seed_diploma/README.md`).

## 8. Persistence conventions

- One DB per service; Flyway migrations in `src/main/resources/db/migration`.
  Core uses version ranges per module to avoid collisions: shared `V1_0xx`, catalog `V1_1xx`,
  calendar `V1_2xx`, load `V1_3xx`, timetable `V1_4xx`, substitution `V1_5xx`, order `V1_6xx`,
  accounting `V1_7xx`, identity/settings `V1_8xx`, demo seed `V9_xxx` in `db/demo`, added only with profile
  `demo` (`DemoSeedConfig`); the rest of the demo data comes from `scripts/seed_demo.py`. Exception: timetable's
  `generation_job` migrations `V1_808`–`V1_810` sit in the `V1_8xx` range. Flyway runs with out-of-order on
  (`FLYWAY_OUT_OF_ORDER`) because modules add migrations in parallel: a lower version that lands after a higher
  one is still applied (`docs/modules/foundation.md` §7).
  The diploma's modules use major version 2, so they never collide with coursework migrations still being
  added. Diploma migration ranges (DEC-28; `out-of-order` is on in core, auth, notification and importer):

  | Service / module | Range |
  |---|---|
  | core `calendar` (diploma additions) | `V1_290–V1_299` |
  | core `contingent` | `V2_100–V2_199` |
  | core `journal` | `V2_200–V2_299` |
  | core `rating` | `V2_300–V2_399` |
  | core `curator` | `V2_400–V2_499` |
  | core `cabinet` | `V2_500–V2_599` |
  | core `reports` | `V2_600–V2_699` |
  | core `assist` | `V2_700–V2_799` |
  | core `search` | `V2_800–V2_899` (reserved, no tables) |
  | core `classroom` | `V2_900–V2_999` |
  | auth | `V1_200–V1_299` (coursework keeps `V1_0xx`, `V1_1xx`) |
  | notification | `V100–V199` (coursework keeps `V10–V99`) |
  | importer | `V100–V199` (coursework keeps `V3–V99`) |

- PK `uuid` generated in Java; `created_at`, `updated_at` (`timestamptz`), `version` (optimistic lock) on
  mutable aggregates. snake_case tables/columns. FKs + indexes on FK columns. JSONB for drafts/reports.
- `ddl-auto=validate`. No business logic in triggers.
- Dates are `date` in `Europe/Kyiv`; instants are `timestamptz` (UTC).

## 9. API conventions

- REST + JSON, plural nouns, ISO-8601 dates. Errors: RFC 9457 `ProblemDetail` with `type`,`title`,
  `detail`, `errors[]` for validation (`field`,`message` in Ukrainian for UI display).
- Status codes: 200/201(+Location)/204, 400 validation, 401, 403, 404, 409 conflict (schedule
  conflicts carry a `conflicts[]` array), 422 business rule violation.
- Pagination: `?page=0&size=20&sort=name,asc` → `{items,page,size,total}`.
- Bean Validation on request DTOs; server-side validation is mandatory (methodology).
- OpenAPI at `/v3/api-docs`, Swagger UI at `/swagger-ui.html` per service.
- SSE: `GET /api/events/stream` (core) with event types listed in CONTRACTS.

## 10. Observability

Actuator `health` (liveness/readiness groups), `info`, `metrics`; structured console logs (Boot 4
structured logging, `logging.structured.format.console=ecs` in compose), `X-Request-Id` propagated and
put into MDC: forwarded on service-to-service calls, carried by event messages as a header with
`message_id` = `eventId` (CONTRACTS §7) and put back into the consumer's MDC (`requestId`, `eventId`). Never log tokens, API keys, Telegram tokens, or absence reasons/comments.

## 11. Testing

- Unit tests for domain logic (parity, materialization, conflicts, ranking, numbering, accounting,
  parsers, normalization, constraint provider via Timefold `ConstraintVerifier`).
- Slice/integration tests with Testcontainers (PostgreSQL, RabbitMQ) for repositories, Flyway, REST
  controllers (`@WebMvcTest` + `@SpringBootTest`), event flows (Modulith `Scenario`).
- Frontend: Vitest + Testing Library for components/hooks; Playwright e2e for main flows.
- Keep tests deterministic: inject `Clock`, no sleeps, fixed seeds.

## 12. Build & run (Git Bash on Windows)

```bash
source scripts/env.sh                            # JDK 25 + Maven
mvn -q -pl services/core -am verify              # one module with deps
mvn -q verify                                    # everything
docker compose -f infra/docker-compose.yml --profile infra up -d     # postgres, rabbit, redis, mailpit
docker compose -f infra/docker-compose.yml --profile app up -d --build # all services, auth + web
scripts/dev-stack.sh up                          # the same, with jars, health waits and checks
                                                 # (project from .env: the diploma worktree starts rozklad-diploma)
cd web && npm run dev                            # SPA on http://localhost:5180
```

## 13. Code conventions

- Java 25: records for DTOs/value objects, sealed types for variants, pattern matching, `var` sparingly.
  No Lombok. Constructor injection. `@Transactional` on application services, not controllers.
- Package by feature; controllers thin; no entity leakage in REST (map to DTO records).
- Identifiers in English; **short code comments in Ukrainian** only where the decision is not obvious;
  **all UI text and API validation messages in Ukrainian**.
- No `System.out`, no secrets in code, no commented-out code, no TODO without explanation.

## 14. Definition of done (per module/agent)

1. Code compiles on JDK 25; `mvn -q -pl <module> -am verify` is green (or `npm run build && npm run lint && npm test` for web).
2. Business rules from DOMAIN.md for the module are implemented and unit-tested, including error paths.
3. Endpoints/events match CONTRACTS.md exactly (names, fields, status codes). Any deviation is documented
   in `docs/CHANGELOG-CONTRACTS.md` with the reason.
4. Configuration via env with dev defaults; works both on host and in docker compose.
5. A short module README section in `docs/modules/<module>.md`: what it does, how to run/test, known gaps.
