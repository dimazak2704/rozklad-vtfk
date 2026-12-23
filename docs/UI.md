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
/login                    → sign-in service /auth/login (code + PKCE). After login: ADMIN → /admin, TEACHER → /me
/login/callback           OIDC callback (the code is exchanged here, then the role decides where to go)

/me                       Teacher cabinet: my day/week, my substitutions (confirm/decline), report absence,
/me/absences              preferences (unwanted slots grid), connect Telegram (deep link + QR) *(bot)*.
/me/preferences           /me?change={id} (link in e-mails) scrolls to that request and highlights it
/me/notifications         «Сповіщення»: which e-mails about my substitutions reach the corporate mailbox
                          (one switch per kind + a master switch, applied at once), the address read-only with
                          what to do when it is missing or unverified, a test letter; beside it (right column on
                          desktop, first on a phone) my Telegram *(bot)*: which account is linked, «Відвʼязати» with
                          a confirmation, then the usual link to bind again. Without the bot the page is e-mail only

/admin                    Dispatcher dashboard for today/tomorrow
/admin/changes            Absences → affected lessons → ranked options → confirmations (main daily screen)
/admin/orders             Order drafts by date, preview in college layout, publish, amend, archive + search
/admin/timetable          Base timetable editor (grid, drag & drop, conflicts, versions, diff, publish)
/admin/generation         Generator: params, live progress, before/after metrics, apply as draft
/admin/load               Load (навантаження) per group/semester with weekly pattern visualisation
/admin/accounting         Plan/fact/forecast, «вичитано» alerts with one-click actions, teacher stats
/admin/import             Upload Excel/DOCX/PDF/photos, review drafts, resolve mappings, apply. What blocks a file is
                          named where it is fixed; unsaved edits survive the tabs and block «Застосувати».
                          The tab is chosen once, when the file is parsed; saving does not switch it. An unknown
                          group of the academic calendar is matched or skipped on «Рішення»; if the catalog did not
                          answer during parsing, «Рішення» offers «Перевірити знову»
/admin/catalog/*          Groups, teachers, rooms, disciplines (+aliases): list with search/filter/sort, forms
/admin/calendar           Semesters, parity overrides, bell profiles, periods (holidays, practice, study modes)
/admin/period-kinds       Period kinds (code, colour, effect, note template)
/admin/telegram           Bot status, chat bindings, binding codes/deep links, delivery log *(bot; route `feature`)*
/admin/notifications      «Сповіщення»: mail server status line (SMTP / Mailpit / off), my dispatcher e-mails
                          (+ substitution e-mails if the account has a teacher), «Журнал листів» (masked addresses,
                          filters by status and kind)
/admin/settings           Approval mode, signatory, numbering, AI model/budget, public visibility, hours per pair
/admin/access             «Доступи»: who can sign in; the account editor also sets the e-mail letters go to (an
                          address Google confirmed is read-only there: unlink Google first)
```

Public header: mark + «Розклад ВТФК», links Розклад · Заміни · Дзвінки, search (`Ctrl K`), «Увійти» or the avatar.
Admin layout: compact left sidebar (icons + labels, collapsible), top bar with date switcher
(«Сьогодні / Завтра / дата»), command palette, user menu. Mobile: public bottom tab bar
(Розклад · Заміни · Дзвінки; search is an icon in the header); admin works on tablet+, phone gets read-only friendly views.
Cabinet sections (Мій розклад · Відсутності · Побажання · Сповіщення) are shown only to an account linked to a teacher
(`useTeacherLinked`): without one `/me` explains whom to ask, the menu keeps the site's sections and the palette offers
no cabinet pages (a TEACHER still finds «Мій розклад» with that explanation).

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
- A full error screen only when there is nothing to show. After a failed background refresh the data stay and one quiet
  line (`StaleNote`) says «Не вдалося оновити …, показано попередні дані» with «Оновити»; «Оновлюється наживо» is not
  shown then. «Нічого не знайшли» is said only when the search really answered.
- Forms: react-hook-form + zod, inline Ukrainian messages, keep input on server errors, disable submit while pending.
  After a version conflict (409) what the person typed stays; the other fields and the version come from the server.
- Optimistic updates for small edits with undo toast; destructive actions confirm with the object name.
- A toast never covers the buttons of an open dialog, confirmation or bottom drawer: it stands above the button row, and
  above the whole sheet when the sheet is low (`toastModalRef` in `components/ui/toastClearance.ts`, set on the shared
  footers). A dialog that the toast does not reach leaves the toast where it was.
- The end of a generation is announced on every page of the admin panel, once, to dispatchers and administrators; away
  from the generator the toast has «Відкрити», which opens that result.
- An action with «Скасувати» that waits its 8 seconds (a teacher's answer to a substitution, removing an absence) is
  sent at once, with `keepalive`, when the page is left, hidden, reloaded or closed
  (`components/teacher/flushOnLeave.ts`). Writes to `/api` bypass the service worker (`api/sw-routes.ts`): Chromium
  loses such a request when the worker has to pass it on. When the server refuses, the row comes back
  with an explanation. Its queue is registered in `auth/pendingActions.ts`: signing out sends it first and waits at
  most 5 seconds; when it was not saved, the person stays signed in and is told which action it was.
- Without a network an action fails at once with a message (`networkMode: 'always'` for mutations): it neither spins
  silently nor fires on its own when the connection returns. Data that is not loaded yet shows `OfflineState` from
  `components/ui` (`waitsForNetwork`; `DataTable` does it by itself) with an explanation instead of endless skeletons
  and loads by itself later. After the first visit the public schedule opens without a network too
  (`keepFirstVisit` in `app/service-worker.ts`). A section whose
  code is not on the device keeps the header and menu, says «Немає інтернету» and opens when the network returns
  (`RouteErrorPage`, `app/stale-chunk.ts`).
- The section menu, the command search, the action journal and the account menu close when the address changes
  (`useCloseOnNavigation`), so «Назад» never leaves them over another page. They add no history entries; dialogs with
  unsaved input ask, as before.
- Live updates: the top bar also tells about a stream that never opened (after three failed attempts); the answer 429
  reads «Забагато вкладок — закрийте зайві», and the next attempt waits for `Retry-After`.
- Keyboard: full keyboard nav, visible focus, `Ctrl/Cmd+K` command palette, `?` shortcut sheet,
  `←/→` previous/next day, `T` today, `/` search.
- URLs are shareable (selected date/view in query params). Responsive 360–1920 px. The copied or shared link of a
  schedule opens the day and view on screen (written only when they are not the default) and never names the subgroup;
  the QR code and the printed address stay permanent.
- «До цього тижня» is visible at every width, in the teacher cabinet too (phones: the same row, `PhoneWeekBar`); after
  the jump the focus stands on the timetable. «This» and «next» week always follow the calendar: after the last bell on
  Friday and at weekends the page already opens the next week, so the link reads «До тижня 23–27 листопада» and the
  number of changes says «на тижні» (`isThisWeek`, `homeWeekLabel`). The sticky header of the week grid has an offset only from 1024 px.
- Calendar in a popover: seven equal columns across its full width; on touch a day and the arrows are 44 px, on a 320 px
  screen a day is a seventh of the window (about 41 px). The sizes live in `components/ui/day-picker-touch.ts`.
- Ordinals («2-га пара», «14-й тиждень») use a non-breaking hyphen (`lib/ordinal.ts`); text that is copied or read by a
  screen reader gets an ordinary one (`plainHyphens`).
- Lists: the caption under a table comes from `rangeLabel` («1–20 з 51 запису», one page — «Усього: 7»), a filtered
  toolbar says «Знайдено: 1 група».
- «Сьогодні» and «Заміни»: a corrected order has its own event in «Останні дії» and the time of the correction in the
  order line. The absence form counts only lessons that take place and have no decision yet, and asks «Закрити без
  збереження?» when something was changed. A pair already given back by an additional one is not offered again. Outside
  the semester «Заміни» and «Розпорядження» say so and lead to the nearest study day (`OutsideSemester`).
- «Сьогодні» says nothing calm («замін не потрібно») and shows no resolved count while the absences or the pairs of any
  absent teacher are not loaded. An unpublished order is recognised by `confirmed > 0`, not by `orderDraft` (the server
  creates the draft when «Розпорядження» of that date is opened).
- The publish dialog belongs to one draft (id and date): when somebody else publishes or changes that draft, it closes
  with a notice and never opens by itself over another document.
- Accessibility: WCAG 2.2 AA contrast, semantic landmarks, labels, `aria-live` for realtime changes.
- Performance: route-level code splitting, Lighthouse mobile ≥ 85 Performance/Accessibility, ≥ 90 Best Practices
  on public pages; virtualise big grids.

## 4. «Wow» micro-features (pick and polish, don't overdo)

1. **Live "now"**: current pair highlighted with a thin progress bar and «до кінця пари 23 хв» / «перерва до 11:00».
2. **Parity** on schedule pages («Чисельник», with an explanation of how the weeks alternate); the week number is added
   where staff work with dates (the working-date switcher, «Мій розклад») and on «Про сайт».
3. **Instant fuzzy search** tolerant to Latin/Cyrillic and typos: `4ki1` → 4КІ1, `кренц` → Кренцін, `6` → ауд. 6.
4. **Diff-style changes**: original struck through, replacement highlighted, reason chip; filter «лише мої зміни».
   Only a lesson that will not take place is struck through. A `FINISHED` row reads as «Пари не буде» without a new
   lesson and as «Заміна» with one, always with its reason («Вичитано» stays the state word of the lesson card and the
   grid cell); a block of an order reads «Блок пар: …», several pairs «2–3 пари». A substitution a correction took away
   shows its state first and the former details below, under «До виправлення було так:».
5. **Ranked candidates in bands** (Найкращий / Теж підходить / З нюансами / Крайній випадок) with the backend's reason
   sentence; keyboard 1–9 to pick.
6. **Realtime** (SSE): a teacher confirms in the cabinet (or in Telegram, with the bot) → the admin card flips to
   «Підтверджено» with a pulse + toast.
7. **Generator live chart** of score while solving + «Було / Стало» metrics (вікна 42 → 7, рвані дні 15 → 0).
8. **Timetable editor**: drag & drop with green/red drop targets (conflict preview), `Ctrl+Z`, version diff. The preview card stands
   under the target cell (above it near the bottom of the window), clear of the dragged lesson; after a keyboard move the
   focus stays on the lesson. A version says when it acts («почне діяти з …», «діє до …»), and a draft can be deleted.
   A target that already holds a lesson shows its state by the border and a light tint, so the lesson stays readable.
   A window, a broken day or an overloaded day names its owner (`conflict.owner`), and «Показати в сітці» opens the
   owner's view and focuses the slot. A room cell with more groups than fit side by side shows chips with the full group
   code and the week mark only. Switching Групи / Викладачі / Аудиторії clears the text search and keeps other filters.
9. **Order preview** pixel-close to the college Word layout; download DOCX/PDF/PNG; «Копіювати PNG» for Instagram.
10. **QR codes**: group schedule QR to print on the classroom door; Telegram deep link QR for binding *(bot)*.
11. **Calendar subscription** (ICS) for a group/teacher — «Додати в Google Календар».
12. **Share** today's schedule (Web Share API) and print-friendly A4 week view. The printed week names a day whose bell
    time differs under the main time («Пт 14:50–15:50»). Other public pages print their content only, in the light
    theme: no header, tabs, footer, filters or menus.
13. **PWA** for public pages (installable, last viewed group cached offline; only token-less answers are cached).
14. **View Transitions** for theme switch and page changes where supported.

## 5. Telegram bot (@scheduler_vtfk_bot) flows *(bot: diploma branch, off in the coursework)*

Language Ukrainian, concise, buttons first, commands as shortcuts. Never show teachers' phones/emails.
- `/start` (private): greeting + main keyboard: «📅 Сьогодні», «Завтра», «Моя група», «Знайти», «Дзвінки»,
  «Чисельник?». (Emoji are acceptable inside Telegram messages/buttons — this is the platform convention.)
- `/start <code>` deep link: binds a teacher (private) or confirms subscription; reply with who was bound. A code works
  once; opened again in the chat it has bound, it says that nothing more is needed instead of «код недійсний».
- Group chat: `/bind <code>` from the web panel binds the chat to a group; after each published order the
  chat receives only its rows (compact text) + PNG of the order (always, no switch); `/today`, `/tomorrow` in the chat
  answer for that group; `/status` says what the chat receives. The morning schedule at 07:30 is opt-in for group
  chats: `/rozklad_on` / `/rozklad_off`, only chat administrators («Змінити це може лише адміністратор чату.»);
  the admin's Telegram page has the same switch «Ранковий розклад о 7:30».
- Public private-chat flow: «Моя група» → choose course (inline 1–4) → choose group → saved subscription;
  then «Сьогодні»/«Завтра» answer immediately; optional morning digest at 07:30 on study days.
- Search: «Знайти» asks for the text, `/find Кренцін` and `/search 4КІ1` answer at once. A full group code opens the
  group without a choice; a list that is not complete says so («перші 8»). Under a found group «⭐ Зробити моєю групою»,
  which disappears once the group is yours.
- Teacher private flow: «Мої пари завтра» (with the substitutions already agreed but not published yet, marked so),
  «Повідомити про відсутність» → dates (today/tomorrow/calendar
  inline) → pairs (all / pick) → reason (buttons) → confirm. Free text («4.11 не буду, лікарняний»)
  is parsed by AI and echoed back for confirmation with buttons [Так] [Змінити].
- Substitution to a teacher (default NOTIFY, DOMAIN §7): «Вам поставили заміну» with date, pair+time, group,
  discipline, room, original teacher (for another discipline: «🔁 Замість «…» (…)»), buttons [👍 Добре] [❌ Не можу];
  no deadline. In mode CONFIRM a request with a deadline and [✅ Підтверджую] [❌ Не можу], reminders on timeout.
  After a reply the message is edited to the final state. An agreed substitution that is cancelled or given to someone
  else comes as a message of its own: Telegram does not notify about an edited one. A button of an old message explains
  what became of the substitution (already answered, cancelled, published, over).
- Admin chat: new absences, declined/expired confirmations, import failures, order published summary.
- Inline mode: `@scheduler_vtfk_bot 4КІ1` returns today's schedule card.
- Rate limits respected (queue); long replies split; HTML parse mode with escaping.
