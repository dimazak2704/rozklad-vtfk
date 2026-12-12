# Running the whole system locally with real data

How to start the six services against the Docker infrastructure, fill them with the college's real
data through the system's own API, and check the main workflows. Everything here is for a development
PC (Windows 11 + Git Bash + Docker Desktop); the server setup is in `docs/DEPLOY.md`.

## 1. What runs where

| Container | Port (host) | Memory | Notes |
|---|---|---|---|
| postgres 18 | 5433 | — | databases `core`, `scheduler`, `importer`, `notification`, `auth` (`infra/postgres/init.sql`) |
| rabbitmq 4.4 | 5672, UI 15672 | — | `rozklad` / `rozklad` |
| redis 8 | 6379 | — | |
| mailpit | SMTP 1025, UI **8025** | — | SMTP catcher: every letter of the stand lands at `http://127.0.0.1:8025`, nothing reaches a real mailbox |
| auth | 8085 (management 8086 in the container) | 256 / 512 MB | sign-in service (OIDC issuer `http://localhost:8088/auth`), database `auth` |
| core | 8081 | heap 512 MB, limit 900 MB | domain, SSE `/api/events/stream`, Swagger `/swagger-ui.html` |
| scheduler | 8082 | 512 / 900 MB | Timefold |
| importer | 8083 | 384 / 900 MB | parsers (Apache POI, PDFBox), AI with `ANTHROPIC_API_KEY` |
| notification | 8084 | 384 / 900 MB | e-mail (to Mailpit), documents (LibreOffice), Telegram bot (coursework: only with `--telegram`; diploma: unless `--no-telegram`) |
| gateway | **8080** | 256 / 512 MB | the only entry point for clients: `http://localhost:8080/api/...` |
| web | 8088 | — | nginx with the SPA, `/api` → gateway, `/auth` → auth; every sign-in goes through it (also from `npm run dev` on 5180) |

Every port is published on `127.0.0.1` only. The stand has public
development credentials (`rozklad`/`rozklad`, `postgres`/`postgres`, Redis without a password), so on a
shared network (college or café Wi-Fi) nobody else may reach it. To use the stand from a phone, sign-in
included, start it with `--lan` (below, «Phone on the LAN»): only Caddy's https port 443 is opened, behind a key. For a demo
away from home prefer the deployed site, and leave the bot off (the default).

Heaps are set with `JAVA_TOOL_OPTIONS=-Xmx…` (wins over `-XX:MaxRAMPercentage=75` of the images) and
can be changed with `CORE_HEAP`, `CORE_MEM_LIMIT`, … in the shell or `.env`. The whole stack takes about
3.5–4 GB.

## 2. Requirements

* Docker Desktop with Compose v2; Git Bash.
* JDK 25 and Maven 3.9 (`source scripts/env.sh` sets them on this PC) — only to build the jars.
* Python 3.10+ (standard library only) for the seed and smoke scripts.
* `.env` in the repository root (gitignored, never committed). Only secrets live there:
  `ANTHROPIC_API_KEY`, and for the bot (diploma only) `TELEGRAM_BOT_TOKEN`, `TELEGRAM_OWNER_CHAT_ID`. Everything else has dev defaults in
  `infra/docker-compose.yml` (the client secrets are dev values shared by `auth` and the services). `.env.example` lists all
  variables.

## 3. Commands (`scripts/dev-stack.sh`)

```bash
scripts/dev-stack.sh up                 # infra + build jars and images + 6 services + web, waits until healthy
scripts/dev-stack.sh up --telegram      # the same with the Telegram bot (coursework default: off; diploma: on, see below)
scripts/dev-stack.sh up --no-build      # start from the images already built
scripts/dev-stack.sh up --no-web        # without the nginx SPA on :8088 (then nobody can sign in)
scripts/dev-stack.sh up --google-mock   # automated tests only: a fake Google (mock-oauth2-server, :8090)
scripts/dev-stack.sh up --no-build --time 2026-11-20T10:00   # the stand lives at that Kyiv time (below)
scripts/dev-stack.sh up --no-build --lan                     # phones on the LAN: https://<this PC's IP> (below)
scripts/dev-stack.sh up --no-build --real-mail               # letters through the SMTP of .env, allowlist only (below)
scripts/dev-stack.sh status             # containers, health, memory, URLs (Mailpit UI: http://127.0.0.1:8025)
scripts/dev-stack.sh logs core          # follow one service
scripts/dev-stack.sh seed               # real data through the API (idempotent, ~3 min)
scripts/dev-stack.sh down               # stop the app services (infra and data stay)
scripts/dev-stack.sh down --all         # stop everything; data stays in the Docker volumes
scripts/dev-stack.sh reset-data --yes   # empty the four app databases, queues and Redis (accounts stay)
scripts/dev-stack.sh reset-auth --yes   # drop the auth database; the next `up` creates the demo accounts again
scripts/dev-stack.sh config             # compose project, image tag and network of this checkout («Diploma stand»)
scripts/dev-stack.sh prune              # dangling images + build cache older than 24 h; never volumes
scripts/dev-stack.sh seed-diploma       # synthetic diploma demo data (scripts/seed_diploma/run.py), safe to repeat
```

A fresh demo database: `reset-data --yes`, `up --no-build`, `seed` (a living one: §5, «A living stand»).

**Telegram.** The coursework stand runs without the bot by default: `up` adds `infra/docker-compose.no-telegram.yml`
(`TELEGRAM_ENABLED=false` and an empty token for notification and core), notifications go by e-mail to Mailpit
(http://127.0.0.1:8025) and to the cabinet, and the web app hides the bot. The diploma stand (any project other than
`rozklad`) runs the bot by default when `.env` sets `TELEGRAM_CHAT_ALLOWLIST`, and never without it (§«Diploma stand»).
`up --telegram` / `up --no-telegram` (or `TELEGRAM=on` / `TELEGRAM=off`) override the default; with the bot on, `up`
sets `TELEGRAM_ENABLED=true` and starts the bot with the token from `.env`. One bot token can be polled by one process
only: stop any other copy (server, IDE run) first, or start this stand with `--no-telegram`. To switch the running
stack later: `scripts/dev-stack.sh up --no-build [--telegram|--no-telegram]`.

**Stand time («машина часу»).** `up --time 2026-11-20T10:00` starts core, importer and notification as if it
were Friday 20.11.2026 10:00 in Kyiv, and the time ticks on from there: the site shows the second pair as
current, «сьогодні» is that Friday, the bot's «сьогодні», deadlines and reminders follow it, and, with `--telegram`, the
bot's morning digest comes at 07:30 of the next stand weekday. `status` prints the stand time, and `GET /api/public/meta`
adds `"now"` (the stand instant) and `"standTime": true`. `up` without `--time` returns to real time (the
three containers are recreated, data stays). Sign-in, tokens, the delivery queue and the outbox keep real
time; auth and scheduler are never shifted. Rows created under the stand time keep its dates, so after a
session with it `reset-data --yes` + `seed` gives a clean demo again. It is for the development stand only:
with an `https` issuer the services refuse to start. Details: `docs/ARCHITECTURE.md` §7.1.

**Phone on the LAN.** `up --lan` (or `--lan=192.168.1.20` when detection picks the wrong adapter) adds
`infra/docker-compose.lan.yml`: Caddy (`lan-edge`) listens on `<IP>:443` with a certificate from its own
local CA and passes everything to nginx web, the way Caddy does in production. Why https: sign-in uses PKCE,
which needs `crypto.subtle`, and browsers give it only to secure contexts (https or localhost), so
`http://192.168.x.x:8088` can never sign in. The issuer becomes `https://<IP>/auth` for auth and every service,
so while the mode is on, sign in at `https://<IP>` only, on the laptop too; `http://localhost:8088` still shows
the site. `ROZKLAD_LAN_DEV=true` keeps an https issuer on a private IPv4 address a development stand (demo
accounts, stand time); with a domain or a public address auth refuses to start. Google sign-in is off in this
mode (Google does not accept private addresses as redirect URIs): use the demo passwords. `up` without `--lan`
returns to `http://localhost:8088` and stops `lan-edge`. The edge never restarts by itself: after a reboot it
stays down until the next `up --lan` (and on another network its address is gone, so it cannot start).

The key gate. The demo passwords (`infra/dev/demo-users.env`) and the dev client secrets are public in this
repository, and Docker Desktop lets its ports through Windows Firewall on every network profile (its own rules
for `com.docker.backend`), so a firewall rule limited to Private networks protects nothing. What keeps other
devices on the same Wi-Fi out is a key: without the cookie `rozklad_lan`, Caddy answers 403 with a small form
to every page, sign-in and the API, and serves only the static files of the SPA (the web manifest and its
icons are fetched without cookies). A device gets in by opening the unlock link once (`status` prints it) or
by typing the key into the form; the cookie lasts 90 days. The key is made once and kept in
`infra/dev/certs/lan-key` (gitignored); delete the file and run `up --lan` again to lock every device out.
An installed iPhone web app keeps its own cookies, so it asks for the key once more. `up --lan` warns when
Windows marks the network as Public; the gate holds there too, but prefer a home network or the deployed site.

Once per PC and phone:
1. Windows Firewall: Docker Desktop's own rules already let port 443 in. Only if the phone cannot connect,
   add a rule in an elevated PowerShell: `New-NetFirewallRule -DisplayName "Rozklad LAN stand (443)"
   -Direction Inbound -Protocol TCP -LocalPort 443 -Profile Private -Action Allow`.
2. `up --lan` copies the root of Caddy's CA to `infra/dev/certs/rozklad-dev-ca.crt` (gitignored; the CA itself
   stays in the `caddy_lan_data` volume, so the phone trusts it once). Send the file to the phone.
3. iPhone: open the file, Settings → «Profile Downloaded» → Install; then Settings → General → About →
   Certificate Trust Settings → turn the root on. Android: Settings → Security → Encryption & credentials →
   Install a certificate → CA certificate. Without this the browser warns, and the PWA cannot be installed.
4. Open the unlock link `https://<IP>/?lan_key=<key>` printed by `status` (or open `https://<IP>` and type
   the key into the form).

`up` also creates the database `auth` on an older Postgres volume and checks, through nginx, that discovery
names the issuer `http://localhost:8088/auth` and that an authorize request without a session goes to
`/auth/login`. It removes containers of services that are no longer in the compose files. A volume created
before the sign-in service may still hold the unused database of the former identity provider; the command
that drops it is in `docs/CHANGELOG-CONTRACTS.md` (entry «Sign-in service only»).

### Diploma stand

The diploma branch (`diploma`, worktree `rozklad-diploma`) runs as its own compose project next to the
coursework stand, so the diploma never writes into the coursework databases or replaces its images.

| | Coursework stand | Diploma stand |
|---|---|---|
| Compose project | `rozklad` (the default) | `rozklad-diploma` |
| Containers | `rozklad-<service>-1` | `rozklad-diploma-<service>-1` |
| Network | `rozklad_default`, 172.29.0.0/16, ip_range 172.29.1.0/24, web 172.29.2.2 | `rozklad-diploma_default`, 172.30.0.0/16, ip_range 172.30.1.0/24, web 172.30.2.2 |
| Volumes | `rozklad_pgdata`, `rozklad_rabbitdata`, `rozklad_redisdata`, `rozklad_caddy_lan_*` | `rozklad-diploma_*` |
| Images | `rozklad/<service>:dev` | `rozklad/<service>:diploma` |
| Ports | 8088, 8080 (gateway), 8081–8086, 5433, … | the same, except the gateway on 18080 (`ROZKLAD_GATEWAY_HOST_PORT`): only one stand runs at a time |

Why a second subnet and image tag: `docker compose stop` keeps the network of a stopped stand, and Docker refuses
a second network whose pool overlaps it; with one image tag a diploma build would replace the images the
coursework stand starts with `--no-build`. 172.30.0.0/16 was free on this PC (checked with
`docker network inspect` over all networks on 2026-11-20: the others use 172.17–172.29); if it is ever taken,
use the next free /16 in all three variables.

The project comes from `ROZKLAD_PROJECT` in the shell, else from `.env`, else `rozklad`. The diploma worktree's
`.env` (gitignored) is a copy of the coursework `.env` plus:

```bash
ROZKLAD_PROJECT=rozklad-diploma
ROZKLAD_IMAGE_TAG=diploma
ROZKLAD_SUBNET=172.30.0.0/16
ROZKLAD_IP_RANGE=172.30.1.0/24
ROZKLAD_GATEWAY=172.30.0.1
ROZKLAD_WEB_IP=172.30.2.2           # static web address inside the subnet; auth trusts X-Forwarded-For only from it
ROZKLAD_GATEWAY_HOST_PORT=18080     # host port 8080 is taken by another app on this PC
APP_JOURNAL_GRADE_MAX=100           # upper bound only; each gradebook has its scale (5, 12 or 100, D-F1)
AI_DAILY_BUDGET_USD=5.00            # real key on the stand: daily AI budget (D-F4)
APP_AI_DEMO_FALLBACK=true           # no API key: labelled demo AI answers
TELEGRAM_CHAT_ALLOWLIST=<owner chat id>[,<test group id>]   # notification drops every other chat, see below
```

`scripts/dev-stack.sh config` prints the project, image tag and network a checkout uses (and the network as
Docker has it now). Guards in the script:

* On branch `diploma` or `lane/*` with the project `rozklad` every command except `config` and `prune` refuses
  («курсові томи належать курсовому стенду»): a diploma checkout without its `.env` never touches the
  coursework data.
* A project other than `rozklad` must also set its own image tag (not `dev`), subnet (not 172.29.0.0/16) and
  web address (`ROZKLAD_WEB_IP`, not 172.29.*).
* `up` refuses while another `rozklad*` project has running containers and prints the command that stops it,
  for example `docker compose -p rozklad stop` (containers stop, volumes and data stay).
* `reset-data` and `reset-auth` print the project first.
* Notification enforces `TELEGRAM_CHAT_ALLOWLIST` (diploma ROADMAP §5.6): queued messages to any other chat fail
  without a retry, and the bot neither replies nor converses there. `up` starts a project other than `rozklad`
  with Telegram by default when `.env` sets the allowlist (`--no-telegram` or `TELEGRAM=off` turns it off), and
  without Telegram (as with `--no-telegram`, and it says why) whenever `.env` leaves it empty. `config` prints which
  applies.

Switching stands:

```bash
docker compose -p rozklad stop                      # the coursework stand; never `down -v`, never `volume prune`
scripts/dev-stack.sh up                             # in rozklad-diploma: build, start, wait, then `prune` (Telegram off)
scripts/dev-stack.sh seed                           # coursework reference data (groups, teachers, timetable)
scripts/dev-stack.sh seed-diploma                   # synthetic diploma data: students, journals, student1..3 links
scripts/dev-stack.sh down --all                     # stop the diploma stand, data stays
```

`prune` (also run at the end of every building `up`) removes dangling images and build cache older than 24 h;
it never removes volumes. Telegram on the diploma stand only once notification enforces the allowlist (until then
the script keeps it off), while the coursework stand is stopped (one token = one poller), and with
`TELEGRAM_CHAT_ALLOWLIST` set: from then on the stand messages only the listed chats. The compose file pre-declares the diploma variables
(`APP_JOURNAL_GRADE_MAX`, `APP_SERVICES_NOTIFICATION_URL`, `APP_SERVICES_IMPORTER_URL`, `AVATAR_URL_KEY` for core,
`AVATAR_URL_KEY` for auth, `APP_AI_DEMO_FALLBACK` for importer, `TELEGRAM_CHAT_ALLOWLIST` for notification).
All but the two service URLs are declared without a value: a container gets them only when the shell or `.env`
sets them, so the code defaults stay otherwise. Unset, `docker compose -p rozklad config` renders the coursework
stand as before plus these names (`null`) and the two in-network service URLs of core.

## 4. Demo users (test credentials)

The sign-in service creates them on start (`AUTH_DEMO_SEED=true`, dev compose only) with the passwords of
`infra/dev/demo-users.env`, which the scripts and e2e-real read too. Development only — the server uses other
passwords (`docs/DEPLOY.md` §9). Sign in at `http://localhost:8088/login` (the SPA sends you to `/auth/login`).

| Username | Role | Linked teacher |
|---|---|---|
| `admin` | ADMIN (dispatcher) | — |
| `krentsin` | TEACHER | Кренцін (СТП) |
| `nepyivoda` | TEACHER | Непийвода (НДЕКС, КБ) |

Token for scripts and curl. There is no password grant: `scripts/rozklad_auth.py` signs in through the real
sign-in page over HTTP with the public client `rozklad-cli` (code + PKCE, loopback redirect; the client exists
only with `AUTH_CLI_ENABLED=true`, i.e. in development). The token lives 15 minutes and has no refresh token:

```bash
TOKEN=$(python scripts/rozklad_auth.py token --user admin)      # or krentsin, nepyivoda
curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:8080/api/me
```

`AUTH_URL=http://127.0.0.1:8085/auth` reaches the service directly when the web container is not running (the port
is published on 127.0.0.1 only, and `X-Forwarded-For` sent there is ignored). Ten wrong passwords in a row lock a
username for a while (`Забагато спроб…`); a successful sign-in resets the count. A browser that already signed in as
that username keeps its own count (device cookie `RZ_DEVICE`), so others' failures do not lock it.

The seeds call the gateway (`API_URL`), except paths the gateway keeps private (`/api/admin/import/**`, the
importer's apply calls): those go to core on its own published port, `CORE_URL` (default `http://127.0.0.1:8081`).

**Google.** «Увійти через Google» uses the real Google client from `.env` (`AUTH_GOOGLE_CLIENT_ID`,
`AUTH_GOOGLE_CLIENT_SECRET`; setup in `docs/GOOGLE_SIGNIN.md`). Only addresses that have access in «Доступи»
(`/admin/access`) get in; others see «Цієї адреси немає у списку доступу…». Without the client the button is not
shown and the passwords remain. `--google-mock` replaces Google with `mock-oauth2-server` for the automated tests
(`web/e2e-real/google.spec.ts`), which cannot sign in to the real Google; it is not a way to use the stand.

**«Доступи».** The admin page `/admin/access` grants access by e-mail (Google, or a password link the admin
copies from the row menu), changes roles, revokes and restores access. A password link opens `/password/:token`.

**E-mail.** The demo accounts have the addresses `admin@rozklad.local`, `krentsin@rozklad.local` and
`nepyivoda@rozklad.local`; the stand trusts that domain (`MAIL_TRUSTED_DOMAINS` in `infra/docker-compose.yml`), so
their letters arrive in Mailpit (`http://127.0.0.1:8025`). The compose file sets every `MAIL_*` of notification
itself, so real SMTP settings in `.env` never reach the stand; the service also refuses a real SMTP server while
`PUBLIC_WEB_URL` is plain http (`MAIL_ALLOW_REAL_SMTP=true` overrides that deliberately). A service run on the host
has no letters unless `MAIL_HOST=localhost MAIL_PORT=1025 MAIL_STARTTLS=false MAIL_FROM=rozklad@rozklad.local`.

**Real mail on the stand.** `scripts/dev-stack.sh up --real-mail` adds `infra/docker-compose.real-mail.yml`: letters go
through the SMTP server of `.env` (`MAIL_HOST`, `MAIL_PORT`, `MAIL_USERNAME`, `MAIL_PASSWORD`, `MAIL_FROM`; for Gmail
`smtp.gmail.com`, 587, an app password of an account with two-step verification, and `MAIL_FROM` equal to that
mailbox), but only to the addresses of `MAIL_RECIPIENT_ALLOWLIST` (comma-separated, your own). The stand's data holds
addresses of real people, so without the list the service keeps the channel off, and a letter to any other address
becomes FAILED unsent («Не надіслано: адреси немає в MAIL_RECIPIENT_ALLOWLIST.»). `gmail.com` counts as trusted in
this mode, so the owner's `name+teacher@gmail.com` aliases work as teacher addresses without Google sign-in.
`up` without the flag returns to Mailpit; `status` says which one is on.

## 5. What the seed creates (`scripts/seed_demo.py`)

Every step is a call to the running system (no SQL); a repeated run skips what exists.

1. **structure** — 5 departments, 11 specialties (КІ = 123 «Комп’ютерна інженерія»; others only letters,
   DOMAIN §12), 2 cycle commissions.
2. **calendar** — «I семестр 2026/2027» 01.09–30.12.2026 (week 1 = чисельник, active) and «II семестр
   2026/2027» 19.01–30.06.2027, bell profile «2 зміни, 60 хв» checked against the college bells; 19.10.2026 =
   week 8, знаменник.
3. **import** — `seed/schedule-2025-26.xlsx` uploaded as `TIMETABLE_XLSX` → parsed (56 groups, 1077 lessons,
   85 warnings: typos merged, two curators, clashes in the file) → review (READY) → apply: catalog (352
   entities) and the draft version «Розклад 2025/26 (імпорт з Excel)».
4. **periods** — from the notes of order №35: 3rd course online 01.09–31.10, 4КІ online 01.09–31.10,
   4ЕА/4ВЕ/4РТ/4ОП offline 01.09–31.10 (created before publication, which uses them). The practice of 2КІ3
   19.10–30.10 from the same order comes from the academic calendar (step 5), not from here.
5. **academic** — `seed/academic-calendar-2026-27.xlsx` uploaded as `ACADEMIC_CALENDAR_XLSX` → parsed (56 groups,
   11 codes) and checked by core (dry run) → apply: the importer's periods of every group (national resistance
   «Основи національного спротиву», room 401: 4ОП1 05.10–16.10, 4ОП2 19.10–30.10, 4ВЕ 02.11–13.11, 4КІ1
   16.11–27.11, …; practice, sessions, ЗУ, holidays) and the theory weeks/exams per group. Also before
   publication, so those groups have no pairs in their periods; parts outside the semesters are reported and
   left out. Skipped when core already has imported periods; a blocking report row stops the seed.
6. **publish** — the Excel has 63 hard conflicts (61 rooms, mostly 3rd vs 4th course: the 3rd course studied
   online; 2 teachers). The seed resolves them in the editor like a dispatcher: the PE lessons of Папулова
   for 2ЕА1/2М/2Ф become a stream; a double-booked room stays with one lesson and the others (3rd course
   first) are left without a room; Овчар's NUM-only Матем. in 2КІ1 is left without a teacher. Then the version
   is published from 01.09.2026 (17 106 dated lessons before the academic calendar existed; fewer with it) and
   646 load items are derived from it.
7. **accounts** — `krentsin` and `nepyivoda` linked to their teachers (`PUT /api/admin/teachers/{id}/account`).
8. **order35** — order №35 of 19.10.2026 rebuilt from `seed/orders/order-035-2026-10-19.jpg`: numbering of the
   semester starts at 35 (`PUT /api/admin/orders/numbering`), teachers Ємельяненко and Яцуба and the
   discipline ЗУ «Захист України» added, absence of Крисак Л. (4 affected lessons), 16 changes (BLOCK 1ТК1 1-4,
   2 × ADDITIONAL, 2 × CANCEL of a subgroup, 2 × REPLACE_TEACHER, 9 × REPLACE_DISCIPLINE «Зв.зам.»; in the default
   approval mode NOTIFY they are confirmed at once — in mode CONFIRM Непийвода confirms hers in the cabinet and the
   dispatcher confirms the rest), the 5 notes of the original, publication →
   №35. Printed sheet: `GET /api/documents/orders/{id}.pdf|png|docx`.
9. **names** — first names (and patronymics where public) of 108 of the 109 real teachers from `seed/teacher-names.csv`
   (`PUT /api/admin/teachers/{id}` with the version; short and display names stay). Sources are public: the
   cycle commission pages of vtc.vn.ua (Wayback snapshots 2025-2026; the site itself does not answer from
   here) and the «Кадрове забезпечення» PDFs of the OPPs on the college's Google Site. A row is used when the
   initials of the schedule fit, or, for a surname without initials, when one current person has that surname
   and the disciplines match; each row names its source. A name set by hand is kept.

A living stand (by name, not in the default run; the stand time `--time 2026-11-20T10:00` fits the dates):
- **`seed recent`** — every study day from 20.10 to 18.11: 1–3 new absences (sick leave over 2–4 days, personal,
  business trip, other), the system's own plan for each absence accepted (`GET /api/admin/absences/{id}/plan`:
  another discipline of the group by its own teacher «Зв.зам.», merged subgroups, a cancelled pair), and the
  order of the day published (№36…). Deterministic (seeded by the date) and resumable. Groups in a period of the
  academic calendar (4ОП2, 4ВЕ, 4КІ1 from 16.11) have no pairs then, so no absence reaches them.
- **`python scripts/demo_day.py --publish`** — then Thursday 19.11 (published) and
  Friday 20.11 with every kind of decision and four lessons left «Потрібне рішення» (the docstring lists them).
  4КІ1 is on national resistance those days, so the scenario uses 4КІ2, 4КІ3 and other groups.

With the bot on (`--telegram`), the owner's chat (`TELEGRAM_OWNER_CHAT_ID`) is bound as the dispatchers' chat at
start-up, so it gets a message for every absence and every order the seed creates; for a quiet seed run the three
commands without the bot, then `up --telegram` again; with the bot on, `demo_day.py` also needs `--allow-chat='<masked id>'`. Without
the bot (the default) the letters land in Mailpit.

Differences from the paper original that the data does not allow to avoid: rows are sorted by course and
group (the original is unsorted), «Ін. мова Крисак Л.» of a subgroup prints «Крисак Л. (п.)», ADDITIONAL rows
print «ДОДАТКОВО» on the left, НДКС prints as the catalog's short name «НДЕКС», the duplicated last row
«1ОП2 4 БЖ Погосян 403» of the original exists once.

## 6. Checking the workflows (`scripts/smoke_workflows.py`)

```bash
python scripts/smoke_workflows.py public                  # read-only: meta, search, week schedules, changes, bells, iCal
python scripts/smoke_workflows.py substitution generation # creates data on 12.11.2026 and a generated draft
python scripts/smoke_workflows.py ai                      # ONE paid Anthropic call (curriculum scan)
```

E-mail by hand: as `admin`, give Кренцін a substitution (NOTIFY, the default); two minutes later (the settle delay
that lets a quick correction replace the first letter) «Вам поставили заміну: …» from «Розклад ВТФК» is in Mailpit,
with «Відкрити кабінет» pointing to `http://localhost:8088/me?change=…`. «Надіслати тестовий лист» on «Сповіщення»
(`POST /api/notify/email/me/test`) arrives within seconds; the dispatcher's log is `GET /api/notify/email/deliveries`.

`substitution`: absence of Непийвода → affected lessons → ranked options → change for Кренцін (NOTIFY:
confirmed at once; CONFIRM: pending) → he declines in the cabinet → asked again → confirms → the rest cancelled → dashboard → order №36 → teacher's own schedule →
PDF; SSE events `absence.created`, `change.updated`, `order.published`, `schedule.changed` are checked on
`/api/events/stream` through the gateway. `generation`: 10-second Timefold run for 4КІ1/4КІ2, result version
readable. `ai`: the curriculum PDF through the importer's vision model, review, apply → load items. The
smoke run leaves data behind; reset and seed again for a clean demo.

To keep AI cheap while testing, put `AI_MODEL_VISION=claude-haiku-5-5` into `.env` and run `scripts/dev-stack.sh up --no-build`:
the curriculum costs ~$0.003 with Haiku 5.5 instead of ~$0.05 with Sonnet 5.5, but Haiku returned only 2 of the
12 rows Sonnet reads for semester 7 (`docs/modules/importer-ai-samples.md` §6) — use the default vision model
for real imports.

### The SPA against the stack (`web/e2e-real`)

An opt-in Playwright suite (not part of `npm run e2e`, which uses the mock API) drives the SPA through the
gateway with real sign-ins of the demo users on the page of the sign-in service. It starts its own Vite dev
server on 5180 without mocks (its issuer is `http://localhost:8088/auth`, `web/.env.development`);
`REAL_BASE_URL=http://localhost:8088` runs it against the nginx container instead, `REAL_REUSE_SERVER=1` reuses a
dev server already on 5180. API calls of the tests take tokens the same way as `scripts/rozklad_auth.py`
(`e2e-real/support/tokens.ts`).

`auth.spec.ts` covers sign-in with `returnTo`, sign-out, the wrong-password and lockout messages. The silent renew
test (a hidden iframe with `prompt=none`, no refresh token) waits for a real renewal, so it needs a short token:

```bash
AUTH_ACCESS_TOKEN_TTL=2m docker compose -f infra/docker-compose.yml --profile app up -d --no-build auth
cd web && REAL_SILENT_RENEW=1 npx playwright test -c playwright.real.config.ts auth
# afterwards: scripts/dev-stack.sh up --no-build (back to 15 minutes)
```

```bash
cd web
npm run e2e:real                                   # desktop 1440, tablet 768, phone 375; headless
npx playwright test -c playwright.real.config.ts --project=desktop dispatcher   # one file
```

It checks the public pages against the API answers (week grid and day list of 4КІ1, parity of 19.10.2026,
teacher, room, bells, changes of order №35 with PDF/PNG), error and offline states, and on desktop the
dispatcher and teacher workflows, and the import review of a program without weekly hours (parameters fixed on the page, nothing applied; the job is left with empty parameters). It changes data: the substitution test creates an absence of Кренцін on one
pair, Непийвода confirms it in her cabinet and the order of that date is published (the next number, №36 on a
fresh seed). The date is the first school day a week ahead without an absence of Кренцін and without an order,
so the suite can run again; a two-day absence of Стець is created and cancelled. For clean demo data afterwards:
`reset-data --yes`, `up --no-build`, `seed`.

`REAL_STOP_SERVICES=1` adds one more desktop test: it stops the importer container (`docker stop`), checks that the
import page shows «Сервіс тимчасово недоступний» (gateway 503) with a retry while the rest of the panel works,
starts the container again and waits until it is healthy (about a minute).

## 7. Troubleshooting

* A service stays `starting`: `scripts/dev-stack.sh logs <service>`; the JSON lines have `log.level` and
  `message`.
* 503 «Сервіс входу недоступний» on invites or account links: core cannot reach `auth`
  (`scripts/dev-stack.sh logs auth`; core needs `CORE_AUTH_CLIENT_SECRET` equal on both sides).
* 401 on every API call right after `auth` restarted: in development the signing key lives in memory, so tokens
  issued before the restart are invalid — sign in again. The services fetch the new key by its new `kid` by themselves.
* The importer reports «Не вдалося отримати каталог із сервера розкладу»: core was down during parsing; save mappings
  (`PUT /api/import/jobs/{id}/mappings` with `{"mappings": []}`) to match again.
* `GET /api/documents/orders/{id}.pdf` is 404 for a moment after publication: notification gets the order
  through the `order.published` event.
* Port 5432 belongs to a local PostgreSQL, therefore Docker Postgres is on 5433.
* No letter in Mailpit: substitution letters wait two minutes first. Then, as the person,
  `GET /api/notify/email/me` says whether the address is `VERIFIED` and which kinds are on; as an ADMIN,
  `GET /api/notify/email/status` shows the channel (`DEV_CATCHER` on the stand) and
  `GET /api/notify/email/deliveries` every letter with its status and error («Неактуальне: …» = the change moved on
  before the letter left). notification logs skipped people by account id (`no_address`, `unverified`,
  `opted_out`), never by address.
* notification logs «… event(s) in notification.q.events.dlq failed every retry»: some events (an order, a
  substitution, an admin notice) were not handled, usually because notification's database was down for more
  than about a minute. Fix the cause, then, as an ADMIN, `GET /api/notify/events/dead-letters` shows how many and
  `POST /api/notify/events/dead-letters/replay` sends each of them back once (handlers skip events they already
  handled). A message that fails again returns to the DLQ; an unreadable one stays there for a developer
  (RabbitMQ management, `http://127.0.0.1:15672`). The gauge `notification.events.dead_letters` has the count.

## 8. Test coverage

CI sends both reports to SonarCloud (`sonar-project.properties`); the same reports can be built locally.

* **Backend:** `mvn verify` (or `mvn -pl services/core -am verify` for one service). JaCoCo records the unit
  (surefire) and the integration (failsafe, Testcontainers) tests into one `target/jacoco.exec` per module and
  writes the report at `verify`: open `<module>/target/site/jacoco/index.html`; `jacoco.xml` next to it is what
  SonarCloud reads. A module whose tests did not run (`-DskipTests`) has no report.
  On Windows the JaCoCo agent cannot write to a path with non-ASCII characters (a Cyrillic folder name): Maven
  then prints «Skipping JaCoCo execution due to missing execution data file». Point the data file at an ASCII
  path: `J='C:/Temp/jacoco/${project.artifactId}.exec'; mvn verify -Djacoco.destFile="$J" -Djacoco.dataFile="$J"`.
* **Web:** `cd web && npm run test:coverage`: the same tests as `npm test` plus a summary in the console,
  `web/coverage/lcov-report/index.html` and `web/coverage/lcov.info` (for SonarCloud). Tests, the mock API
  (`src/mocks`), test helpers and the dev kitchen sink are not counted.
