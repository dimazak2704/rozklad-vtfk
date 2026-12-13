# UI / UX spec — web SPA and Telegram bot

> **Telegram in the coursework.** The bot is switched off (`TELEGRAM_ENABLED=false`); it lives on in the diploma
> branch. The SPA reads `features.telegram` of `GET /api/public/meta` (`useTelegramEnabled`; a missing field is an
> older core, which had the bot, so it counts as on; meta not loaded counts as off) and, while it is false, shows no
> bot UI at all: no `/admin/telegram` (not in the menu or the palette, the address answers «Такої сторінки немає»),
> no bot alert on «Сьогодні», no Telegram block in the cabinet or on `/about`, no bot link in the footer. Requests and notices reach teachers in the cabinet and by e-mail, so the
> texts say «Чекаємо відповіді в кабінеті», «Нагадати», «отримає свої рядки листом». Everything marked *(bot)*
> below appears only when the bot is on.

All UI text in **Ukrainian**. The owner's explicit requirements: a real-looking college website (not a generic
admin template), very high usability, intuitive, hovers and tooltips everywhere, nice motion, light + dark theme,
**no "AI slop" look**, and small «wow» conveniences.

## 1. Information architecture (public first)

The main audience is students, parents and teachers who just want *the schedule now*. They never log in.

```
/                         Public home = schedule finder (not a marketing page)
/g/:code                  Group schedule (e.g. /g/4КІ1) — day / week view, changes highlighted
/t/:id                    Teacher schedule (public short names only)
/r/:id                    Room schedule + occupancy
/changes                  Changes (заміни) today / tomorrow / another date, grouped by group, filterable. Guests:
                          dates from publicHistoryFrom on (an older one shows «Цей день уже в архіві»); staff: any
                          date. /g, /t, /r follow the same window by whole weeks (CONTRACTS §1 «Public history window»)
/bells                    Bell schedule (profile in effect, today's highlighted)
/about                    About the system (methodology requires an «about» page) + Telegram bot link *(bot)*
/privacy                  Privacy policy (linked from the footer, the sign-in page and Google's consent screen)
/invite/:token            Teacher registration by invite
/login                    → sign-in service /auth/login (code + PKCE). After login: ADMIN → /admin, TEACHER → /me.
                          Inside Telegram, Instagram or Facebook it first offers to open the system browser (Android:
                          one button; iPhone: «Скопіювати посилання» with a Safari hint), because Google refuses
                          embedded views
/claim                    First sign-in by the code on a slip (diploma): reads #CODE once, «Ви — … з …?», then Google;
                          the same in-app browser hint first; phone first, no site chrome
/login/callback           OIDC callback (the code is exchanged here, then the role decides where to go)

/me                       Teacher cabinet: my day/week, my substitutions (confirm/decline), report absence,
/me/absences              preferences (unwanted slots grid), connect Telegram (deep link + QR) *(bot)*.
/me/preferences           /me?change={id} (link in e-mails) scrolls to that request and highlights it
/me/notifications         «Сповіщення»: one table of kinds × channels (застосунок, Telegram *(bot)*, пошта), «одразу /
                          раз на день» and quiet hours; a switch applies at once with «Скасувати»; below 768 px a list
                          with a sentence per kind; a change from another tab is shown. The e-mail address and the
                          test letter stay on the page. Students have the same page at /s/notifications
/me/profile               «Профіль» (diploma; /s/profile for students): who I am and my roles, a readiness ring with
                          the next step, password (staff), Telegram *(bot)*: QR on a computer, «Відкрити Telegram» on
                          a phone; theme, sign-out
/me/journal/now           «Перекличка» (diploma): the current or next pair, tap cycles «н» → «в» → present, long press
                          or «⋯» for all marks, «Усі присутні» with undo; offline queue «N не синхронізовано» and a
                          conflict choice «Залишити моє / Як у журналі»
/me/curator               «Моя група» (diploma, curators only): four facts, «Потребують уваги», the absence matrix by
/me/curator/:groupId      months or disciplines (cards below 768 px), a student's absences pair by pair and «Додати
                          довідку»
/me/journal               «Журнал» (diploma): my gradebooks of the semester grouped by group, with a role badge
/me/journal/:gradebookId  (Мій журнал / Заміна / Куратор). The gradebook: an ARIA grid (sticky names and date + pair
                          header rows, roving cell, column virtualization over 60 columns), «Уся група / Підгрупа N»
                          as ?sub=N, a legend of the marks and labels on screen; below 768 px one column at a time
                          as a list (?col=). Editing like Sheets for the owner, a substitute and ADMIN (with a
                          reason): type to edit, Enter/Tab/Esc/F2, Delete, mark autocomplete, Shift+arrows and
                          mouse drag, Ctrl+C/V as TSV (one atomic batch), Ctrl+D and Ctrl+Enter fill, Ctrl+Z/Y
                          undo a whole action, a conflict dialog with both values, comments (Shift+F2), cell and
                          student labels, own columns, the cell history with «Повернути це значення», CSV, print.
                          Wave 2: a pinned summary block on the right («Сер.», «Оцін.», «Пр., год», «Зап.», sortable,
                          ?sort=) with two highlight rules in the legend (average below «задовільно», a quarter or more
                          of the hours missed), a density toggle, Ctrl+F search, «Коментар бачить студент»,
                          ?student= highlights a row; «⋯» has «Теми пар» (side panel, a bottom sheet on phones),
                          «План тем», Excel/Word/PDF and the group Excel. On phones the column list grades through the
                          `MarkPickerSheet` (owner, substitute, ADMIN) with a date-chip strip and ?view=col|student
/me/journal/:id/plan      «План тем» (diploma, J-02): ordered topics with sections, kind and hours, «Пройдено N з M тем ·
                          відставання K пар», drag/keyboard/«Вище·Нижче» reorder into a draft, «Зберегти план», paste or
                          program import with a preview; curators and viewers read only
/me/timesheet             «Мій табель» (diploma, D-04; teacher, nav «Ще» order 4.5): a sentence, the month track, rows
                          with day strips (a table from 768 px), semester progress, ?month=, XLSX/DOCX/PDF
/me/inbox                 «Вхідні» (diploma, P-04; /s/inbox for students): every notification by day; the bell in the
                          header and the admin top bar shows the unread count and the latest items
/me/journal/settings      «Налаштування журналу»: own marks (code, meaning, absence and hours, effect on the
                          average, colour) and labels (target, name, meaning, colour); the college ones read-only;
                          wave 3: the final formula of a gradebook with a live «у кого зміниться» preview
/me/journal/:id/migrate   «Перенести з Google Sheets» (diploma wave 3, J-08; owner or ADMIN): file → a strip of
                          columns with confidence chips and a target per column → students to confirm → a coloured
                          preview (new, overwrite, refused) → apply in one step; the latest imports with «Скасувати»
/me/journal/health        «Стан журналів» (wave 3, D-03; teacher «Ще» 4.6, dispatcher /admin/journal-health under
                          «Щодня»): a sentence, an hours track per gradebook, one sentence and one action per issue
/me/reports/absences      «Звіт про пропуски» (wave 3, C-03; curator and ADMIN): a sentence, a student × discipline
                          table (a list below 768 px, worst first), month arrows, ?group&month, XLSX/DOCX/PDF
/me/curator/:groupId/access «Доступи» (wave 3, S-02): a ring «N/M підключено», a sentence about the rest, Telegram,
                          per row «Видати код» (print slip with QR or copy link), «Нагадати» text without names
/me/curator/claims        «Заявки на бали» (wave 3, R-05): the curated groups' claims, approve or reject with a note;
                          on phones a card swipes right or left
/me/ask                   «Питання» (wave 3, A-03; «Ще» 4.7): a question, its reading as chips that can be changed in
                          place, the table and Excel/CSV
/me/classroom             «Google Classroom» (wave 3, I-01): gradebooks of the group with their Google Classroom class, code
                          copy, «Створити відсутні» with a plan first, link an existing class, the curator's list as
                          XLSX/PDF; ADMIN /admin/classroom with the name template and a live example
/me/journal/:id/print     The gradebook on A4 landscape sheets (25 columns per sheet, names on each), no site chrome

/admin                    Dispatcher dashboard for today/tomorrow
/admin/journals           «Журнали» (diploma): every gradebook of the semester by group, a group filter and search
                          («Фільтри» sheet on phones); a primary phone tab of the dispatcher
/admin/rating             «Рейтинг»; wave 3 adds the «Додаткові бали» tab (catalogue of achievements, claim window)
/admin/documents          «Документи» (diploma): the report catalog, parameters (a bottom sheet on phones), the live
                          PNG preview of the first page with paging, DOCX/XLSX/PDF download (Web Share on phones)
/admin/ai                 «ШІ» (diploma): the AI mode in one sentence (real, «Демо-ШІ», off), the purpose switches
                          grouped by «Без даних студентів» / «З даними студентів» (DEC-10), today's usage per purpose
/admin/changes            Absences → affected lessons → ranked options → confirmations (main daily screen)
/admin/orders             Order drafts by date, preview in college layout, publish, amend, archive + search
/admin/timetable          Base timetable editor (grid, drag & drop, conflicts, versions, diff, publish); on a phone
                          a read-only version summary first, the day-by-day grid behind «Переглянути сітку по днях»
/admin/generation         Generator: params, live progress, before/after metrics, apply as draft; on a phone the
                          progress, result and history, the parameters behind «Показати параметри»
/admin/load               Load (навантаження) per group/semester with weekly pattern visualisation
/admin/accounting         Plan/fact/forecast, «вичитано» alerts with one-click actions, teacher stats
/admin/import             Upload Excel/DOCX/PDF/photos, review drafts, resolve mappings, apply
/admin/catalog/*          Groups, teachers, rooms, disciplines (+aliases): list with search/filter/sort, forms
/admin/students           Students (diploma): a group's roster with search, the student card (membership history,
                          dated funding, subgroups) in a side drawer, «Підгрупи» per semester; the «Доступ» column
                          and «Надати доступ групі» with a plan first; the card grants, disables and re-enables
                          access and links to «Код доступу» (/admin/students/:id/claim: create, print the A4 slip
                          with a QR, revoke); «⋯ → Завантажити файл» opens /admin/students/import (xlsx/xls/csv or
                          pasted rows, «Ми зрозуміли так» with a role chip per column, a dry run per group, then all
                          or nothing; /admin/students/paste opens the same page)
/admin/curator-rules      «Пороги пропусків» (diploma): warn/critical hours, per semester or worst month, risk values
/admin/rating             «Рейтинг» (diploma): the formula as settings with a live five-student example, the
                          invariant error beside the field; discipline coefficients per semester × specialty × course
                          (steppers on phones, paste from Sheets, copy from the previous semester)
/admin/calendar           Semesters, parity overrides, bell profiles, periods (holidays, practice, study modes)
/admin/period-kinds       Period kinds (code, colour, effect, note template)
/admin/telegram           Bot status, chat bindings, binding codes/deep links, delivery log *(bot; route `feature`)*
/admin/notifications      «Сповіщення»: mail server status line (SMTP / Mailpit / off), my dispatcher e-mails
                          (+ substitution e-mails if the account has a teacher), «Журнал листів» (masked addresses,
                          filters by status and kind)
/admin/settings           Approval mode, signatory, numbering, AI model/budget, public visibility, hours per pair
/admin/access             «Доступи»: who can sign in; the account editor also sets the e-mail letters go to (an
                          address Google confirmed is read-only there: unlink Google first)

/s, /s/*                  Student cabinet (diploma, DEC-06): `StudentLayout` (shared header with the cabinet's
                          sections, no site footer, content padded above the bottom tabs and the safe area);
                          pages come from `student.routes.ts`. STUDENT only (RoleGate sends a student who opens
                          /me or /admin back to /s with a toast). /s «Сьогодні»: today's pairs of the student's
                          group and subgroups (the next study day on a day off) with the «зараз» line, from the
                          cabinet schedule (own subgroup by date, unseen changes highlighted) and the calendar
                          subscription card. /s/grades «Оцінки» (disciplines with average and КП), /s/grades/:id
                          (every entry with public comments; ?column= highlights one, the target of digest links;
                          each entry opens «Як вийшла оцінка»), /s/absences «Пропуски» (hours, excused apart).
                          Wave 3: /s/rating «Мій рейтинг» (forecast ring with the target mark, «Що, як…» steppers,
                          the shortest path to the scholarship, extra-point claims in three steps with a photo or
                          PDF); the «Сьогодні» sentence counts the student's pairs and unexcused hours
```

Public header: mark + «Розклад ВТФК», links Розклад · Заміни · Дзвінки, search (`Ctrl K`), «Увійти» or the avatar.
Admin layout: compact left sidebar (icons + labels, collapsible), top bar with date switcher
(«Сьогодні / Завтра / дата»), command palette, user menu. Mobile: public bottom tab bar
(Розклад · Заміни · Дзвінки; search is an icon in the header). Every role has a bottom tab bar on phones (at most four tabs plus «Ще»,
`web/DESIGN.md` §9): teacher «Сьогодні · Журнал · Розклад · Ще», dispatcher «Сьогодні · Заміни · Журнали · Ще» below
1024 px instead of the old side drawer, student «Сьогодні · Оцінки · Пропуски · Ще» (the college timetable is the first
item of «Ще»); dialogs open as bottom sheets below 768 px.

Admin on phones (DEC-18, lane 1-8): every admin page works from 360 px, without sideways scrolling of the page.
Four wide tools keep their full form for a computer and show a read-only summary on a phone, with one quiet line
«Відкрийте на компʼютері.» (`components/phone/OpenOnComputer`) that says what is there: the timetable editor
(version summary; the day grid on demand), the generator (progress and result; parameters on demand), the
calendar's semester graph (the week list below 1024 px) and the load table (a list below 768 px). Everything else is
fully usable on a phone: import drafts switch to phone layouts (one day of the timetable at a time, order rows in three
columns, an order row editor as one card per row, curriculum and calendar periods as lists), «Заміни» drills down
absences → pairs → options below 760 px of its own width, and the order sheet scales to the screen.

## 2. Visual direction — anti «AI slop» rules

The visual language must come from this product (a Ukrainian college timetable), not from a template.
Before coding UI, run the design skills (`impeccable`, `frontend-design`; then `better-*` for exact values)
and keep the decisions in `web/DESIGN.md` (palette, type scale, spacing, radii, motion tokens, components).

Hard bans (the "slop detector" checklist — `web/scripts/slop-check.mjs` must grep the source and fail CI):
- purple/indigo→pink gradients, glassmorphism everywhere, neon glows, gradient text, random blobs;
- emoji as icons in UI chrome; stock "sparkles ✨ AI" decorations; generic 3-feature hero sections;
- centered-everything landing with a big CTA and no real content; lorem ipsum; fake testimonials/stats;
- uniform rounded-2xl cards with drop shadows for everything; identical icon-in-circle tiles;
- Inter/Roboto as the only face with default weights and no typographic hierarchy;
- `light-dark()` inside token variables (it resolves at `:root`, so light islands turn dark);
- grey-on-grey low-contrast text; meaningless placeholders («Welcome back!», «Get started»).

Positive direction — «Повітря» з живим часом (round 8; the full system is `web/DESIGN.md`):
- **A calm personal calendar where only time moves.** One sky-blue signal marks "now" (the countdown, the
  now-line, the current pair); everything else is ink on a cool canvas with hairlines, quiet until the user
  hovers, taps or asks. The earlier "tram stop timetable" world (navy band, condensed digits, route plates,
  departure-board rows) is retired.
- **One loud thing per screen.** Home leads with the countdown («4 пара · 38 хв до дзвінка»), a group page
  with the group code and the week grid, admin «Заміни» with the decision. Say it in a sentence, not in a
  number: «Далі перерва 20 хв, 5 пара о 13:30», «Вирішено 3 з 7 пар» — no KPI tile rows, no zero counts.
- **Restraint budget.** Per area: one primary button, at most two secondary, the rest in `⋯`; rows show no
  buttons at rest; parity and week number once per screen; no description under page titles.
- **Every page has a way back.** `PageHeader` shows «‹ Розклад» / «‹ Мій розклад» from the route registry;
  the mark always leads home; no dead ends — empty states say what happens next and offer one action.
- **States are shape and word first, colour second:** change = amber wash + the old value struck through,
  cancelled = red strike and «Пари не буде», added = green wash, room change = `ауд. ~~301~~ 208`,
  moved = dashed outline; numerator/denominator = a half-filled disc, never a colour.
- **Type:** Manrope (UI and text) and Geologica (headings and tabular figures), both OFL via
  `@fontsource-variable`, full Ukrainian Cyrillic. No uppercase labels, no eyebrows.
- **Discipline colour** is only an 8 px dot before the title (five hues from `lines.css`), never a fill.
- **Themes follow the system** by default; the override lives in the footer and the user menu. Dark is
  layered by lightness (higher layer = lighter), washes stay low-chroma, the accent flips lighter with dark
  text on it. Light «paper» islands (`data-theme="light"`) stay light in dark mode.
- **Motion only answers time and state:** the now-line glides, the countdown digits roll, a finished pair
  settles, a live change draws its strike once; nothing loops except the spinner, and
  `prefers-reduced-motion` turns it all off.

## 3. UX rules

- Every icon-only button has a tooltip (Radix Tooltip, 300 ms delay) and `aria-label`.
- Every lesson cell has a hover card: full discipline name, teacher full name, room, time, change details
  (who replaced whom, reason), parity explanation. The kind line («Вид») is shown for a lecture, practice, lab
  or seminar only; `MIXED` (unknown or combined, e.g. load derived from the timetable) hides it.
  Its teacher, room and group values link to their schedules in the same tab, except on a working screen that
  must not be lost: on admin «Заміни» (`LessonDetails newTab`) they open a new tab (`rel="noopener"`, «(нова
  вкладка)» in the accessible name).
- Teacher names, one formatter (`web/src/lib/teacher-name.ts`): grid cells, change lists and chips write
  «Прізвище І. Б.» (initials from the college short form, completed by id from the name directory — public
  teachers with `showTeacherFullNames`, the admin catalog on the board — when the short form has fewer; two-letter
  initials of namesakes stay); the hover card,
  lists and the teacher page title write «Прізвище Імʼя По батькові» when the name is known and, on public pages,
  `showTeacherFullNames` is on, otherwise «Прізвище І. Б.». Orders and print keep the college short form.
- Dated audit lines: an event of another day shows the date, «відмовився 14.11 о 01:15»; today only the time.
- Loading = skeletons shaped like the content; errors = inline with retry; empty states = explain + next action.
- Forms: react-hook-form + zod, inline Ukrainian messages, keep input on server errors, disable submit while pending.
- Optimistic updates for small edits with undo toast; destructive actions confirm with the object name.
- Keyboard: full keyboard nav, visible focus, `Ctrl/Cmd+K` command palette, `?` shortcut sheet,
  `←/→` previous/next day, `T` today, `/` search.
- URLs are shareable (selected date/view in query params). Responsive 360–1920 px.
- Accessibility: WCAG 2.2 AA contrast, semantic landmarks, labels, `aria-live` for realtime changes.
- Performance: route-level code splitting, Lighthouse mobile ≥ 85 Performance/Accessibility, ≥ 90 Best Practices
  on public pages; virtualise big grids.

## 4. «Wow» micro-features (pick and polish, don't overdo)

1. **Live "now"**: current pair highlighted with a thin progress bar and «до кінця пари 23 хв» / «перерва до 11:00».
2. **Parity** in the working-date switcher and on schedule pages («Зараз ЧИСЕЛЬНИК · 8 тиждень»).
3. **Instant fuzzy search** tolerant to Latin/Cyrillic and typos: `4ki1` → 4КІ1, `кренц` → Кренцін, `6` → ауд. 6.
4. **Diff-style changes**: original struck through, replacement highlighted, reason chip; filter «лише мої зміни».
5. **Ranked candidates in bands** (Найкращий / Теж підходить / З нюансами / Крайній випадок) with the backend's reason
   sentence; keyboard 1–9 to pick.
6. **Realtime** (SSE): a teacher confirms in the cabinet (or in Telegram, with the bot) → the admin card flips to
   «Підтверджено» with a pulse + toast.
7. **Generator live chart** of score while solving + «Було / Стало» metrics (вікна 42 → 7, рвані дні 15 → 0).
8. **Timetable editor**: drag & drop with green/red drop targets (conflict preview), `Ctrl+Z`, version diff.
9. **Order preview** pixel-close to the college Word layout; download DOCX/PDF/PNG; «Копіювати PNG» for Instagram.
10. **QR codes**: group schedule QR to print on the classroom door; Telegram deep link QR for binding *(bot)*.
11. **Calendar subscription** (ICS) for a group/teacher — «Додати в Google Календар».
12. **Share** today's schedule (Web Share API) and print-friendly A4 week view.
13. **PWA** for public pages (installable, last viewed group cached offline; only token-less answers are cached).
14. **View Transitions** for theme switch and page changes where supported.

## 5. Telegram bot (@scheduler_vtfk_bot) flows *(bot: diploma branch, off in the coursework)*

Language Ukrainian, concise, buttons first, commands as shortcuts. Never show teachers' phones/emails.
- `/start` (private): greeting + main keyboard: «📅 Сьогодні», «Завтра», «Моя група», «Знайти», «Дзвінки»,
  «Чисельник?». (Emoji are acceptable inside Telegram messages/buttons — this is the platform convention.)
- `/start <code>` deep link: binds a teacher (private) or confirms subscription; reply with who was bound.
- Group chat: `/bind <code>` from the web panel binds the chat to a group; after each published order the
  chat receives only its rows (compact text) + PNG of the order (always, no switch); `/today`, `/tomorrow` in the chat
  answer for that group; `/status` says what the chat receives. The morning schedule at 07:30 is opt-in for group
  chats: `/rozklad_on` / `/rozklad_off`, only chat administrators («Змінити це може лише адміністратор чату.»);
  the admin's Telegram page has the same switch «Ранковий розклад о 7:30».
- Public private-chat flow: «Моя група» → choose course (inline 1–4) → choose group → saved subscription;
  then «Сьогодні»/«Завтра» answer immediately; optional morning digest at 07:30 on study days.
- Teacher private flow: «Мої пари завтра», «Повідомити про відсутність» → dates (today/tomorrow/calendar
  inline) → pairs (all / pick) → reason (buttons) → confirm. Free text («4.11 не буду, лікарняний»)
  is parsed by AI and echoed back for confirmation with buttons [Так] [Змінити].
- Substitution to a teacher (default NOTIFY, DOMAIN §7): «Вам поставили заміну» with date, pair+time, group,
  discipline, room, original teacher (for another discipline: «🔁 Замість «…» (…)»), buttons [👍 Добре] [❌ Не можу];
  no deadline. In mode CONFIRM a request with a deadline and [✅ Підтверджую] [❌ Не можу], reminders on timeout.
  After a reply the message is edited to the final state.
- Admin chat: new absences, declined/expired confirmations, import failures, order published summary.
- Inline mode: `@scheduler_vtfk_bot 4КІ1` returns today's schedule card.
- Rate limits respected (queue); long replies split; HTML parse mode with escaping.

## 6. Diploma web conventions (ROADMAP §4.1, §4.4)

### 6.1 Route registry

- Routes live in `web/src/app/routes/<area>.routes.ts`. Each file exports `rank` (file order in the registry,
  lower first) and `routes: readonly AppRoute[]`. `routes/index.ts` collects every `./*.routes.ts` with
  `import.meta.glob` (eager), sorts by `rank` and then file name, and fails on a duplicate `id`, a duplicate `path`
  or an unknown `parent`. Callers keep importing `ROUTES`, `ACTIVE_ROUTES`, `navFor`, `routesFor`, `routeById`,
  `paths` from `@/app/routes`.
- Current files: `public.routes.ts` (rank 10, incl. `bare` sign-in pages and the dev-only kitchen sink),
  `teacher.routes.ts` (20), `journal.routes.ts` (30), `admin.routes.ts` (40). A new area = a new file
  (`student.routes.ts`, `curator.routes.ts`); a new page of an existing area that another lane owns gets its own file
  (`claims.routes.ts`, `timesheet.routes.ts`). Never edit another area's file; `routes/index.ts` belongs to
  Integration.
- Types and role constants live in `routes/model.ts` so route files never import `index.ts` (no import cycle).
- `LayoutKind`: `public`, `teacher`, `student`, `admin`, `bare`. The router mounts `student` under `/s/*` behind
  `RoleGate roles={STUDENT_ROLES}` with `StudentLayout`; unknown `/s/*` addresses show «Такої сторінки немає»
  inside the cabinet.
- Nav meta (`AppRoute.nav`): `tab: 'primary' | 'more'` (bottom tab or the «Ще» menu; unset = not in the bottom
  bar), `header` (desktop header link), `roles` (who sees the item; the page itself is still guarded by
  `AppRoute.roles` and the server), `when(me: MeProfile)` (a derived role such as the curator via
  `extensions.curatedGroups`, DEC-05; hidden until the profile is loaded).
- `navFor(layout, ctx?)`: with a `NavContext` (`{ roles, me? }`) it returns only the items the person may see
  (`isNavVisible`); without a context it returns all items (registry checks, tests). Shell components (header,
  bottom tabs, admin sidebar, command palette) always pass `useNavContext()`.
- Every non-top-level page has `parent` (the «‹ Назад» target); top-level pages of a layout (`/`, `/me`, `/s`) match
  their nav item exactly, so «Сьогодні» is not highlighted on `/s/grades`.

### 6.2 API areas and live events

- A new area co-locates its DTO types and query keys in `web/src/api/<area>.ts` (`export const <area>Keys`).
  `api/types.ts` and `api/queryKeys.ts` change only by the wave's grid owner or Integration.
- SSE events are declared once in `ServerEventMap` (`api/types.ts`); `useEventStream` refuses to compile without
  a matching entry, so a declared event always reaches `useServerEvent`. Pre-declared for the diploma:
  `journal.changed {gradebookId, revision}`, `inbox.changed {unread}`, `documents.ready {jobId}`.

### 6.3 Design quality for every UI lane

- Before UI code read this file and `web/DESIGN.md` and load the `frontend-design` and `better-interface` skills.
  Decisions come from this product and its people (teachers between pairs, students on phones), not a house style.
- Name one «wow moment» in the handoff and make it work at 360 px.
- Before the handoff: Playwright screenshots on Vite + MSW at 360 and 1440 (light; dark too for new pages) of every
  new or changed page and opened sheet, reviewed for spacing, type scale, tap targets ≥ 44 px, no horizontal
  overflow, empty/loading/error states and `prefers-reduced-motion`. Screenshots stay in the OS temp directory.
- Every new page gets rows in `web/e2e/responsive/<area>.pages.ts` (from lane 0b-6b) incl. dark mode, and phone
  landscape (915×412) for grid pages; print pages are checked at 360.
- Sheets habits: `docs/diploma/SHEETS-PARITY.md` lists them; the delivering lane adds `web/e2e/parity/<spec>`.
