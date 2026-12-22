# notification — Telegram bot, e-mail, delivery and order documents

Service `services/notification` (port 8084, package `ua.vtc.rozklad.notification`). It owns the
Telegram bot @scheduler_vtfk_bot, chat bindings, the outbound message queue with rate limits, the e-mail channel
(§4a) and the order documents (DOCX → PDF → PNG). It never writes core data: answers and absences go to core's
internal REST, schedules are read from core's public REST.

**Coursework: e-mail only.** The bot is switched off by default: `app.telegram.enabled` (env `TELEGRAM_ENABLED`,
default `false`); `TelegramProperties.enabled()` is that flag **and** a token, and the flag without a token stops the
service at startup, so core's `features.telegram` (the same variable) never shows a bot that is not there. The bot
is part of the diploma branch, where `TELEGRAM_ENABLED=true` brings everything below back unchanged. With it off:
- no polling, no webhook; `TelegramBotRunner` returns before registering the owner chat;
- `Outbox.enqueue` writes nothing, so chats left bound in the database get no rows (nothing waits QUEUED);
  `OrderDistribution` stores the order and writes the teachers' letters only;
- `SubstitutionRequests` writes only the letter and never marks a request «without Telegram»; instead
  `SubstitutionJobs.reportTeachersUnreachableByMail` warns the dispatchers about a teacher whom no letter reaches
  (`TEACHER_NO_EMAIL`, §4a);
- `POST /bindings/codes` and `PATCH /bindings/{id}` answer 409 `TELEGRAM_DISABLED`; reads and unlinks still work;
  `GET /bot` says `enabled: false`;
- e-mail defaults change (`EmailKinds`): `ORDER_TEACHER`, `ABSENCE_REPORTED` and `ABSENCE_CANCELLED` are on, the Telegram kinds are not
  listed, and the letters' hints name only the cabinet;
- the morning digest does not run: teachers see «Мої пари» in the cabinet, students the public site.
core reads the same variable as `app.features.telegram` and shows it in `GET /api/public/meta` (`features.telegram`),
which the web app uses to hide the Telegram page, chat binding and bot links.

## 1. Packages

| Package | What is there |
|---|---|
| `telegram` | `TelegramApi` port (the only Bot API surface the code uses), `OkHttpTelegramApi` adapter over telegrambots-client (Jackson 2 lives only here), `UpdateMapper` (library `Update` → `BotUpdate`), `TelegramBotRunner` (start/stop, long polling or webhook, command menus), `PerChatExecutor`, `TelegramWebhookController`, `BotStatus`, `web/BotController` |
| `bot` | conversation: `UpdateDispatcher` → `PrivateChats` / `GroupChats` / `CallbackRouter` / `InlineQueries`; flows `ScheduleViews`, `MyGroupFlow`, `SearchFlow`, `AbsenceFlow`, `SubstitutionReplyFlow`, `BindingFlow`; `TeacherMenu` (the teacher's buttons and commands: shown to a linked chat, taken away with the link) and `BotCommands` (the command menus), `BotReplies` (immediate answers), `DialogStore` (Redis), `ScheduleCards` (day card HTML), `ChatAccess` (who the bot talks to), `ChatAdmins` (is the author a chat admin, `getChatMember` cached 1 min in Redis), `GroupCodes` (the current code of a renamed group) |
| `binding` | `ChatBinding`, `BindingCode` (one-time codes, SHA-256 only), `ChatBindings`, `BindingCodes`, `BindingAttempts` (limit on wrong codes, Redis), `BindingCodeRequests`, `CodeCreators` (does the account behind a code still have access), `InactiveTeacherChats` (offboarding, every morning), `TeacherChatUnlinked` (event: this chat is not a teacher's any more), `web/BindingController` |
| `delivery` | persistent queue `OutboundMessage` (= delivery log), `Outbox` (enqueue, idempotent), `DeliveryWorker` (claim → limit → send → record), `RetryPolicy`, `ChatUpgrades` (group → supergroup), `RedisRateLimiter` (Lua token buckets), `MessageSender`, `TestMessages`, `web/DeliveryController` |
| `events` | `EventsListener` (`notification.q.events`), `EventHandlers` (exactly-once via `processed_event`), `AdminNotices` |
| `orders` | `OrderDistribution` (order.published), `OrderRows` (rows per group/teacher), `OrderTexts` (compact HTML) |
| `substitution` | `SubstitutionRequests` (core's events: request, notice, edits, admin notices), `SubstitutionReplies` (the teacher's button), `SubstitutionJobs` (deadline reminders, teachers without Telegram, purge), `SubstitutionDeliveries` (last check before sending, `onSent`), `SubstitutionChats` (the messages to edit or retire), `SubstitutionTexts` |
| `documents` | `OrderDocxRenderer` (POI, college layout), `LibreOfficeConverter`, `PdfPngRenderer` (PDFBox), `OrderDocuments` (cache, media for photos), `PublishedOrders`, `DocumentPrerenderer`, `web/DocumentsController` |
| `core` | `CoreClient`/`RestCoreClient`, `ImporterClient`/`RestImporterClient`, `CoreQueries` (Redis read-through cache: meta 30 s, groups/teachers 1 h — an id missing from the cached list reloads it (at most once a minute per catalog, marker `<catalog>:reload`), so a teacher or group created a minute ago gets a binding code; the cached list is replaced only after a successful load, so core being down never empties it; schedules 10 min under a generation counter), error mapping |
| `digest`, `maintenance` | `MorningDigest` (07:30 Mon–Fri, repeated until 08:15 when core was down), `DigestRelevance`, `ScheduledJobs` (one every-minute method: deadlines, then teachers without Telegram; nightly cleanup) |
| `text` | `Html` (escape/split/`toPlain`), `UaDates`, `Plurals`, `WebLinks` |
| `email` | the e-mail channel (§4a): `EmailKind` (kinds and defaults), `EmailNotices` (the only API other packages call: writes an intent), `EmailExpander` (intent → letters: recipients from core, settings, verified address, render, settle), `EmailWorker` (expand, then send: stale/obsolete, rate guard, transport, retry), `EmailRetryPolicy`, `EmailRateGuard` (Redis buckets + daily cap), `EmailRelevance`, `EmailUndelivered`, `SubstitutionComparison` (ports; `substitution.SubstitutionMailRelevance`, `SubstitutionMailUndelivered`, `SubstitutionMailComparison`), `MailTransport` → `SmtpMailTransport` / `DisabledMailTransport`, `MailTexts` + `MailTemplates` (`resources/mail/letter.html`, `letter.txt`), `MailLinks`, `MailHeaders`, `MailAddresses` (mask, parse, verification policy), `EmailRecipients` (core + Redis cache), `EmailPreferences`, `EmailSettings`, `EmailHousekeeping`, `MailChannel`; `web/EmailPreferencesController`, `web/EmailAdminController`; config `MailChannelProperties`, `MailConfig`, `MailSafetyGuard` |
| `shared` | `ChatIds`, `Ids`, `PageResponse`, `TokenBuckets` (the Lua token-bucket script of Telegram and e-mail) |

Tables (Flyway `V1`–`V13`): `chat_binding` (`V8`: `telegram_account`), `binding_code`, `outbound_message`, `published_order`,
`substitution_request` (`V6`: `no_telegram_at`, `admin_warned_at`; `V7`: `mode`, `teacher_answer`, `change_kind`,
`original_discipline_name`, `reason_code`, purpose `SUBSTITUTION_NOTICE`), `substitution_message` (+ `processed_event`
from `V1`). `V9`: `email_notice` (intents), `email_message` (letters = the letter log), `email_preference`. `V11`:
`substitution_request.pair_to` (the last pair of a change over several pairs, NULL = one pair) and
`email_message.undelivered`. `V12`: `outbound_message.unanswered_attempts`. `V13`: purpose `SUBSTITUTION_WITHDRAWN`.

## 2. REST (CONTRACTS §6)

Roles: the Telegram and e-mail admin (`/api/notify/**` except the caller's own `bindings/codes`, `bindings/me` and
`email/me`) is the **system area**: ADMIN and DISPATCHER read it (`GET`), every change (`DELETE`, `PATCH`, `POST`)
is ADMIN's and answers 403 to a DISPATCHER (`SecurityConfig.SYSTEM_PATHS`). The order draft preview and the
caller's own endpoints are open to DISPATCHER like to ADMIN. The actuator stays ADMIN's.

| Method & path | Access | Notes |
|---|---|---|
| `GET /api/notify/bot` | ADMIN, DISPATCHER (read) | `{username, link, mode, connected}` **+ `problem`** (Ukrainian reason when not connected) **+ `enabled`** (false while the bot is switched off: `TELEGRAM_ENABLED` or no token; then `connected` is false and `problem` says so). `getMe` is cached for 1 min. |
| `GET /api/notify/bindings` | ADMIN, DISPATCHER (read) | `[{id, type, chatId (masked «-•••7890»), title, groupId, teacherId, createdAt}]` **+ `groupCode`, `digestEnabled`, `telegramAccount`** (TEACHER: «Ім’я (@nick)» of the account that redeemed the code; `null` for other types and for chats linked before 14.11.2026) |
| `DELETE /api/notify/bindings/{id}` | ADMIN | 204 / 404 |
| `PATCH /api/notify/bindings/{id}` `{digestEnabled}` | ADMIN | **round 7.** 200 `BindingDto`; morning schedule of a GROUP_CHAT or SUBSCRIBER; 422 `digest-not-supported` (TEACHER, ADMIN_CHAT), 404, 400 `errors[digestEnabled]`, 409 `TELEGRAM_DISABLED` (bot off). The web Telegram page shows it as the switch «Ранковий розклад о 7:30». |
| `POST /api/notify/bindings/codes` `{type, groupId?, teacherId?}` | ADMIN; TEACHER and DISPATCHER only `TEACHER` for himself | 200 `{code, deepLink, expiresAt}` **+ `type`, `label`, `groupLink`, `command`**. Code `K7QX-M2PA` (8 chars, no 0/O/1/I), deep link `https://t.me/scheduler_vtfk_bot?start=K7QXM2PA`; for GROUP_CHAT/ADMIN_CHAT also `?startgroup=` and `/bind K7QX-M2PA`. Errors: 400 `errors[groupId\|teacherId\|type]`, 404 unknown group/teacher, 403 teacher for someone else, 403 «Ваш доступ змінено, увійдіть ще раз.» when the account of the token's `sub` is disabled, revoked, unknown or (an ADMIN token) no longer ADMIN (read from `auth` through core, no cache; a demo account passes), 422 `teacher-not-linked`, 503 core or `auth` down (no code is issued), 409 `TELEGRAM_DISABLED` while the bot is off (checked first). A teacher is resolved from his own token (`GET /api/me` on core), never from the body. |
| `GET /api/notify/bindings/me` | TEACHER, ADMIN or DISPATCHER with a linked teacher | `{teacherId, teacherName, bound, binding?, botUsername, botLink}`: the caller's own TEACHER binding (with `telegramAccount`); teacher from `GET /api/me` on core; 422 `teacher-not-linked` |
| `DELETE /api/notify/bindings/me` | TEACHER, ADMIN or DISPATCHER with a linked teacher | 204 (also when nothing is bound): the caller unlinks his own TEACHER chat, for example an account he does not recognise; 422 `teacher-not-linked` |
| `GET /api/notify/deliveries?orderId&status&page&size` | ADMIN, DISPATCHER (read) | page `{items,page,size,total}` of `{id, orderId, chatId (masked), chatTitle, bindingType, purpose, kind, status QUEUED/RETRYING/SENT/FAILED, attempts, error, createdAt, sentAt, nextAttemptAt, lesson?}`; `lesson` `{date, pair, pairTo?, groupCode}` of a message about a substitution (`DeliveryLessons`, one query per page); newest first; size ≤ 200 |
| `POST /api/notify/test` | ADMIN | sends «Тест: бот Розклад ВТФК підключено ✅» to `TELEGRAM_OWNER_CHAT_ID` right away and returns the delivery (200); 503 `TELEGRAM_DISABLED` bot switched off or no token, 422 no owner chat, 502 Telegram refused |
| `GET /api/documents/orders/{orderId}.{docx\|pdf\|png}` | public | only orders received in `order.published` (PUBLISHED); 404 otherwise; a visitor's order dated before core's `publicHistoryFrom` → 404 `history-not-public` (`PublicHistoryGate`: meta cached 30 s, orders of today and later need none, core unreachable → 503), an ADMIN, DISPATCHER or TEACHER token opens any (service tokens are visitors here; an invalid or expired token → 401); optional `revision=N`: the caller knows of revision N, and while only an older one is stored here (the event is still on its way) the answer is the same 404 `not-found` as for an order not received yet, never the old file; a newer stored revision is served; without the parameter whatever is stored; `ETag`, `Vary: Authorization`, `Cache-Control: no-cache, public` (staff: `private`), so a browser asks every time (304 while nothing changed) and never shows the file from before a correction; DOCX as attachment, PDF/PNG inline; ASCII file names `rozporiadzhennia-35-2026-10-19.pdf`, `dopovnennia-36-…` |
| `POST /api/documents/orders/render?format=docx\|pdf\|png` body `OrderPayload` | ADMIN, DISPATCHER | draft preview, `no-store`; 400 `errors[format]` |
| `GET /api/notify/events/dead-letters` | ADMIN, DISPATCHER (read) | `{queue, count}`: events in `notification.q.events.dlq`; 503 RabbitMQ unreachable (§5) |
| `POST /api/notify/events/dead-letters/replay` | ADMIN | `{replayed}`: moves the messages now in the DLQ back to the consumer, each once (§5) |
| `GET /api/notify/email/me` | TEACHER, ADMIN, DISPATCHER | the caller's own e-mail settings (§4a): `{channel:{enabled, reason?}, address?, addressStatus: VERIFIED\|UNVERIFIED\|MISSING, verifiedBy?: GOOGLE\|TRUSTED_DOMAIN, enabled, version?, kinds:[{kind, audience, label, description, enabled, defaultEnabled, switchable}]}`; the account is the token's `sub`, teacher kinds for an account linked to a teacher, dispatcher kinds for ADMIN or DISPATCHER; a kind's `enabled` is the person's choice and stays as it is while the master `enabled` is off (the page shows it greyed out); 503 core down |
| `PUT /api/notify/email/me` `{enabled, kinds?: {KIND: bool}, version?}` | TEACHER, ADMIN, DISPATCHER | 200 the same DTO; 400 `errors[enabled]`, `errors[kinds.X]` (unknown kind); 422 `email-kind-not-allowed` (another audience's kind, or one that cannot be switched); 409 outdated `version` |
| `POST /api/notify/email/me/test` | TEACHER, ADMIN, DISPATCHER | 202 `{status: QUEUED}`: a test letter to the caller's own verified address (a dispatcher's links back to `/admin/notifications`); 422 `email-account-inactive` (disabled, revoked or demo account: the worker would drop it) / `email-missing` / `email-not-verified`; 503 `email-disabled`; 429 `email-test-limit` (3 per hour; Redis down → no limit, logged) |
| `GET /api/notify/email/status` | ADMIN, DISPATCHER (read) | `{enabled, mode: OFF\|DEV_CATCHER\|SMTP, host, port, from, replyTo, tls: STARTTLS\|SSL\|NONE, problem?}` — never the username or password; `problem`: why the channel is off; a refused login or sender (a configuration problem) until the next letter goes out; otherwise the last SMTP failure of the past 15 minutes |
| `GET /api/notify/email/reach?teacherId=…&teacherId=…&mode` | ADMIN, DISPATCHER (read) | `[{teacherId, reached, obstacle}]` for 1–20 teachers: whether a letter about a change reaches the teacher (`MailReach`, the rules of the worker). `mode=NOTIFY` (default) asks about `SUBSTITUTION_NOTICE`, `CONFIRM` about `SUBSTITUTION_REQUEST`. `obstacle`: `NO_ACCOUNT` (the change is not in the cabinet either) \| `NO_ADDRESS` \| `UNVERIFIED` \| `OPTED_OUT` \| `MAIL_OFF` (the channel is off), null when the letter does reach; 503 when the accounts cannot be read. Without the bot the decision card of «Заміни» asks it to tell the dispatcher whom to phone; it is about now, not about the letter of one change, so the card promises no letter |
| `GET /api/notify/email/deliveries?status&kind&page&size` | ADMIN, DISPATCHER (read) | page `{items,page,size,total}` of `{id, kind, to (masked «k•••@vtc.vn.ua»), accountName, subject, status QUEUED/RETRYING/SENT/FAILED/SUPERSEDED/NOT_NEEDED, attempts (failed tries that count towards max-attempts; waiting for an SMTP configuration fix does not), error, createdAt, sentAt, nextAttemptAt}`; newest first; size ≤ 200 |
| `POST /api/notify/telegram/webhook` | open | WEBHOOK mode only (404 otherwise); `X-Telegram-Bot-Api-Secret-Token` must match `TELEGRAM_WEBHOOK_SECRET` (403). Both are checked before the body is read; at most 256 KB is read (400 `errors[body]` «Оновлення Telegram завелике.»), so an anonymous client cannot make the service buffer large bodies |

PDF/PNG without LibreOffice: 503 ProblemDetail, title «Конвертер PDF недоступний» (DOCX still works).

## 3. Bot (UI.md §5)

Start: while Telegram is unreachable the bot repeats `getMe`, the command menus and polling (or `setWebhook`), each
until it succeeds, with a pause of 2 s doubling to 1 min; a missing webhook URL or secret is not repeated. Polling
pauses 1–30 s after a failed `getUpdates`; after three failures in a row `GET /api/notify/bot` says
`connected: false` with the reason, until a poll succeeds. An update the bot cannot read is skipped and logged (its id
and the exception class, never the text): an exception would cancel the library's polling for good, unnoticed.

Texts are Ukrainian HTML (`parse_mode=HTML`), every dynamic value escaped, long texts split at
blank lines/lines (≤ 4000 chars), keyboards on the last part.

* **Private chat.** `/start` → greeting + main keyboard «📅 Сьогодні · 📆 Завтра / 👥 Моя група · 🔎 Знайти /
  🔔 Дзвінки · 🔢 Чисельник?», teachers also «🧑‍🏫 Мої пари завтра · 🤒 Відсутність». Buttons and typed words
  («сьогодні», «чисельник») both work; commands `/today /tomorrow /group /find /bells /parity /cancel /help` are
  registered as the command menu of every private chat, a linked teacher's own chat also gets `/mytomorrow /absence`
  (`BotCommandScopeChat`). A teacher's buttons and commands exist only while the chat is linked: unlinking takes them
  away at once with a message that says so (§8, `TeacherMenuIT`). `/cancel` and «Скасувати» answer what was cancelled,
  or that there was nothing to cancel. `/find Кренцін` searches at once, a bare `/find` asks; `/group 4КІ2`
  opens that group's card with «⭐ Зробити моєю групою», a bare `/group` is «Моя група». A full
  group code («3КІ2», «3 кі 2», «3ki2») opens that group: core's list also has its neighbours, meant for misprints.
* **Сьогодні/Завтра** show the subscribed group (or the teacher's own lessons), with ◀️ ▶️ to the previous/next
  study day (edits the same message) and «⭐ Зробити моєю групою» for groups found by search.
  Public history window (owner decision 14.11.2026): chats that are not staff's (subscribers, group chats) stop at
  the Monday of the week of core's `publicHistoryFrom` (meta): no ◀️ on that day, an older day (an old button or a
  forged callback) shows «🗄 Цей день уже в архіві. Старіші заміни бачить лише персонал коледжу.» with a button to
  the first open day; staff chats (`ChatBindings.isStaffChat`: the owner chat, a teacher's own chat, admin chats) go
  further back, and the bot asks core for those days with its service token (`CoreClient.archiveSchedule`, needs
  auth for the token). A card of the current week and later needs neither the meta nor the bindings; only the ◀️ on
  the current week's Monday reads them, and with core unreachable that ◀️ is shown (pressing it checks again), so a
  cached card still renders. When core refuses a day the bot's window let through (`HISTORY_NOT_PUBLIC`: the window
  moved within the 30 s meta cache, at midnight or after an admin lowered the days), the cached meta is dropped: a
  staff chat gets the day with the service token, another chat the archive card with the button to the first open
  day. An older core without `publicHistoryFrom` limits nothing. `HistoryWindowIT`.
  Teachers in schedule cards (title, lesson lines, the replaced teacher, inline results, morning digest) read
  «Прізвище І. Б.» (`text.TeacherNames.initials`: «Кренцін М.Д.» → «Кренцін М. Д.», «ХарченкоГ.» → «Харченко Г.»).
  A short form without (or with fewer) initials is completed by id from the cached `/api/public/teachers`
  (`CoreQueries.teacherLabels`, `fullName`/`firstName` present only with `showTeacherFullNames`): «Алексєєнко» →
  «Алексєєнко О. А.». Two-letter initials of namesakes stay; core down → the short form.
  Changed lessons: «🔁 заміна» + «замість <s>СТП · Кренцін М. Д.</s>», «❌ пари не буде» (struck through),
  «➕ додаткова», «↪️ перенесено з N пари», «🚪 інша аудиторія», reason in italics **in words**
  («Зв.зам.» → «Взаємна заміна», «Відп.» → «Викладач відсутній», as `REASON_CODE_HINT` of the public web;
  the codes stay only in the order document), day note «ℹ️ …». A day without lessons that is not a study day
  says «🌿 Навчання немає» + «Наступний навчальний день: **пн, 9 листопада**» and ▶️ jumps to that day: the
  owner's next `studyDay` from one schedule read of the next 30 days (holidays and the group's practice skipped).
  Periods that take a group off its pairs (`DayDto.practices[]`, every SUSPEND period kind: practice, НС,
  session, ДПА…) show as a block: group — «🛠 **{kind.name}: {title}, ауд. {room}**» (room part only when core
  sends one) plus «Керівник: …»/«Керівники: …»; teacher — «🛠 **Керівництво**: {kind.name}: {title}, {groups or
  «4 курс» / «1, 2 курси»}, ауд. {room}» (room as on the site); inline summary — `{kind.name}` / «Керівництво:
  {kind.name}», several kinds on one day «Без пар» / «Керівництво». A title equal to the kind name (the academic
  calendar import titles І, ЗУ, Д… so) is printed once: «🛠 **Сесія**», «🛠 **Керівництво**: Сесія, 4КІ1». The kind
  «Практика» and periods from an older core without `kind` keep the practice wording («Практика: …», «Керівництво
  практикою: …»). The day note
  drops the titles the block already shows. Room schedules show no block. Order notes (period `orderNote` texts
  included) come ready from core in `OrderPayload.notes` and are printed verbatim, bold.
  **The teacher's own day** (his private chat, own lessons only) also shows substitutions the published schedule does not
  have yet (`UnpublishedSubstitutions`): one he agreed to (or a notice in force) as a lesson tagged «🔁 заміна, ще не
  опублікована» («➕ додаткова пара…», «📌 блок пар…»), a request without his answer as «❓ Чекає вашої відповіді: …». The same teacher opened from a search,
  group cards, the digest and other people see the published schedule only
  (`SubstitutionFlowIT.anAgreedChangeIsInTheTeachersOwnDayOnlyForHim`).
* **Моя група**: course (inline 1–4) → group → SUBSCRIBER binding; digest on/off button.
* **Знайти**: core's fuzzy search; one hit → card, several → up to 8 buttons (core is asked for 9, so the message says
  when there are more and how to narrow the search), none → hint. Free text outside a dialog is a search too.
  In a search a teacher's text that reads like an absence goes to the absence wizard only when it cannot be searched
  (over 50 characters or nothing found): «Хворостюк» is a surname first. A card
  sent through the bot's own inline mode (`via_bot`) is not a question to the bot: `UpdateMapper` drops it.
* **Дзвінки**: today's slots as plain lines «1 · 08:30–09:30», the current one bold with «◀ зараз»;
  «Зараз 2 пара — до кінця 23 хв» / «Перерва — 3 пара о 11:00»; weekend → Monday; footer = bell profile name
  with the shift count agreed («2 зміни, 60 хв» even if the profile was typed «2 змін»). No `<pre>`: the pair
  number and `HH:mm–HH:mm` have the same width in Telegram's fonts (tabular digits), so the column is straight
  without a monospace block with its «copy» header. Cached 2 min (core announces no edit of a bell profile).
  **Чисельник?**: «Цього тижня — ЗНАМЕННИК (8-й тиждень)»;
  on a weekend/holiday also «Завтра (пн, 9 листопада) — **чисельник**, 11-й тиждень» (or «Наступний навчальний
  день (…)») from core's `meta.nextStudyDay` — notification computes no parity itself.
* **Absence wizard** (teacher): quick dates (today/next study day) or an inline calendar of study days
  (Mon–Fri; the month name has a row of its own, weeks without a day to choose are left out, ◀️/▶️ name the month they
  open; past days and > 90 days ahead cannot be chosen) → one day or a range → whole day or
  picked pairs (toggle buttons) → reason (hidden from everyone but the dispatcher) → confirm → core
  `POST /api/internal/absences` (source BOT). One message is edited step by step; ⬅️ Назад, ✏️ Змінити,
  ✖️ Скасувати; «Назад» keeps the marked pairs; a double press on a day changes nothing.
  After «Надіслати» the dialog remembers the sent message
  (`Dialog.Mode.ABSENCE_SENT`, not waiting for text): a second tap answers «Уже надіслано ✅» and creates nothing, a late
  «Скасувати»/«Змінити» says that the dispatcher already has it and where to cancel it. The final text links to
  «Мої відсутності» in the cabinet. Free text of a teacher that reads like an absence («не буду», «лікарняний», «відпустка»…) or
  any text inside the wizard goes to importer `POST /api/import/ai/parse-absence`; the result is echoed
  («Я зрозумів так: …» [✅ Так, надіслати] [✏️ Змінити]); the teacher's words are passed as the private comment,
  until he picks other dates, pairs or another reason than the text says (then the comment is dropped).
  The dialog remembers its message: a button under an older wizard message never acts on the newer draft
  («Це кнопка попереднього повідомлення…»). If Telegram did not take the new message, its draft is dropped and the
  older buttons answer «Ця кнопка вже не діє…»: a draft the teacher has not seen is never sent.
  Unclear/low confidence (< 0.6)/past/far dates/importer down → explanation + date buttons. The parser may call
  the paid text model, so one teacher gets 5 parses a minute and 20 a rolling day (`AbsenceParseQuota`, Redis;
  `app.bot.absence-parses-per-minute`, `app.bot.absence-parses-per-day`); over that, or without Redis, the text
  is not parsed and «✋ Забагато повідомлень поспіль…» offers the date buttons.
* **What a change is called** (`text.ChangeNoun`, by the event's `kind`, kept in the stored request and in the letter's
  model): ADDITIONAL «додаткова пара», BLOCK «блок пар», every other or unknown kind «заміна». The texts below are
  quoted for a «заміна»; for the other two the titles, the request, the reminder, the answers, the cancellation, the
  dispatchers' refusal, objection and no-answer messages, and the letters say «Вам поставили додаткову пару», «Блок пар
  скасовано», «Відмова від додаткової пари». The warnings about a teacher whom no letter or Telegram message reaches
  name one change by its kind; about several changes they say «заміна».
* **Substitution notice (NOTIFY, default — DOMAIN §7)**: «📌 Вам поставили заміну», the same details without a
  deadline, «Якщо не можете, натисніть «Не можу» — диспетчер обере інший варіант.», [👍 Добре] [❌ Не можу]
  (same callbacks `sr:c:`/`sr:d:` as a request; core knows the change's mode). Purpose `SUBSTITUTION_NOTICE`;
  the local copy starts CONFIRMED with `mode = NOTIFY` and keeps `teacher_answer`. Not sent for a lesson that is
  already over: an earlier day, or today after the pair's end (`endsAt`, Kyiv time) — a same-day entry for
  accounting gets no live buttons. «Добре» → «👍 Добре, заміну прийнято. Дякуємо!»; «Не можу» before the order → core declines the
  change → «❌ Ви відмовилися від заміни. Диспетчер обере інший варіант.» and `status-changed DECLINED` tells
  admins «❌ Відмова від заміни / {викладач} не може взяти {N} пару {група} у {день}. Оберіть інший варіант на
  сторінці «Заміни».»; «Не можу» after the order → «❗ Ви повідомили, що не можете. … диспетчера повідомлено: він
  внесе виправлення.» and `substitution.teacher-replied` tells admins «❗ Потрібне виправлення розпорядження …».
  An unanswered notice of a change that became APPLIED is edited to «📄 Заміну внесено до розпорядження.» and keeps
  its buttons, so the teacher can still object. No deadline, no reminders. The race of the button with core's
  event for the same answer is handled like the request (locked row, the answer is recorded once, the second
  writer sees it and does nothing): `SubstitutionFlowIT.*Racing*` covers «Добре», «Не можу» before and after
  publication.
* **Substitution request (CONFIRM)**: date, pair + time, group (+ subgroup), discipline, room, whom to replace,
  deadline, [✅ Підтверджую] [❌ Не можу] → core `POST /api/internal/changes/{id}/reply` → the message is edited to the
  final state (no buttons). 409 of a decided change → an alert with core's words on what became of it
  («Заміну вже підтверджено. Якщо не можете провести цю пару, зверніться до диспетчера.»), so «Не можу» after
  «Підтверджую» on the site is not taken for a refusal; the message shows the known final state, or the same words
  until core's event brings it (a repeated tap of the answer core already holds gets the same success reply). 409 `schedule-conflict`
  or `data-integrity` → alert with core's reason and «Відповідь не записано, зверніться, будь ласка, до диспетчера»,
  409 `stale-data` → «Цю заміну щойно змінювали. Натисніть кнопку ще раз.»; the change still waits, so the message
  and its buttons stay. 403 → «адресовано іншому
  викладачу», core down → alert, buttons stay. A repeated `confirmation-requested` for a pending change is sent
  as «⏰ Нагадування». **Changed details:** core re-sends the request with the same change id, mode and deadline
  when the dispatcher edits the room of a pending request or of a NOTIFY notice in force. If the teacher already
  holds a message of the change and the details he reads differ from the stored ones (room, date, pair, time,
  group, discipline, whom he replaces), he gets «✏️ Заміну змінено» with one line on what changed («Нова
  аудиторія: 214 (була 6)», «Змінено: пару», both joined by «; змінено також:»), the usual details and the
  mode's buttons (CONFIRM: ✅/❌ and the unchanged deadline; NOTIFY: 👍/❌). The stored request takes the new
  details, so later final-state edits of the old and the new messages show the new room. Such an update is
  sent per event (never under the `reminder:` key), so a reminder of the same round cannot swallow it; a pure
  repeat keeps the reminder (CONFIRM) or the notice (NOTIFY) as before
  (`SubstitutionFlowIT.roomEditOfAPendingRequestIsAnUpdateNotAReminder`,
  `roomEditOfANoticeIsAnUpdateWithTheNoticeButtons`, `newRoomAfterTheDeadlineReminderIsStillSent`). A request
  or notice with the old room that is still queued when the update arrives is sent as it is.
  **Request already confirmed:** a new room of a CONFIRM request that is CONFIRMED (by the teacher or by the
  dispatcher for him) comes as `substitution.details-changed`. The teacher gets an info-only «✏️ Заміну змінено»:
  the what-changed line, the usual details and «Заміна вже підтверджена, відповідати не потрібно.», no buttons,
  no deadline (purpose `SUBSTITUTION_STATUS`, per event, so neither the `reminder:` key nor the «вже не чекає
  відповіді» check can swallow it). The answer and the status stay; the stored request takes the new details.
  The info message is remembered like the request (`onSent` stores a new `SUBSTITUTION_STATUS` message of a
  change), so the later final-state edit («Заміну внесено до розпорядження», «скасовано») reaches the old request
  and the info message alike, both with the new room. An info update still queued when the change is no longer
  confirmed (cancelled) is not sent («Неактуальне: заміна вже не в силі.»); one Telegram accepted in that window
  is edited to the current state at once (`cancellationAfterAnInfoOnlyUpdateEditsItToo`,
  `infoOnlyUpdateOfACancelledChangeIsNotSent`, `infoOnlyUpdateDeliveredWhileTheChangeWasCancelledIsCorrectedAtOnce`). Nothing is sent when the details read the same, when the teacher never got a message of the change, or
  when the lesson is over. A `confirmation-requested` (CONFIRM) for a request held as CONFIRMED or APPLIED is a
  late event (core never asks again after CONFIRMED): the same details send nothing, other details give the same
  info-only update; it never reopens the request (`SubstitutionFlowIT.roomEditOfAConfirmedRequestIsAnInfoOnlyUpdate`,
  `lateRequestForAConfirmedRequestNeverAsksAgain`). core publishes `details-changed` only for a confirmed request,
  so one that finds the request still pending here (its CONFIRMED event is delayed, or the local record of the
  teacher's tap failed) confirms it here: the request messages are edited to «Ви підтвердили заміну» with the new
  room and the teacher gets the same info-only update; the late CONFIRMED event then changes nothing
  (`roomEditOfARequestConfirmedInCoreButPendingHereIsAnInfoOnlyUpdate`).
  **Withdrawn:** Telegram gives no notification about an edited message, so a teacher who counted on the lesson (a
  confirmed request, or a notice in force he has not refused: `SubstitutionRequest.isCountedOnByTeacher`) also gets a
  new message without buttons when the change is cancelled («🚫 Заміну скасовано») or goes to another teacher
  («↪️ Заміну передано іншому викладачу»): the details and «Цю пару вести не потрібно.» (purpose
  `SUBSTITUTION_WITHDRAWN`, per event, `V13`). A pending request and a refused one are only edited. Nothing is sent
  when no message of the change reached him and he never answered it, or when the lesson is over, also while the
  message waited in the queue (`SubstitutionFlowIT.cancellationOfAConfirmedRequestIsANewMessageToo`,
  `cancellationOfANoticeIsANewMessageUnlessTheTeacherRefused`, `aTeacherWhoAgreedHearsThatTheChangeWentToAnother`,
  `withdrawalIsNotSentOnceTheLessonIsOver`).
  **Events out of order:** core re-sends a failed publication a minute later, so a status event can arrive after
  a newer one. The local copy only moves forward along core's transitions (`SubstitutionRequest.canMoveTo`,
  DOMAIN §7): APPLIED and CANCELLED take nothing more; CONFIRMED takes only APPLIED, CANCELLED and, for a NOTIFY
  notice, DECLINED; a declined notice takes only CANCELLED. A step back changes nothing and edits no message, so a
  late CONFIRMED after «скасовано» or «внесено до розпорядження» leaves the request and the info-only update as
  they are; a `teacher-replied` «Добре» arriving after APPLIED records the answer and keeps APPLIED. A
  `confirmation-requested` for a cancelled or published change (a late reminder) is ignored
  (`SubstitutionRequestTest`, `SubstitutionFlowIT.lateConfirmationAfterTheCancellationLeavesBothMessagesCancelled`,
  `lateConfirmationAfterThePublicationChangesNothing`, `lateReminderOfACancelledRequestIsNotSent`). Not covered:
  a late CONFIRMED of an earlier NOTIFY round that reaches a request asked again and still pending, and an older
  `details-changed` re-sent after a newer one (the events carry no per-change sequence).
  Deadline passed without an answer → one reminder to the teacher and one notice to admin
  chats (not for requests that never reached a teacher without Telegram, not for past lessons). core's
  `ConfirmationReminders` re-sends the request with the same, already passed deadline, and the every-minute job
  reminds too: such a re-send keeps `reminded_at` and both use one dedup key per deadline round
  (`reminder:{change}:{deadline}`), so in either order the teacher gets one reminder and admins one notice
  (`SubstitutionFlowIT.coresDeadlineReminderAndTheJobRemindOnlyOnce`). The reminder goes out once the deadline is
  behind, so it says «Строк відповіді минув … Відповісти ще можна» instead of asking to answer by a time that is over.
  **Race-safe:** core publishes `substitution.status-changed` for the very answer, so the button handler and
  the event consumer write the same `substitution_request` row at the same time. Both read it with
  `SELECT … FOR NO KEY UPDATE` and only move a PENDING request to a final state; the second one waits for the
  first one's commit, sees the state and does nothing. The handler talks to core first; once core accepted the
  answer the teacher always gets the success reply (a still failing local update is logged and retried
  3× on lock conflicts, the event brings the copy up to date). `SubstitutionFlowIT.*Racing*` reproduces the
  interleaving of 08.11.2026 (event's UPDATE flushed but not committed while the button is pressed); the event
  commits only after `pg_blocking_pids` shows the button's transaction waiting for its lock, so the test always
  covers the dangerous order. The two every-minute jobs (deadlines, teachers without Telegram) run one after
  another in one scheduled method (the scheduler uses virtual threads, separate methods would run side by side),
  lock their rows in one order (`order by change_id`, also across instances) and look teacher names up in core
  before locking, so no HTTP call holds a row the button or an event waits for. The event handlers do the same:
  `EventHandlers` looks the name for a refusal or an objection up before it opens the event's transaction.
  **Queued while the change moved on:** a request, notice or reminder can wait in the queue (rate limits,
  Telegram retries) while the change is reassigned, cancelled or answered in the cabinet. The worker asks
  `SubstitutionDeliveries` right before sending (`OutboundRelevance`): the chat's teacher is no longer the
  addressee → FAILED «Неактуальне: заміну передано іншому викладачу.»; the change no longer waits for this
  teacher's answer → FAILED «Неактуальне: заміна вже не чекає відповіді.»; the lesson is over (the message waited
  out an outage) → FAILED «Неактуальне: пара вже минула.». A message Telegram accepted in the
  window between that check and the record is corrected at once in `onSent` (row lock, so either the event
  handler sees the message or `onSent` sees the new state): another teacher's message becomes «неактуальний»
  and is not remembered, the addressee's shows the current state. Edits go only to the current addressee's
  messages.
* **REPLACE_DISCIPLINE** (request and notice): the line «🔁 Замість «{дисципліна за розкладом}» ({викладач})», plus
  «(взаємна заміна)» when the reason is MUTUAL, replaces «👤 Замість: …»; «📘» names the discipline the teacher
  will teach (the event's `disciplineName`).
* **Teacher who links a chat later** (a first or a new one): after the welcome he gets the requests and notices that
  still wait for his answer, future lessons only, each with its buttons (`SubstitutionDeliveries.sendOpenRequests`).
  Left out is a request this chat already has: it is still in the queue for this binding, or the newest message of the
  change is here. A request made while he had no Telegram is always sent, also to a chat with an older message of it.
* **Teacher without Telegram**: the request cannot be sent; instead of one admin message per change, the
  every-minute job tells admin chats about requests still PENDING (CONFIRM) or notices still unanswered and in
  force (NOTIFY: CONFIRMED or APPLIED, worded «⚠️ {викладач} не підключив Telegram — повідомте про заміну самі»)
  after `app.bot.no-telegram-notice-delay`
  (2 min) — one message per teacher and lesson date listing the pairs (dedup key per teacher, date and chat), so
  core's reminders and further changes of that date add nothing; past dates are skipped silently. A seeded or
  quickly confirmed/published order (CONFIRMED/APPLIED within the delay) causes no message. The pending changes
  are in the web panel (link in the message); the order summary still lists «Без Telegram: …».
* **Group chat**: `/bind CODE` (or `/start CODE` after `?startgroup=`), `/today`, `/tomorrow`, `/status`,
  `/rozklad_on`, `/rozklad_off`, `/help`. A code that this very chat has already used is not «недійсний»: the bot answers
  that the chat is bound and no new code is needed (the same for a teacher's link opened twice); it is not counted as a
  wrong attempt. The commands are in the group command menu too («Що отримує цей чат»,
  «Щоранку надсилати розклад групи», «Не надсилати ранковий розклад»); chatter and `/cmd@other_bot` are ignored.
  Changes after a published order always come (no command to switch them off). The morning schedule is
  **opt-in** (round 7): a new GROUP_CHAT binding starts with `digestEnabled = false`; re-binding the chat to another
  group keeps its choice. `/status` (anyone): «ℹ️ Чат прив’язано до групи 4КІ1. / Цей чат отримує: / • заміни після
  публікації розпорядження ✅ / • ранковий розклад о 7:30 — вимкнено. Увімкнути: /rozklad_on». `/rozklad_on|off`:
  only chat administrators — `getChatMember` status `creator`/`administrator`, or an anonymous admin (message sent
  as the group itself, `sender_chat` = chat); the answer is cached 1 min in Redis (yes and no), a failed check is
  not cached and changes nothing («Не вдалося перевірити, чи ви адміністратор чату. Спробуйте за хвилину.»);
  others get «Змінити це може лише адміністратор чату.». The bind confirmation and `/help` explain this in two
  lines. A chat that is bound but not to a group (ADMIN_CHAT in a group) gets «Цей чат ще не прив’язаний до групи…»
  and Telegram is not asked. Bot removed/blocked (`my_chat_member`) → the chat's bindings are
  deleted; group → supergroup migration moves the bindings and everything still queued (`ChatUpgrades`); a supergroup
  that is already bound keeps its own binding, and the old chat's queue goes there only for the same group. A change
  of the bot's rights alone is ignored. The greeting of a bound chat names its group and `/status`, a service chat is
  told it is one; only an unbound chat (access OPEN) is told about `/bind`. Texts show the group's current code from
  the catalog (cached 1 h), so a renamed group is not called by its old one; without core the bound code is shown.
* **Inline mode**: `@scheduler_vtfk_bot 4КІ1` → cards of the nearest study day and the next one (up to two
  owners), `cache_time` 60 s with `is_personal` (the answer depends on who asks, so Telegram never serves one
  user's cached results to another); an empty answer to an unknown user or while core is down is not cached
  (`cache_time` 0). Needs inline mode switched on in @BotFather (`/setinline`).
* **Morning digest**: 07:30 Mon–Fri (`app.bot.digest-cron`), only when core says `studyDay`, only groups with
  lessons, once per (date, chat). When core was down (for all or for some groups) the run is repeated every 5 minutes
  until 08:15; the dedup key keeps chats that have it from getting it twice. One still queued at noon is not sent
  («Неактуальне: ранковий розклад уже не на часі.»; on the stand: noon of the stand time). Recipients =
  SUBSCRIBER and GROUP_CHAT bindings with `digestEnabled` (one query).
  Before round 7 group chats never got it; existing GROUP_CHAT bindings keep their stored flag (it was always
  `false`, no data migration), so nothing changes for them until an admin sends `/rozklad_on`.

### Who the bot talks to (owner's rule)

`TELEGRAM_ACCESS=BOUND_ONLY` (default): the bot answers and writes only to the owner chat
(`TELEGRAM_OWNER_CHAT_ID`, auto-registered as ADMIN_CHAT on start) and to chats bound through the system.
An unknown chat gets an answer only when it presents a code that exists (used/expired codes are explained,
invented ones are ignored); inline queries of unknown users get an empty answer. Pushes go only to bindings,
and the worker re-checks the binding right before sending: the row's own binding (`binding_id`) must still exist for
that chat, so a message queued for a removed teacher or service binding is FAILED «Чат більше не прив’язаний» even
when the chat keeps a subscription. A queued substitution message whose chat is no longer this teacher's (bound to
another teacher or to none) is FAILED «Неактуальне: заміну передано іншому викладачу.».
`TELEGRAM_ACCESS=OPEN` opens «Моя група», search etc. to everyone (public launch).

## 4. Delivery

* Every push (orders, substitution requests/edits, admin notices, digest, test) is a row of
  `outbound_message` written in the same transaction as the event mark ⇒ an event is either fully queued or
  not processed. `dedup_key` makes it idempotent per (eventId, chatId, part) / (digest, date, chat).
* Worker (`DELIVERY_WORKER_ENABLED`, every 500 ms, batch 20): claims with `FOR UPDATE SKIP LOCKED` only the
  **oldest pending message of each chat** (`queue_seq`), so a chat's messages keep their order (rows before
  the picture) while other chats go on; lease 60 s ⇒ at-least-once after a crash.
* Rate limits — Redis token buckets checked and taken atomically by one Lua script: whole bot 25 msg/s, group
  chat 18 msg/min, private chat 1 msg/s, burst 3 (`app.delivery.*`). No token ⇒ the message is deferred without
  spending an attempt. Redis down ⇒ sending continues (logged once a minute) and Telegram's 429 throttles.
  Immediate bot replies take tokens from the same buckets (wait ≤ 3 s). An immediate edit that failed for now (429 with
  `retry_after` ≤ 10 s, 5xx, no answer) is repeated once; only then, or at once for another refusal, the state goes out
  as a new message (`BotReplies.edit`).
* The test message is sent right away (`deliverNow`), unless the worker has already leased its row: then it is sent once,
  by the worker.
* Retries (`RetryPolicy`): 429 → exactly `retry_after`, not counted; 5xx/no connection → 2 s · 2^(n-1) up to 10 min
  until the message is stale (24 h), so an outage of Telegram delays messages but does not lose them; a request that
  was sent but not answered (read timeout, reset) → the same pauses, FAILED after 8 such attempts
  (column `unanswered_attempts`, `V12`), because Telegram may have posted the message each time; local rendering
  errors → the same pauses, FAILED after 8 attempts; supergroup migration → the chat's bindings and its whole queue
  move to the new chat id, a message already claimed by the worker included; other 4xx (blocked, chat not found) →
  FAILED at once; edit «message is not modified» = success.
  Messages older than 24 h are FAILED as stale (no flood of old news after an outage). A message Telegram answers
  with 5xx every time holds back its own chat until then (strict order), other chats go on.
* Metrics: `notification.deliveries{outcome=sent|retry|failed|deferred|stale|unbound|obsolete|migrated}`
  (`obsolete`: a substitution message the change no longer needs, §3).
* Retention: SENT/FAILED rows 30 days, processed events 30 days, expired codes 7 days, substitution requests 60
  days after the lesson (03:40 Kyiv).

## 4a. E-mail

Letters to the corporate mailboxes (owner's request 15.11.2026). With the bot on they come **besides** Telegram;
in the coursework (bot off, 01.12.2026) they are the only push channel. They never go to group chats or subscribers
(they have no accounts) and only to a person's own account. Empty `MAIL_HOST` = the channel is off: no intent is
written, nothing is sent.

**Kinds** (`EmailKind`; defaults live there, a person's deviations from the defaults of the running instance in
`email_preference.overrides`; `EmailKinds` picks what is listed and on by default with the bot on or off). The
«Default» column is with the bot; «without bot» marks what differs in the coursework:

| Kind | To | Trigger | Default |
|---|---|---|---|
| `SUBSTITUTION_NOTICE` | teacher | `confirmation-requested` NOTIFY, the change is new to him (or came back to him) | on |
| `SUBSTITUTION_REQUEST` | teacher | the same in CONFIRM mode (with «Відповісти до») | on |
| `SUBSTITUTION_CHANGED` | teacher | what he reads changed (`confirmation-requested` with other details, `details-changed`): «Нова аудиторія: 214 (була 6)»; only when he knows of the change (below) | on |
| `SUBSTITUTION_CANCELLED` | teacher | `status-changed` CANCELLED, or the change went to another teacher (to the previous one); only when he knows of the change (below) and has not answered «Не можу». It does not name who cancelled: the event does not say, and it may be the absent teacher who came back | on |
| `SUBSTITUTION_REMINDER` | teacher | the deadline round (`remindOverdue` or core's re-sent request with the same passed deadline, one key `reminder:{change}:{deadline}:mail`); the dispatcher's «Нагадати» (core's new round: same teacher, still pending, a new deadline) is its own letter per event, so it never takes the key of the later deadline reminder | on |
| `ORDER_TEACHER` | teacher | `order.published`: his rows (the Telegram matching by name) + PDF link; for a corrected order (`correction` present) only his added, changed and removed rows, subject «Виправлено розпорядження №N на {date}: ваші зміни», removed rows marked «більше не діє». Every teacher of the applied changes is affected (the absent one, the substitute, a cancelled, moved or swapped pair, a new room), so this is how he learns that his own lesson changed | off; **on without bot** |
| `SECURITY_TELEGRAM_RELINKED` | teacher | his Telegram chat was taken over by a newer code (`BindingFlow`); one letter per takeover, also when the same chat later takes over another teacher | always; **not listed without bot** |
| `GENERATION_FINISHED` | dispatchers | `generation.completed`: SOLVED (scores, why it stopped, «Найбільше порушень:» with the top 5 penalties, rewards and rules the run did not count (weight 0, a zero score) excluded; the result is already a draft, so the letter says «Результат уже збережено як чернетку — відкрийте її, перегляньте й опублікуйте в розділі «Розклад»»); hard > 0 is «з конфліктами» with «Чернетку збережено — перегляньте конфлікти в редакторі перед публікацією», as the web panel's «Готово з конфліктами»; CANCELLED with assignments = stopped, best timetable kept (scores and penalties as above), without = nothing kept; FAILED (the reason without a Java class name); `/admin/generation?job=` | on |
| `SUBSTITUTION_DECLINED` | dispatchers | `status-changed` DECLINED | on |
| `SUBSTITUTION_OBJECTION` | dispatchers | `teacher-replied` «Не можу» after the order | on |
| `REQUEST_OVERDUE` | dispatchers | `remindOverdue` (CONFIRM, deadline passed, lesson not over) | on |
| `ABSENCE_REPORTED` | dispatchers | `absence.reported` (never the reason); with `affectedLessons` 0 the letter says «Заміни поки не потрібні» and that he has no lessons then, instead of «Потрібні заміни» / «Підібрати заміни» | off; **on without bot** |
| `ABSENCE_CANCELLED` | dispatchers | `absence.cancelled` by the teacher (`cancelledBy` WEB; the dispatcher's own cancel sends nothing; neither does one whose `ABSENCE_REPORTED` letter to this person had not left, see «Anti-noise»): teacher, dates, pairs, «Скасовано через», then what core did — changes of the absence not yet in a published order were cancelled automatically; *if* any were already in a published order, they stay: check them on the changes page and add an amendment if needed (conditional: the event does not say whether an APPLIED change exists, and usually none does, since a teacher withdraws only a future absence) | off; **on without bot** |
| `TEACHER_UNREACHABLE` | dispatchers | `reportTeachersWithoutTelegram` (one per teacher and date) | off; **not listed without bot** |
| `TEACHER_NO_EMAIL` | dispatchers | **without bot only.** `reportTeachersUnreachableByMail`: a request or notice still waiting `app.bot.no-telegram-notice-delay` after it came or last changed, whose teacher no letter reaches (`MailReach`: no active account, no or an unverified address, or that kind switched off); one letter per lesson date (and kind: requests, notices) with the reason, the pairs and advice that fits the reason (ask to switch letters on, sign in with Google; an account or an address is given by the administrator in «Доступи», where a dispatcher only reads): «Викладач не отримає листа: …» about one teacher, «Викладачі не отримають листів: …» with a line for each of several. While the dispatcher is still deciding a later date (another change of it is younger than the delay), its letter waits for the rest, at most 10 minutes (`SubstitutionJobs.GATHER`); today's lessons never wait. A change decided later is reported in a letter of its own; each request is checked once (`admin_warned_at`), one given to another teacher or sent as the other kind again after the same delay; core down → nothing marked, retried next minute. Never about a lesson that is over (an earlier day, or today after the pair's end). A teacher who is reachable at the check, but whose notice or request had ended without a letter (his address was added in between), gets that letter now, as the change reads now (key `late:{lost intent}:mail`); an intent still PENDING or RETRYING is left alone. Also when a notice, request or changed letter, or a reminder of a request that never reached him, finally failed though it was needed (`SubstitutionMailUndelivered`; refused recipient, 6 attempts, 12 h, the daily cap) and no other account of the teacher got it: reason «Лист не вдалося доставити», one letter per change and teacher, only while the change still concerns him | on; **listed without bot only** |

The every-minute deadline jobs run while either channel is on. With the bot off they write only the e-mail
intents: no Telegram reminder or admin row is queued (nothing would send it, and a bot switched back on within the
day would send it late), and the second job is `reportTeachersUnreachableByMail` instead of
`reportTeachersWithoutTelegram`. Without the bot the hints of the teachers' letters name only the cabinet
(«Підтвердити або відмовитися можна в кабінеті.»).

Not offered: echoes of the teacher's own answers, «внесено до розпорядження», the morning digest (a bot feature; in
the coursework the teacher sees «Мої пари» in the cabinet), binding codes,
order summaries for the dispatcher. «Generation finished» goes to every dispatcher who keeps it on (the job's
requester is not in `generation.completed`). A job the watchdog of core fails publishes no `generation.completed`,
so neither Telegram nor e-mail hears about it (generator lane).

**Two steps.** Event handlers and the every-minute jobs only write an **intent** (`email_notice`, `EmailNotices`)
in their own transaction — the one that marks the event processed, so a redelivered or replayed event queues
nothing twice and a failing handler dead-letters the whole event as before. No HTTP call there. `EmailWorker` (own
thread, every 2 s, whenever the channel is on — the bot may be off) then **expands** due intents: recipients from
core `GET /api/internal/mail-recipients?teacherId|accountId|role=ADMIN|DISPATCHER` (CONTRACTS §4; one
teacher or account is asked every time, one call per intent, so an address added or corrected in «Доступи» counts at
once; the office lists are cached 5 min in Redis; «every dispatcher» is the office: both roles are read and an
account holding both gets one letter),
active people only (enabled, not revoked, not demo), the kind switched on, a **verified** address
(`MailAddresses.verify`: Google sign-in, or a domain of `MAIL_TRUSTED_DOMAINS`); one rendered letter per person in
`email_message` (dedup `{intent}:{account}`). Skipped people are counted and logged by account id
(`no_address`, `unverified`, `opted_out`), never by address. core unreachable → the intent is RETRYING with
backoff (up to 30 min) until it is 12 h old; Telegram is not affected. Intents of one change or order to one teacher
are expanded in the order of their events: a newer one waits while an older one is not finished, so a retry never
brings an old room after the new one. Then it **sends** due letters.

**Anti-noise.** Substitution letters wait `app.mail.settle-delay` (2 min). Right before sending each one is checked
against the change (`EmailRelevance`): already answered, or moved to another teacher → NOT_NEEDED, which is not a failure;
the lesson is over → FAILED, because nobody told the teacher by mail. A newer letter of the same change to the
same person replaces the ones still waiting (SUPERSEDED): a room change within the delay gives one letter of the
first kind with the final room, a cancellation within the delay gives nothing. A changed letter and a cancellation go
only to a teacher who **knows of the change**: a letter of it was sent to him, or he had answered the notice (or the
request was confirmed) before its letter left (`SubstitutionMail.known`). A teacher who refused gets no cancellation:
he does not lead the lesson anyway, and Telegram is silent then too (`isRefusedByTeacher`). Only letters sent since the last cancellation
he got count, so a change that went to another teacher and came back, then was cancelled within the delay, sends no
cancellation. After a first letter that could not be delivered (`email_message.undelivered`) a change is written as
that first kind again (after an undelivered reminder that had replaced the request: as the request). «Нова аудиторія:
214 (була 6)» compares with what the teacher **last read**: the last letter sent, or a later state he answered in the
cabinet or Telegram; the letters that never left do not count. So room 6 → 214 and then one pair more give one letter
that names both, and 6 → 214 → 6 before the letter leaves gives none (a reminder that was waiting still goes). A
reminder that replaces a waiting changed letter names the change too. While another worker is sending an earlier letter of the same change or order, the intent waits
10 s: only the outcome tells what the teacher knows. **Order letters** (`ORDER_TEACHER`) settle too: a correction
replaces the letters about the order that have not left. If none was sent, the teacher gets an ordinary letter with his
rows as the order stands (nothing when none is left); otherwise a corrected letter with everything that changed since
the last letter sent, without rows no letter told him (room 6 → 12 → 14 reads «14» and «6 більше не діє»), and nothing
when the corrections cancelled out. The person's settings are checked against the kind the letter is finally
written as: a change folded into a waiting notice follows the notice setting. Right before sending,
`SubstitutionMailRelevance` drops a notice, request or reminder the change no longer needs (answered in Telegram
during the delay, cancelled, reassigned) and a changed letter of a change no longer in force: `NOT_NEEDED`
«Неактуальне: …», nobody misses anything. The dispatchers' letters can wait too, for the limit per address: «Відмова
від заміни» is dropped the same way once the change was asked again, given to another teacher or cancelled, and
«Немає відповіді на запит» once the answer is there (`EmailFlowIT.aRefusalTheDispatcherHasSettledIsNotMailed`,
`anUnansweredRequestThatIsAnsweredMeanwhileIsNotMailed`). A letter about a new absence has no settle delay: it leaves
with the next poll (2 s), but the limit per address (5 at once, then one in 3 minutes, urgent kinds first) or a mail
outage can hold it up to `max-age` (12 h). If the absence is cancelled meanwhile, by the teacher or by a dispatcher,
`AbsenceMailRelevance` drops it, and the person whom it never reached gets no letter about the cancellation either
(`EmailFlowIT.anAbsenceWithdrawnBeforeItsLetterLeftSendsNothing`). Every substitution letter is dropped once the lesson is over
(FAILED «Неактуальне: пара вже минула.»: the teacher never heard of it by mail).

**Sending** (`SmtpMailTransport` over Spring's `JavaMailSender`, built only when `MAIL_HOST` is set; no
`spring.mail.*` auto-configuration and no mail health indicator, so an SMTP outage never makes the service
unready): one `To`, `multipart/alternative` (plain text + HTML, UTF-8; an HTML that shows the college logo is a
`multipart/related` of the HTML and `mail/logo.png` as an inline part, `Content-ID: <logo@rozklad>`, so a plain-text
reader sees no attachment and no remote image is ever loaded), `From` = `MAIL_FROM`, optional `Reply-To`,
`Message-ID <{letter}@{domain}>`, `In-Reply-To`/`References <change-{id}@{domain}>` for the letters of one change,
`Auto-Submitted: auto-generated`, `X-Auto-Response-Suppress: All`, `List-Unsubscribe: <…/me/notifications>` (the
signed-in settings page; no one-click token). Every header value from data goes through `MailHeaders.clean` (no
CR/LF), recipients are parsed strictly. Templates: Thymeleaf with SpEL, standalone (`MailConfig`), one
`mail/letter.html` (every value through `th:text`/`th:href`, table layout and inline CSS, ≤ 600 px and full-bleed
under 480 px, system fonts, light and dark palettes, an MSO wrapper for Outlook; the only image is the inline logo,
the site's line mark, ring and spire of the college emblem in #4297D7 on a transparent ground, 128×128 PNG shown at 32 px like the site header; replace that one file to use the official college logo) and one
`mail/letter.txt` for every kind; the wording is `MailTexts`. A letter is built from one `MailContent`: a status badge
in a closed set of tones (`MailContent.Tone`, the site's change colours: amber change, red cancel, green added, teal
room, blue info, grey neutral; colours never come from data), a headline, one lead sentence, then the lesson card
(`Ticket`: the pair big, time and date, the day track of pairs 1–8 with this one marked (a change over several pairs shows the range
«3–4 пари» and marks each of them), then group, room, discipline,
whom it replaces, the same in every letter about the lesson; a changed letter draws the changed fact bold with a
«змінено» mark; a dispatcher's card is headed by the date with «group · discipline» under it, since the teacher is in
the headline; an unreachable teacher's lessons are facts of the card), a callout, stats (a
generation's scores, five digits and more grouped by a narrow no-break space), rows (order rows without their Telegram
emoji, which become the row's tone, a substitution row also says «заміна», «group, pair:» bold; the week's parity
rides in the order's badge; penalties with their count), what to do,
one button (none when nothing is left to do: a cancelled substitution links the cabinet as text) and a footer that
says why the person gets the letter. Outlook for Windows gets Segoe UI through an MSO-only style block. Links come from
`PUBLIC_WEB_URL` (`MailLinks`; local links are fine in e-mail). Wording: subjects read «what: which lesson»
(«Вам поставили заміну: пн, 16 листопада, 3 пара, 4КІ1»; dispatcher letters put the teacher first), there is no
greeting (an account name is a nominative full name or «Адміністратор»): the headline says what happened and the
lead only what neither says (a teacher bringing their own discipline, a deadline that passed), so no fact is said
twice; the headline and lead bind a surname to its initials and «не» to the next word with a no-break space; the footer says why the person gets the letter («Ви отримали цей лист, бо в розкладі ВТФК є ваші
пари.» / «… як диспетчер розкладу ВТФК.» / for the Telegram security notice «… бо до вашого облікового запису
в «Розклад ВТФК» підключено Telegram. Попередження безпеки не вимикаються.»), links the settings page and never says a robot sent it; no letter assumes
the teacher's gender. No letter says whether a reply is
read: with `MAIL_REPLY_TO` a reply reaches that mailbox, without it nobody; the answer itself goes through the
cabinet or Telegram, as the hints say. The test letter has no `List-Unsubscribe` (nothing to unsubscribe from).

**Retries** (`EmailRetryPolicy`): timeouts in the middle of a letter, 4xx, a 5xx after `DATA` → 30 s · 2^(n-1) up to
30 min, FAILED after 6 attempts; a 5xx refusal of the recipient (`RCPT TO`) or a letter that cannot be built →
FAILED at once; not sent within 12 h → FAILED as stale. A refused login or a refused sender (`MAIL FROM`, e.g. a
relay that does not accept `MAIL_FROM`; logged once a minute as a configuration problem) is something an admin
fixes: the letter waits for the fix with no attempt limit and without spending an attempt (so after the fix it
still has all 6 for ordinary failures), until the 12 h max age. A server out of reach (connecting, the greeting,
also a 421 one, or STARTTLS failed) is waited for the same way, so an outage of hours loses no letter, and newer
letters replace the waiting ones meanwhile. A 421 to `RCPT TO`, `DATA` or the end of the letter is about that letter
only (a rate limit, a deferral): an ordinary retry, the other letters go on. While such a problem stands, `MailChannel` lets one
letter at a time try the server, after 30 s · 2^(n-1) up to 30 min (n = consecutive configuration and connection
failures); the other letters wait without an SMTP login, so a wrong password costs one failed login per interval,
not one per letter. The first letter that goes out, or that the server
answers about, clears the problem. A session that breaks only at `QUIT` counts as sent: the server had already accepted
the letter. **Limits** (`EmailRateGuard`, Redis, keys
hold a SHA-256 prefix of the address): 2 letters/s overall, 20/hour per address with a burst of 5 (wait, no attempt
spent; the urgent kinds go first, so a refusal does not wait behind forty absence letters: `EmailKind.urgent`), 60
sent letters per address and day (only letters that went out count; then FAILED «Перевищено денний
ліміт листів…»); Redis down → letters go without limits (logged). The local stand with Mailpit raises these limits in
`infra/docker-compose.yml` (one `seed` reports dozens of absences at once), `up --real-mail` returns the defaults. Metrics: `notification.emails{outcome=sent|retry|failed|deferred|stale|obsolete|not_allowed|superseded|
not_needed|no_address|unverified|opted_out|recipients_unavailable}`, gauge `notification.emails.pending`. Retention:
SENT/FAILED/SUPERSEDED/NOT_NEEDED letters and finished intents 30 days (nightly housekeeping).

**Development stand.** `infra/docker-compose.yml` runs Mailpit (`axllent/mailpit`, SMTP 1025, UI
`http://127.0.0.1:8025`) and sets every `MAIL_*` of notification itself (so a real `MAIL_*` of a developer's `.env`
never reaches the stand; the demo domain `rozklad.local` is trusted there). `MailSafetyGuard`: with a plain-http
`PUBLIC_WEB_URL` the channel works only with a local catcher (`mailpit`, `localhost`, loopback) unless
`MAIL_ALLOW_REAL_SMTP=true` and a non-empty `MAIL_RECIPIENT_ALLOWLIST` (`dev-stack.sh up --real-mail`,
`infra/docker-compose.real-mail.yml`); https with a catcher logs a warning. With an allowlist the worker FAILs a
letter to any other address unsent (no attempt spent, outcome `not_allowed`). Tests use `FakeMailTransport`;
`SmtpMailTransportIT` runs Mailpit in Docker.

**Addresses are personal data.** Logs and the admin log mask them (`k•••@vtc.vn.ua`); only the owner sees his own
address (`GET /api/notify/email/me`). The address is the account's sign-in address from `auth` (through core),
never the catalog's `teacher.email`. The admin sets it (01.12.2026): in the invite (`POST /api/admin/invites
{teacherId, email}`) or later in «Доступи» (`PATCH /api/admin/access/{id} {email}`), see `identity.md`; a
`vtc.vn.ua` address counts as verified at once. An account without one gets no letters: its page says
«На вашому обліковому записі немає e-mail…», and without the bot its changes raise `TEACHER_NO_EMAIL`.
An address added later brings no letters about the changes already reported that way.

## 5. Events (`notification.q.events`, DLQ `notification.q.events.dlq`)

The payload type comes from the routing key. Unreadable messages are rejected to the DLQ; handler failures are
retried 3× and then dead-lettered (1 s, 2 s backoff; with notification's database down each attempt also waits for
Hikari's 30 s connection timeout, so an event is lost to the DLQ only after about a minute of outage).

**Request id** (CONTRACTS §7): the listener factory (`config.MessagingConfig`, `RequestIdMessages`) puts the
message's `X-Request-Id` header and `message_id` into the MDC (`requestId`, `eventId`) for the whole handling,
retries included; a message without the header gets a new id. Calls a handler makes to core or importer forward
it (`ServiceClientsConfig`). A replayed dead letter keeps its original headers. Messages queued for Telegram are
sent later by `DeliveryWorker` on its own thread and do not carry the id.

**Dead letters** (`DeadLetters`, kept simple on purpose): nothing consumes the DLQ by itself. Every minute the
service reads its depth into the gauge `notification.events.dead_letters` and logs a WARN when it grew. After the
cause is fixed an admin calls `POST /api/notify/events/dead-letters/replay` (runbook: RUNNING.md §7): each message
that is in the DLQ at that moment is taken once, published straight to `notification.q.events` (default exchange,
so other services do not get it again) with header `x-rozklad-routing-key` = its original routing key (from
`x-death`), and acknowledged only after the publish. The listener reads the event type from that header first.
Handlers are exactly-once by `eventId`, so an event that was handled after all changes nothing; one that fails
again goes back to the DLQ and is not retried by the same call. No Telegram alert: a new delivery purpose would
change the delivery-log contract the web reads (owner question). core's `core.q.scheduler-results.dlq` is outside
this module.

| Event | Effect |
|---|---|
| `order.published` | stores the order (only PUBLISHED); each bound group chat of `affectedGroups` gets **only its rows** (compact HTML; a MERGE_SUBGROUPS row reads «👥 2 пара: обидві підгрупи разом — Ін.мова · Можаровська, ауд. 12 / замість …») + the order PNG; each affected teacher with Telegram gets his rows (matched by name: same surname, compatible initials — «Поліщук Л.» ≠ «Поліщук М.»); admin chats get a summary (counts, who has no Telegram) + PNG; schedules cache invalidated; PNG pre-rendered after commit. Group chats are visitors (14.11.2026): an order dated before core's `publicHistoryFrom` (back-filled or amended later; the documents' day rule, `PublicHistoryGate`) skips them, teachers and admin chats still get theirs and the summary says «ℹ️ Чатам груп не надсилалося…»; the window is read before the event's transaction (meta cached 30 s, orders of today and later need none); core unreachable → group chats get it as before (WARN). A **corrected** order (same id and number, `revision` > 1, `correction` present; 15.12.2026) replaces the stored one (documents re-render), and only the groups and teachers in `affected*` hear «✏️ Виправлено розпорядження №N» with just the `correction` rows (removed ones «🚫 Більше не діє: …»); admin chats get «Опубліковано виправлене розпорядження №N» with the counts; the picture caption says «(виправлене)». **Events out of order** (the outbox re-sends a failed publication later; 22.12.2026): a revision older than the stored one never replaces it. Its groups and teachers are still told, so nobody loses his message, but from the stored order: a late first publication sends the rows as they stand now to those whom the correction did not tell all of them, a late correction only its rows that still hold; the admin chats get no second summary. **ROOM_CHANGE** rows carry the lesson's teacher in `lessonTeacher` (not printed in the document): he is told «🚪 4КІ1, 3 пара: нова аудиторія 12». The line «на зображенні» is written only when the picture is really sent. `OrderDistributionIT` |
| `substitution.confirmation-requested` | request to the teacher's chat (or reminder; «✏️ Заміну змінено» when the details he sees changed); no Telegram → the request is marked, admins are told later once per teacher and date if it is still pending (§3); reassigned change → old message «неактуальний», and «↪️ Заміну передано іншому викладачу» to the previous teacher if he counted on it (§3). A change over several pairs (`pairTo`) is named as the order prints it, «2–3 пари», in every message and letter, and one pair more or less is a change of details |
| `substitution.details-changed` | a CONFIRM request already confirmed got a new room: info-only «✏️ Заміну змінено» to the teacher's chat, no buttons, no deadline; the stored request takes the new details, status and answer stay; a copy still pending here is confirmed (§3) |
| `substitution.status-changed` | final states (CONFIRMED/DECLINED/CANCELLED/APPLIED) edit all request messages (an unanswered NOTIFY notice of an APPLIED change keeps its buttons); a late event that would move the copy back is ignored (§3); CANCELLED also sends «🚫 Заміну скасовано» to a teacher who counted on the change (§3); CANCELLED of a change not known here is remembered (`substitution_request` with pair 0), so its request, if it comes later, is not sent; DECLINED → admin chats «Оберіть інший варіант на сторінці «Заміни».» |
| `substitution.teacher-replied` | NOTIFY answer that kept the status (from Telegram or the cabinet): the notice messages show it; an objection (DECLINE on APPLIED) → admin chats «Потрібне виправлення розпорядження» |
| `absence.reported` | admin chats: teacher, dates, pairs, source (reason is never in the event); «Підберіть заміни.», or that no substitutions are needed yet when `affectedLessons` is 0 |
| `absence.cancelled` | the teacher withdrew it (`cancelledBy` WEB): admin chats «↩️ Відсутність скасовано» with teacher, dates, pairs, «Скасовано через», what happened to its changes (the same two sentences as the letter) and the changes link; purpose `ABSENCE_ADMIN`, part `absence-cancelled`. `cancelledBy` ADMIN (the dispatcher did it) → nothing |
| `teacher.access-revoked` | the administrator revoked the teacher's account: his Telegram chat is unlinked and his unused binding codes are deleted (`InactiveTeacherChats.accessRevoked`); the chat is told that it is unlinked and loses the teacher's buttons (§8); messages still queued for it are not sent |
| `generation.completed` | admin chats: SOLVED (hard/soft, top 3 penalties without rewards and zero-weight rules, «Результат уже збережено як чернетку») / FAILED (error) / CANCELLED |
| `schedule.changed`, `timetable.version.published` | cache invalidation (generation counter in Redis) |

## 6. Order documents

`OrderDocxRenderer` reproduces the college form (DOMAIN §8, `seed/orders/*.jpg`): A4 portrait, margins
2/1/1.5/1.5 cm, Liberation Serif (metric twin of Times New Roman); centred bold header «Р О З П О Р Я Д Ж Е Н Н Я №35»
(letter spacing, text stays searchable), title, «На 19 жовтня 2026 р.», «ПОНЕДІЛОК - ЗНАМЕННИК»; table of 8 grid
columns with one header row and merged «За розкладом» / «По заміні»; row types: REPLACEMENT (all cells), CANCELLATION
(merged «Пари не буде»), ADDITIONAL (merged «ДОДАТКОВО»), AS_SCHEDULED (merged «За розкладом»), FINISHED (default
reason «Вичит.»), MERGE_SUBGROUPS (merged «Об'єднання підгруп: Ін.мова (Можаровська) — обидві підгрупи»),
BLOCK/ROOM_CHANGE as given; two subgroups («Харченко О./Михальчук», «304/309») are printed one under
another; then an empty row, the merged «ЗАМІНА АУДИТОРІЙ» row and room changes (one empty row if none); bold notes;
signature «Заступник директора з НР ⇥ Микола ПОЛІЩУК». Rows are printed in core's order. A corrected order prints
like the first version under its own number (the latest stored payload). Amendments print
«ДОПОВНЕННЯ №36» + «до розпорядження №35» (when the main order is known here); drafts «№ ____».

PDF: `soffice --headless --convert-to pdf` with a private profile in the cache dir, one conversion at a time,
timeout 90 s; on timeout the whole process tree is killed (`soffice` is a launcher, the converting `soffice.bin`
is its grandchild and would otherwise keep the profile). PNG (the picture for Telegram and `….png`): PDFBox at 2× (144 DPI), **cropped to the printed
content** — one column range for all pages (the table stays aligned), each page cut to its own ink rows, 12 pt
white margin, blank pages dropped — pages stacked (max 5 pages), then scaled down only if Telegram would refuse
the photo (width + height ≤ 10000 px, ratio ≤ 20). A one-table order is a compact picture instead of an A4 sheet
that Telegram shrinks into unreadable lines; PDF and DOCX stay A4.
Published orders are cached on disk (`DOCUMENTS_CACHE_DIR`, key = order id + payload hash + format); the picture
is rendered once per order no matter how many chats receive it.

## 7. Configuration

| Env | Default | Meaning |
|---|---|---|
| `TELEGRAM_ENABLED` | `false` | the bot is switched on (property `app.telegram.enabled`); off ⇒ no bot, nothing queued for Telegram, binding writes 409 (coursework). core reads the same variable (`app.features.telegram`) |
| `TELEGRAM_BOT_TOKEN` | empty | needed when `TELEGRAM_ENABLED=true`: switched on without it the service does not start (core would show the bot to the web from the switch alone); off, the token is ignored |
| `TELEGRAM_OWNER_CHAT_ID` | empty | test messages; registered as ADMIN_CHAT |
| `TELEGRAM_BOT_USERNAME` | `scheduler_vtfk_bot` | bot username for links |
| `TELEGRAM_MODE` | `POLLING` | `WEBHOOK` + `TELEGRAM_WEBHOOK_URL` + `TELEGRAM_WEBHOOK_SECRET`; WEBHOOK without URL = send-only |
| `TELEGRAM_ACCESS` | `BOUND_ONLY` | `OPEN` for a public bot |
| `SOFFICE_PATH` | empty (host) / `/usr/bin/soffice` (image) | LibreOffice |
| `DOCUMENTS_CACHE_DIR` | `${java.io.tmpdir}/rozklad-notification` | rendered files + LibreOffice profile |
| `DELIVERY_WORKER_ENABLED`, `DELIVERY_GLOBAL_PER_SECOND`, `DELIVERY_GROUP_CHAT_PER_MINUTE` | `true`, 25, 18 | queue |
| `BOT_DIGEST_ENABLED` | `true` | morning digest |
| `app.bot.no-telegram-notice-delay` (property) | `2m` | how long a request of a teacher without Telegram may stay pending before admins are told |
| `app.bot.admin-check-ttl` (property) | `1m` | how long a `getChatMember` answer is reused |
| `app.bot.bind-attempts`, `app.bot.bind-attempts-window` (properties) | `5`, `15m` | wrong binding codes per chat and per user, then codes are not looked up until the window ends |
| `app.bot.code-ttl`, `app.bot.personal-code-ttl` (properties) | `24h`, `15m` | life of binding codes: group chats and subscribers; a teacher's chat and service chats |
| `app.bot.absence-parses-per-minute`, `app.bot.absence-parses-per-day` (properties) | `5`, `20` | free-text absences of one teacher sent to the importer's parser |
| `EVENTS_LISTENER_ENABLED` | `true` | `false` = do not consume the shared queue (manual runs) |
| `PUBLIC_WEB_URL` | `http://localhost:5180` | links in messages (omitted for local hosts — Telegram rejects them; kept in e-mail) |
| `MAIL_HOST`, `MAIL_PORT` | empty, `587` | SMTP server; empty = no e-mail (§4a). Compose stand: `mailpit`, `1025` |
| `MAIL_USERNAME`, `MAIL_PASSWORD` | empty | SMTP AUTH (Google Workspace: service mailbox + app password); empty username = no AUTH |
| `MAIL_STARTTLS`, `MAIL_SSL` | `true`, `false` | STARTTLS required (587) / implicit TLS (465); the server identity is checked |
| `MAIL_FROM`, `MAIL_REPLY_TO` | empty | `From` (required when `MAIL_HOST` is set: the service does not start otherwise), optional `Reply-To` |
| `MAIL_TRUSTED_DOMAINS` | `vtc.vn.ua` | an account address on these domains counts as verified without Google sign-in; empty = Google only |
| `MAIL_ALLOW_REAL_SMTP` | `false` | a development stand (http web URL) may use a real SMTP server only with `true` |
| `MAIL_RECIPIENT_ALLOWLIST` | empty | comma-separated addresses; when set, letters go only to them, the rest FAIL unsent; a development stand needs it for a real SMTP server; empty in production |
| `MAIL_MESSAGE_ID_DOMAIN`, `MAIL_WORKER_ENABLED` | the domain of `MAIL_FROM`, `true` | right part of `Message-ID`; the worker |
| `app.mail.settle-delay`, `app.mail.max-attempts`, `app.mail.max-age`, `app.mail.recipient-per-day` (properties) | `2m`, `6`, `12h`, `60` | §4a |

Only ONE instance may long-poll a token (Telegram answers 409 to a second one); use WEBHOOK for replicas.

## 8. Ризики прив’язки чатів

Що захищає прив’язку і що буде, якщо код потрапить не туди. Кожен пункт перевірено в коді й тестах.

* **Код одноразовий, 8 символів** з 32 (без 0/O/1/I), тобто 2⁴⁰ варіантів (`BindingCodes`). Використаний код
  позначається; два чати з тим самим кодом одночасно не прив’яжуться обидва (рядок блокується).
* **Код чату викладача і службового чату діє 15 хвилин** (`app.bot.personal-code-ttl`), код чату групи й підписника
  24 години (`app.bot.code-ttl`). Код спрацьовує в того, хто першим його застосує, тож QR викладача на проєкторі чи
  в спільному екрані швидко стає марним. Прострочений код відхиляється, через 7 днів рядок видаляється.
* **У базі лише SHA-256 коду.** Сам код бачить тільки той, хто створив його у веб-панелі (`BindingCodesTest`).
* **Коди для чатів груп і службових чатів створює лише ADMIN.** Викладач може створити тільки код свого
  особистого чату; викладача визначає токен, а не тіло запиту (`NotifyApiIT.teacherCreatesOnlyHisOwnCode`).
* **Код діє, лише поки в того, хто його створив, є доступ** (`CodeCreators`). Токен живе ще до 15 хвилин після
  відкликання доступу, код до доби, а прив’язка лишається назавжди. Тому обліковий запис перевіряємо без кешу
  (`GET /api/internal/mail-recipients?accountId=`) і перед видачею коду, і перед прив’язкою: він не вимкнений і не
  відкликаний, а для коду службового чату, чату групи й чату іншого викладача ще й досі ADMIN. Інакше кабінет
  відповідає 403, а бот пише «Цей код більше не діє: у того, хто його створив, змінився доступ…». Якщо core чи `auth`
  не відповідає, бот просить спробувати за кілька хвилин; код не витрачено, хибною спробою це не рахується.
  `binding_code.created_by` зберігає id облікового запису (до 22.12.2026 логін, тож невикористані старі коди треба
  створити знову) (`NotifyApiIT`,
  `BindingTakeoverIT`).
* **Підбір коду обмежено** (`BindingAttempts`, раунд 7): 5 хибних кодів за 15 хвилин на чат і окремо на
  користувача Telegram (анонімного адміністратора рахуємо лише за чатом). Далі коди не перевіряються до кінця
  вікна. Відомому чату бот пише «Забагато невдалих спроб. Спробуйте ще раз через 15 хв.», незнайомому нічого не
  пише, як і на вигаданий код. Лічильники в Redis; без Redis код не перевіряється взагалі (fail closed), у лозі
  помилка. До раунду 7 обмеження не було: при 2⁴⁰ варіантів підбір був нереальним, тепер він ще й обмежений
  (`BindingAttemptsIT`).
* **Що дає код групи, який потрапив не туди:** ще один чат отримуватиме зміни цієї групи після публікації
  розпорядження і зможе дивитися її розклад (`/today`, `/tomorrow`, ранковий розклад, якщо там його ввімкнуть).
  Це ті самі дані, що й так відкриті на сайті. Код спрацьовує один раз: справжній чат групи побачить «Цей код уже
  використано» і попросить новий, а диспетчер видалить зайву прив’язку. Код викладача, надісланий у груповий чат,
  анулюється одразу. Код викладача в чужих руках дав би прохання про заміни цього викладача, тому такий код
  створює лише сам викладач або диспетчер, а нова прив’язка переносить викладача в новий чат. Старий чат одразу
  отримує «Telegram викладача … щойно підключили в іншому чаті… Якщо це зробили не ви, підключіть Telegram знову
  в кабінеті на сайті й повідомте диспетчера», тож тихо перехопити вже підключеного викладача не вийде.
* **Видно, чий Telegram підключено.** Прив’язка викладача зберігає ім’я з профілю Telegram і @username того, хто
  застосував код (`chat_binding.telegram_account`, V8); їх бачать сам викладач (`GET /api/notify/bindings/me`)
  і диспетчер у списку прив’язок. Імена людей з особистих службових чатів, як і раніше, не зберігаються.
  Викладач сам відв’язує свій Telegram (`DELETE /api/notify/bindings/me`), не чекаючи диспетчера
  (`BindingTakeoverIT`).
* **У груповому чаті код службового чату і повторну прив’язку застосовує лише адміністратор чату**
  (`getChatMember`, як для `/rozklad_on`; без відповіді Telegram не прив’язуємо). Будь-хто з учасників може лише
  прив’язати новий, ще не прив’язаний чат до групи. Тип коду перевіряється без його витрати, тож після відмови
  адміністратор застосовує той самий код.
* **Викладач, який звільнився, втрачає чат сам.** Прив’язка належить викладачу з каталогу, а не обліковому
  запису, тому щоранку о 08:10 (`InactiveTeacherChats`; не вночі, бо бот пише про це в чат) чати викладачів звіряються зі списком активних викладачів
  core. Кого в списку немає, перепитуємо поодинці (`GET /api/internal/teachers/{id}`), і відв’язуємо лише того,
  кого core назвав неактивним або не знає (404). Неповний чи недоступний список нікого не відв’язує
  (`InactiveTeacherChatsIT`).
* **Відкликаний доступ відв’язує чат одразу.** Адміністратор натискає «Відкликати доступ» — core надсилає
  `teacher.access-revoked`, і чат викладача та його невикористані коди зникають (`EventsConsumerIT`). «Повернути
  доступ» чат не прив’язує: викладач знову натискає «Підключити Telegram» у кабінеті. Забрана роль чи інший
  обліковий запис у викладача чату не чіпають: він належить викладачу, а не запису.
* **Викладацькі кнопки є лише в прив’язаного чату.** Хоч як зникла прив’язка (кабінет, панель, відкликаний доступ,
  викладач звільнився, Telegram підключили в іншому чаті), бот одразу пише про це в чат, повертає звичайну клавіатуру
  (або прибирає її, якщо чат більше не обслуговується), забирає команди `/mytomorrow` і `/absence`, закриває почату
  форму відсутності й знімає кнопки з запитів без відповіді (`TeacherChatUnlinked` → `TeacherMenu`). Це йде після
  транзакції у фоновому потоці: недоступний Telegram відв’язуванню не заважає, а клавіатура тоді оновиться з наступною
  відповіддю бота (`TeacherMenuIT`).
* **Диспетчер бачить і видаляє прив’язки** (`GET`/`DELETE /api/notify/bindings`, лише ADMIN; id чатів
  замасковано). Якщо бота вилучили з чату, прив’язки цього чату видаляються самі.
* **Бот ігнорує неприв’язані чати** (`TELEGRAM_ACCESS=BOUND_ONLY`, типово): відповідає лише чату власника і
  прив’язаним чатам; незнайомий чат отримає відповідь, лише якщо надішле справжній код. Розсилки йдуть тільки в
  прив’язані чати, і перед кожним надсиланням прив’язку перевіряють ще раз.
* **Хто перемикає ранковий розклад чату групи:** лише адміністратор цього чату (`getChatMember`, кеш 1 хв, тож
  розжалуваний адміністратор зберігає право щонайбільше хвилину) або диспетчер на сторінці Telegram. Заміни після
  публікації вимкнути не можна; їх зупиняє лише диспетчер, коли видаляє прив’язку.

## 9. Decisions

* Own `TelegramApi` port instead of the library's 50-method `TelegramClient`: tests use `FakeTelegramClient`,
  failures are one typed `TelegramApiFailure` (429 `retry_after`, migration, «not modified»), the bot token is
  scrubbed from error messages.
* Immediate replies (`BotReplies`) are synchronous (users wait for them) but use the same token buckets; pushes
  always go through the persistent queue.
* Updates are handled on virtual threads, serially per chat (`PerChatExecutor`) — a wizard never sees its clicks
  out of order, different chats run in parallel.
* Binding codes: stored as SHA-256; one teacher = one TEACHER chat (re-binding moves it); a TEACHER code posted in a
  group chat is burned (everyone there saw it); a wrong-chat code is not spent otherwise.
* Order PNG for photos is referenced (`order-png:<id>`) and rendered at send time from the disk cache instead of
  being copied into every queued row.
* Public documents are served only from orders received in `order.published` — core has no public endpoint with
  the full order, and drafts must never be public.
* Teacher rows of an order are found by name (the payload has no teacher ids per row); see `OrderRows`.
* `GET /api/notify/bot.connected` is true only if `getMe` works **and** updates are received (polls succeed, or the
  webhook is registered).
* Links to the SPA are added only for public hosts (Telegram does not accept `localhost` links).

## 10. Contract clarifications

Recorded in `docs/CHANGELOG-CONTRACTS.md` («Notification», and the dated sections after it).

## 11. How to run and test

```bash
source scripts/env.sh
mvn -q -pl services/notification -am verify          # unit + Testcontainers ITs
```

* Unit (`*Test`): DOCX of order №35 (header, merged cells, every row type, subgroups, notes, signature —
  writes `target/test-output/order-035-2026-10-19.docx`), PNG renderer, retry policy, HTML splitting, dates,
  row selection/teacher matching, texts, command/menu parsing, AI validation and the calendar, the OkHttp
  adapter against a fake Bot API (429, migration, not modified, network, token never in messages),
  `Update` JSON mapping.
* E-mail: `MailTemplatesTest` (every kind: subject, HTML and text, wording and tones, the card, escaping, links,
  footer), `MailAddressesTest`
  (mask, strict parsing, header cleaning, verification policy), `EmailChannelRulesTest` (defaults, preferences,
  retry policy, the development-stand guard, sender checks); `EmailFlowIT` (every hook end to end with
  `FakeMailTransport`: settle and replacement, relevance, settings, unverified/missing address logged without it,
  core down → retry, duplicate event → one letter, SMTP retry and refusal, dispatcher letters, opt-in kinds, the
  security letter), `EmailPreferencesApiIT` (the REST API), `EmailRateGuardIT` (Redis limits), `SmtpMailTransportIT`
  (Mailpit in Docker: multipart/alternative, the inline logo, UTF-8 subject, headers, no header injection, 5xx vs.
  unreachable), `SmtpMailStructureTest` (the MIME tree without a server), `MailPreviewTest` (every kind renders; `-Dmail.preview.dir=<dir>` writes them out for a look in a
  browser).
  Every other IT runs with the channel on as well, so the Telegram path is checked with the e-mail hooks in place.
* Integration (`*IT`, one shared context, Postgres/RabbitMQ/Redis in Docker, `FakeTelegramClient`, fake core/importer,
  PDFBox stand-in for LibreOffice, controllable clock): every private/group/inline flow with exact texts and
  keyboards, the absence wizard (buttons, calendar, AI, core errors), substitution requests (confirm, decline,
  cancel, reminder, update on a new room, reassignment, foreign teacher, 409/outage), order distribution (rows per chat, photo,
  admin summary, idempotency, documents API, no LibreOffice), events through the real broker (duplicate,
  cache invalidation, DLQ), the delivery worker (per-chat order, 429, backoff, max attempts, 403, migration,
  stale/unbound, split, log API, test message), Redis token buckets, REST (codes, bindings, status, webhook),
  morning digest.

Manual run on the host (own database, no polling, not consuming the shared queue):

```bash
docker exec rozklad-postgres-1 psql -U postgres -c "CREATE DATABASE notification_dev OWNER notification"
SERVER_PORT=18084 DB_NAME=notification_dev TELEGRAM_MODE=WEBHOOK EVENTS_LISTENER_ENABLED=false \
  BOT_DIGEST_ENABLED=false TELEGRAM_BOT_TOKEN=… TELEGRAM_OWNER_CHAT_ID=… java -jar services/notification/target/app.jar
curl -X POST -H "Authorization: Bearer $ADMIN_TOKEN" http://localhost:18084/api/notify/test
```

Verified on 08.11.2026 this way against the real infrastructure (Flyway V2–V5 on PostgreSQL 18, Redis,
real access tokens): `getMe` → @scheduler_vtfk_bot, `GET /api/notify/bot` reports the identity, the owner chat
was registered as ADMIN_CHAT, `POST /api/notify/test` delivered exactly one message «Тест: бот Розклад ВТФК
підключено ✅» (status SENT); the bot token does not occur in the log. No polling was started.

Order №35 was rendered by `OrderDocxRendererTest`, converted by LibreOffice 24.2 of the `rozklad/notification`
image and rasterized by `PdfPngRenderer`; the PNG matches the layout of `seed/orders/order-035-2026-10-19.jpg`
(header, merged cells, «ЗАМІНА АУДИТОРІЙ», bold notes, signature) on one A4 page.

## 12. Known gaps

* DTOs of core/importer follow CONTRACTS §1/§3/§4/§5 and ignore unknown fields; `LessonView.original` members
  are read both as refs and as text.
* Teacher rows of an order are matched by name; a row with a surname only and two teachers of that surname
  would go to both.
* Orders longer than 5 pages have no PNG (PDF/DOCX only); such orders are distributed without the picture
  after the worker gives up (logged as FAILED).
* Morning digest and deadline reminders run in every instance; idempotency keys prevent duplicates, but the
  work is repeated.
* Inline mode must be enabled in @BotFather; the bot cannot do it itself.
* docker compose passes `../.env` to the container: an empty `SOFFICE_PATH=` copied from `.env.example`
  overrides the image's `/usr/bin/soffice` and disables PDF/PNG. Leave the key out of `.env` for compose.
* With `TELEGRAM_ENABLED=true` (`dev-stack.sh up --telegram`) and the real token, the stand starts long
  polling — stop any other polling instance (host run, another clone) first.
* The bells footer is the bell profile name stored in core. The repository's reference data says «2 зміни,
  60 хв»; the live bot showed «2 змін», so that profile was renamed in the running database. The bot now agrees
  «N зміна/зміни/змін» when it displays the name; the stored name itself is fixed in the web panel (calendar →
  bell profiles), not by notification.
* «One warning per teacher and date» means a second change of the same teacher on the same date, created after
  the warning, is not announced in Telegram again; the dispatcher sees it as pending in the web panel.
* E-mail: «Generation finished» goes to every dispatcher who keeps it on, not only to whoever
  started the job (the requester is not in `generation.completed`). A job failed by core's watchdog publishes no
  `generation.completed`: no Telegram message and no letter. Import results have no event yet, so there is no
  «import finished» letter. Bounces are not parsed (they reach the `MAIL_FROM` mailbox). A letter is sent at least
  once: a crash between the SMTP call and its record resends it after the lease (2 min). A cancellation letter that finally
  failed is seen only in the letter log.
