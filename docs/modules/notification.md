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
| `bot` | conversation: `UpdateDispatcher` → `PrivateChats` / `GroupChats` / `CallbackRouter` / `InlineQueries`; flows `ScheduleViews`, `MyGroupFlow`, `SearchFlow`, `AbsenceFlow`, `SubstitutionReplyFlow`, `BindingFlow`; `BotReplies` (immediate answers), `DialogStore` (Redis), `ScheduleCards` (day card HTML), `ChatAccess` (who the bot talks to), `ChatAdmins` (is the author a chat admin, `getChatMember` cached 1 min in Redis) |
| `binding` | `ChatBinding`, `BindingCode` (one-time codes, SHA-256 only), `ChatBindings`, `BindingCodes`, `BindingAttempts` (limit on wrong codes, Redis), `BindingCodeRequests`, `InactiveTeacherChats` (nightly offboarding), `web/BindingController` |
| `delivery` | persistent queue `OutboundMessage` (= delivery log), `Outbox` (enqueue, idempotent), `DeliveryWorker` (claim → limit → send → record), `RetryPolicy`, `RedisRateLimiter` (Lua token buckets), `MessageSender`, `TestMessages`, `web/DeliveryController` |
| `events` | `EventsListener` (`notification.q.events`), `EventHandlers` (exactly-once via `processed_event`), `AdminNotices` |
| `events` (platform) | `PlatformEventsListener` (`notification.q.platform`, exactly-once): `journal.entries.changed` opens student digest batches |
| `studentdigest` | `StudentDigests` (queue `student_digest_queue`: 30 min after the last edit or 19:00 for DAILY, quiet hours hold the digest, values read from core at send time, so a corrected grade goes out final and a deleted one not at all; core is asked from the batch start minus `lookback` (2 min), because an event's `occurredAt` is stamped after the cells are written, and `sent_until` skips what was already told), `StudentSubstitutions` (`order.published` rows → `student_substitution_push`, core names the reached students, `STUDENT_SUBSTITUTION` to inbox + own private chat), `StudentDigestRedaction` (digest bodies and Telegram copies redacted after 7 days), `StudentDigestJobs`. Config `app.student-digest.*` (`STUDENT_DIGEST_DEBOUNCE`, `STUDENT_DIGEST_EVENING`, `STUDENT_DIGEST_POLL`) |
| `bot/menu` (student) | `StudentBotViews` + items «📊 Мої оцінки» `/grades`, «🚫 Мої пропуски» `/absences`, «⚙️ Налаштування» `/settings`; «📅 Сьогодні» of a student chat shows his own day. Private student chats only; in a group the bot gives the hint. Before answering, core must still link the binding's account to that student with the account on (`RoutedDeliveryCheck.studentChatRefusal`, the check of routed pushes): a chat left from a corrected link is unbound, a switched-off account is refused |
| `orders` | `OrderDistribution` (order.published), `OrderRows` (rows per group/teacher), `OrderTexts` (compact HTML) |
| `substitution` | `SubstitutionRequests` (core's events: request, notice, edits, admin notices), `SubstitutionReplies` (the teacher's button), `SubstitutionJobs` (deadline reminders, teachers without Telegram, purge), `SubstitutionDeliveries` (last check before sending, `onSent`), `SubstitutionChats` (the messages to edit or retire), `SubstitutionTexts` |
| `documents` | `OrderDocxRenderer` (POI, college layout), `LibreOfficeConverter`, `PdfPngRenderer` (PDFBox), `OrderDocuments` (cache, media for photos), `PublishedOrders`, `DocumentPrerenderer`, `web/DocumentsController` |
| `core` | `CoreClient`/`RestCoreClient`, `ImporterClient`/`RestImporterClient`, `CoreQueries` (Redis read-through cache: meta 30 s, groups/teachers 1 h — an id missing from the cached list reloads it (at most once a minute per catalog, marker `<catalog>:reload`), so a teacher or group created a minute ago gets a binding code; the cached list is replaced only after a successful load, so core being down never empties it; schedules 10 min under a generation counter), error mapping |
| `digest`, `maintenance` | `MorningDigest` (07:30 Mon–Fri), `ScheduledJobs` (one every-minute method: deadlines, then teachers without Telegram; nightly cleanup) |
| `text` | `Html` (escape/split/`toPlain`), `UaDates`, `Plurals`, `WebLinks` |
| `email` | the e-mail channel (§4a): `EmailKind` (kinds and defaults), `EmailNotices` (the only API other packages call: writes an intent), `EmailExpander` (intent → letters: recipients from core, settings, verified address, render, settle), `EmailWorker` (expand, then send: stale/obsolete, rate guard, transport, retry), `EmailRetryPolicy`, `EmailRateGuard` (Redis buckets + daily cap), `EmailRelevance` (port; `substitution.SubstitutionMailRelevance`), `MailTransport` → `SmtpMailTransport` / `DisabledMailTransport`, `MailTexts` + `MailTemplates` (`resources/mail/letter.html`, `letter.txt`), `MailLinks`, `MailHeaders`, `MailAddresses` (mask, parse, verification policy), `EmailRecipients` (core + Redis cache), `EmailPreferences`, `EmailSettings`, `EmailHousekeeping`, `MailChannel`; `web/EmailPreferencesController`, `web/EmailAdminController`; config `MailChannelProperties`, `MailConfig`, `MailSafetyGuard` |
| `shared` | `ChatIds`, `Ids`, `PageResponse`, `TokenBuckets` (the Lua token-bucket script of Telegram and e-mail) |

Tables (Flyway `V1`–`V9`): `chat_binding` (`V8`: `telegram_account`), `binding_code`, `outbound_message`, `published_order`,
`substitution_request` (`V6`: `no_telegram_at`, `admin_warned_at`; `V7`: `mode`, `teacher_answer`, `change_kind`,
`original_discipline_name`, `reason_code`, purpose `SUBSTITUTION_NOTICE`), `substitution_message` (+ `processed_event`
from `V1`). `V9`: `email_notice` (intents), `email_message` (letters = the letter log), `email_preference`.

## 2. REST (CONTRACTS §6)

| Method & path | Access | Notes |
|---|---|---|
| `GET /api/notify/bot` | ADMIN | `{username, link, mode, connected}` **+ `problem`** (Ukrainian reason when not connected) **+ `enabled`** (false while the bot is switched off: `TELEGRAM_ENABLED` or no token; then `connected` is false and `problem` says so). `getMe` is cached for 1 min. |
| `GET /api/notify/bindings` | ADMIN | `[{id, type, chatId (masked «-•••7890»), title, groupId, teacherId, createdAt}]` **+ `groupCode`, `digestEnabled`, `telegramAccount`** (TEACHER: «Ім’я (@nick)» of the account that redeemed the code; `null` for other types and for chats linked before 14.11.2026) |
| `DELETE /api/notify/bindings/{id}` | ADMIN | 204 / 404 |
| `PATCH /api/notify/bindings/{id}` `{digestEnabled}` | ADMIN | **round 7.** 200 `BindingDto`; morning schedule of a GROUP_CHAT or SUBSCRIBER; 422 `digest-not-supported` (TEACHER, ADMIN_CHAT), 404, 400 `errors[digestEnabled]`, 409 `TELEGRAM_DISABLED` (bot off). The web Telegram page shows it as the switch «Ранковий розклад о 7:30». |
| `POST /api/notify/bindings/codes` `{type, groupId?, teacherId?}` | ADMIN; TEACHER only `TEACHER` for himself | 200 `{code, deepLink, expiresAt}` **+ `type`, `label`, `groupLink`, `command`**. Code `K7QX-M2PA` (8 chars, no 0/O/1/I), deep link `https://t.me/scheduler_vtfk_bot?start=K7QXM2PA`; for GROUP_CHAT/ADMIN_CHAT also `?startgroup=` and `/bind K7QX-M2PA`. Errors: 400 `errors[groupId\|teacherId\|type]`, 404 unknown group/teacher, 403 teacher for someone else, 422 `teacher-not-linked`, 503 core down, 409 `TELEGRAM_DISABLED` while the bot is off (checked first). A teacher is resolved from his own token (`GET /api/me` on core), never from the body. |
| `GET /api/notify/bindings/me` | TEACHER, ADMIN with a linked teacher | `{teacherId, teacherName, bound, binding?, botUsername, botLink}`: the caller's own TEACHER binding (with `telegramAccount`); teacher from `GET /api/me` on core; 422 `teacher-not-linked` |
| `DELETE /api/notify/bindings/me` | TEACHER, ADMIN with a linked teacher | 204 (also when nothing is bound): the caller unlinks his own TEACHER chat, for example an account he does not recognise; 422 `teacher-not-linked` |
| `GET /api/notify/deliveries?orderId&status&page&size` | ADMIN | page `{items,page,size,total}` of `{id, orderId, chatId (masked), chatTitle, bindingType, purpose, kind, status QUEUED/RETRYING/SENT/FAILED, attempts, error, createdAt, sentAt, nextAttemptAt}`; newest first; size ≤ 200 |
| `POST /api/notify/test` | ADMIN | sends «Тест: бот Розклад ВТФК підключено ✅» to `TELEGRAM_OWNER_CHAT_ID` right away and returns the delivery (200); 503 `TELEGRAM_DISABLED` bot switched off or no token, 422 no owner chat, 502 Telegram refused |
| `GET /api/documents/orders/{orderId}.{docx\|pdf\|png}` | public | only orders received in `order.published` (PUBLISHED); 404 otherwise; a visitor's order dated before core's `publicHistoryFrom` → 404 `history-not-public` (`PublicHistoryGate`: meta cached 30 s, orders of today and later need none, core unreachable → 503), an ADMIN or TEACHER token opens any (service tokens are visitors here; an invalid or expired token → 401); `ETag`, `Vary: Authorization`, `Cache-Control: public, max-age=300` (staff: `private`); DOCX as attachment, PDF/PNG inline; ASCII file names `rozporiadzhennia-35-2026-10-19.pdf`, `dopovnennia-36-…` |
| `POST /api/documents/orders/render?format=docx\|pdf\|png` body `OrderPayload` | ADMIN | draft preview, `no-store`; 400 `errors[format]` |
| `GET /api/notify/events/dead-letters` | ADMIN | `{queue, count}`: events in `notification.q.events.dlq`; 503 RabbitMQ unreachable (§5) |
| `POST /api/notify/events/dead-letters/replay` | ADMIN | `{replayed}`: moves the messages now in the DLQ back to the consumer, each once (§5) |
| `GET /api/notify/email/me` | TEACHER, ADMIN | the caller's own e-mail settings (§4a): `{channel:{enabled, reason?}, address?, addressStatus: VERIFIED\|UNVERIFIED\|MISSING, verifiedBy?: GOOGLE\|TRUSTED_DOMAIN, enabled, version?, kinds:[{kind, audience, label, description, enabled, defaultEnabled, switchable}]}`; the account is the token's `sub`, teacher kinds for an account linked to a teacher, dispatcher kinds for ADMIN; a kind's `enabled` is the person's choice and stays as it is while the master `enabled` is off (the page shows it greyed out); 503 core down |
| `PUT /api/notify/email/me` `{enabled, kinds?: {KIND: bool}, version?}` | TEACHER, ADMIN | 200 the same DTO; 400 `errors[enabled]`, `errors[kinds.X]` (unknown kind); 422 `email-kind-not-allowed` (another audience's kind, or one that cannot be switched); 409 outdated `version` |
| `POST /api/notify/email/me/test` | TEACHER, ADMIN | 202 `{status: QUEUED}`: a test letter to the caller's own verified address (a dispatcher's links back to `/admin/notifications`); 422 `email-account-inactive` (disabled, revoked or demo account: the worker would drop it) / `email-missing` / `email-not-verified`; 503 `email-disabled`; 429 `email-test-limit` (3 per hour; Redis down → no limit, logged) |
| `GET /api/notify/email/status` | ADMIN | `{enabled, mode: OFF\|DEV_CATCHER\|SMTP, host, port, from, replyTo, tls: STARTTLS\|SSL\|NONE, problem?}` — never the username or password; `problem`: why the channel is off; a refused login or sender (a configuration problem) until the next letter goes out; otherwise the last SMTP failure of the past 15 minutes |
| `GET /api/notify/email/deliveries?status&kind&page&size` | ADMIN | page `{items,page,size,total}` of `{id, kind, to (masked «k•••@vtc.vn.ua»), accountName, subject, status QUEUED/RETRYING/SENT/FAILED/SUPERSEDED, attempts (failed tries that count towards max-attempts; waiting for an SMTP configuration fix does not), error, createdAt, sentAt, nextAttemptAt}`; newest first; size ≤ 200 |
| `POST /api/notify/telegram/webhook` | open | WEBHOOK mode only (404 otherwise); `X-Telegram-Bot-Api-Secret-Token` must match `TELEGRAM_WEBHOOK_SECRET` (403). Both are checked before the body is read; at most 256 KB is read (400 `errors[body]` «Оновлення Telegram завелике.»), so an anonymous client cannot make the service buffer large bodies |

PDF/PNG without LibreOffice: 503 ProblemDetail, title «Конвертер PDF недоступний» (DOCX still works).

## 3. Bot (UI.md §5)

Texts are Ukrainian HTML (`parse_mode=HTML`), every dynamic value escaped, long texts split at
blank lines/lines (≤ 4000 chars), keyboards on the last part.

* **Private chat.** `/start` → greeting + main keyboard «📅 Сьогодні · 📆 Завтра / 👥 Моя група · 🔎 Знайти /
  🔔 Дзвінки · 🔢 Чисельник?», teachers also «🧑‍🏫 Мої пари завтра · 🤒 Відсутність». Buttons and typed words
  («сьогодні», «чисельник») both work; commands `/today /tomorrow /group /find /bells /parity /mytomorrow
  /absence /help /cancel` are registered as the command menu.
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
* **Моя група**: course (inline 1–4) → group → SUBSCRIBER binding; digest on/off button.
* **Знайти**: core's fuzzy search; one hit → card, several → buttons, none → hint. Free text outside a dialog is
  a search too.
* **Дзвінки**: today's slots as plain lines «1 · 08:30–09:30», the current one bold with «◀ зараз»;
  «Зараз 2 пара — до кінця 23 хв» / «Перерва — 3 пара о 11:00»; weekend → Monday; footer = bell profile name
  with the shift count agreed («2 зміни, 60 хв» even if the profile was typed «2 змін»). No `<pre>`: the pair
  number and `HH:mm–HH:mm` have the same width in Telegram's fonts (tabular digits), so the column is straight
  without a monospace block with its «copy» header. **Чисельник?**: «Цього тижня — ЗНАМЕННИК (8-й тиждень)»;
  on a weekend/holiday also «Завтра (пн, 9 листопада) — **чисельник**, 11-й тиждень» (or «Наступний навчальний
  день (…)») from core's `meta.nextStudyDay` — notification computes no parity itself.
* **Absence wizard** (teacher): quick dates (today/next study day) or an inline calendar of study days
  (Mon–Fri, past days and > 90 days ahead disabled, month navigation) → one day or a range → whole day or
  picked pairs (toggle buttons) → reason (hidden from everyone but the dispatcher) → confirm → core
  `POST /api/internal/absences` (source BOT). One message is edited step by step; ⬅️ Назад, ✏️ Змінити,
  ✖️ Скасувати. Free text of a teacher that reads like an absence («не буду», «лікарняний», «відпустка»…) or
  any text inside the wizard goes to importer `POST /api/import/ai/parse-absence`; the result is echoed
  («Я зрозумів так: …» [✅ Так, надіслати] [✏️ Змінити]); the teacher's words are passed as the private comment.
  Unclear/low confidence (< 0.6)/past/far dates/importer down → explanation + date buttons. The parser may call
  the paid text model, so one teacher gets 5 parses a minute and 20 a rolling day (`AbsenceParseQuota`, Redis;
  `app.bot.absence-parses-per-minute`, `app.bot.absence-parses-per-day`); over that, or without Redis, the text
  is not parsed and «✋ Забагато повідомлень поспіль…» offers the date buttons.
* **Substitution notice (NOTIFY, default — DOMAIN §7)**: «📌 Вам поставили заміну», the same details without a
  deadline, «Якщо не можете, натисніть «Не можу» — диспетчер обере інший варіант.», [👍 Добре] [❌ Не можу]
  (same callbacks `sr:c:`/`sr:d:` as a request; core knows the change's mode). Purpose `SUBSTITUTION_NOTICE`;
  the local copy starts CONFIRMED with `mode = NOTIFY` and keeps `teacher_answer`. Not sent for a lesson that is
  already over: an earlier day, or today after the pair's end (`endsAt`, Kyiv time) — a same-day entry for
  accounting gets no live buttons. «Добре» → «👍 Добре, заміну прийнято. Дякуємо!»; «Не можу» before the order → core declines the
  change → «❌ Ви відмовилися від заміни. Диспетчер обере інший варіант.» and `status-changed DECLINED` tells
  admins «❌ Відмова від заміни / {викладач} не може взяти {N} пару {група} у {день}. Оберіть інший варіант на
  сторінці змін.»; «Не можу» after the order → «❗ Ви повідомили, що не можете. … диспетчера повідомлено: він
  внесе доповнення.» and `substitution.teacher-replied` tells admins «❗ Потрібне доповнення до розпорядження …».
  An unanswered notice of a change that became APPLIED is edited to «📄 Заміну внесено до розпорядження.» and keeps
  its buttons, so the teacher can still object. No deadline, no reminders. The race of the button with core's
  event for the same answer is handled like the request (locked row, the answer is recorded once, the second
  writer sees it and does nothing): `SubstitutionFlowIT.*Racing*` covers «Добре», «Не можу» before and after
  publication.
* **Substitution request (CONFIRM)**: date, pair + time, group (+ subgroup), discipline, room, whom to replace,
  deadline, [✅ Підтверджую] [❌ Не можу] → core `POST /api/internal/changes/{id}/reply` → the message is edited to the
  final state (no buttons). 409 → «Цей запит уже неактуальний» (the message keeps a known final state; a
  repeated tap of the answer core already holds gets the same success reply), 403 → «адресовано іншому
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
  (`SubstitutionFlowIT.coresDeadlineReminderAndTheJobRemindOnlyOnce`).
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
  teacher's answer → FAILED «Неактуальне: заміна вже не чекає відповіді.». A message Telegram accepted in the
  window between that check and the record is corrected at once in `onSent` (row lock, so either the event
  handler sees the message or `onSent` sees the new state): another teacher's message becomes «неактуальний»
  and is not remembered, the addressee's shows the current state. Edits go only to the current addressee's
  messages.
* **REPLACE_DISCIPLINE** (request and notice): the line «🔁 Замість «{дисципліна за розкладом}» ({викладач})», plus
  «(взаємна заміна)» when the reason is MUTUAL, replaces «👤 Замість: …»; «📘» names the discipline the teacher
  will teach (the event's `disciplineName`).
* **Teacher without Telegram**: the request cannot be sent; instead of one admin message per change, the
  every-minute job tells admin chats about requests still PENDING (CONFIRM) or notices still unanswered and in
  force (NOTIFY: CONFIRMED or APPLIED, worded «⚠️ {викладач} не підключив Telegram — повідомте про заміну самі»)
  after `app.bot.no-telegram-notice-delay`
  (2 min) — one message per teacher and lesson date listing the pairs (dedup key per teacher, date and chat), so
  core's reminders and further changes of that date add nothing; past dates are skipped silently. A seeded or
  quickly confirmed/published order (CONFIRMED/APPLIED within the delay) causes no message. The pending changes
  are in the web panel (link in the message); the order summary still lists «Без Telegram: …».
* **Group chat**: `/bind CODE` (or `/start CODE` after `?startgroup=`), `/today`, `/tomorrow`, `/status`,
  `/rozklad_on`, `/rozklad_off`, `/help` (the same commands are in the group command menu: «Що отримує цей чат»,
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
  deleted; group → supergroup migration moves bindings.
* **Inline mode**: `@scheduler_vtfk_bot 4КІ1` → cards of the nearest study day and the next one (up to two
  owners), `cache_time` 60 s with `is_personal` (the answer depends on who asks, so Telegram never serves one
  user's cached results to another); an empty answer to an unknown user or while core is down is not cached
  (`cache_time` 0). Needs inline mode switched on in @BotFather (`/setinline`).
* **Morning digest**: 07:30 Mon–Fri (`app.bot.digest-cron`), only when core says `studyDay`, only groups with
  lessons, once per (date, chat); recipients = SUBSCRIBER and GROUP_CHAT bindings with `digestEnabled` (one query).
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
  Immediate bot replies take tokens from the same buckets (wait ≤ 3 s).
* Retries (`RetryPolicy`): 429 → exactly `retry_after`, not counted; 5xx/network/local rendering errors →
  2 s · 2^(n-1) up to 10 min, FAILED after 8 attempts; supergroup migration → binding and message move to the
  new chat id; other 4xx (blocked, chat not found) → FAILED at once; edit «message is not modified» = success.
  Messages older than 24 h are FAILED as stale (no flood of old news after an outage).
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
| `SUBSTITUTION_CHANGED` | teacher | what he reads changed (`confirmation-requested` with other details, `details-changed`): «Нова аудиторія: 214 (була 6)»; only after a letter of that change reached him | on |
| `SUBSTITUTION_CANCELLED` | teacher | `status-changed` CANCELLED, or the change went to another teacher (to the previous one); only after a letter of that change reached him | on |
| `SUBSTITUTION_REMINDER` | teacher | the deadline round (`remindOverdue` or core's re-sent request with the same passed deadline, one key `reminder:{change}:{deadline}:mail`); the dispatcher's «Нагадати» (core's new round: same teacher, still pending, a new deadline) is its own letter per event, so it never takes the key of the later deadline reminder | on |
| `ORDER_TEACHER` | teacher | `order.published`: his rows (the Telegram matching by name) + PDF link. Every teacher of the applied changes is affected (the absent one, the substitute, a cancelled, moved or swapped pair, a new room), so this is how he learns that his own lesson changed | off; **on without bot** |
| `SECURITY_TELEGRAM_RELINKED` | teacher | his Telegram chat was taken over by a newer code (`BindingFlow`); one letter per takeover, also when the same chat later takes over another teacher | always; **not listed without bot** |
| `GENERATION_FINISHED` | dispatchers | `generation.completed`: SOLVED (scores, why it stopped, «Найбільше порушень:» with the top 5 penalties, rewards and rules the run did not count (weight 0, a zero score) excluded; the result is already a draft, so the letter says «Результат уже збережено як чернетку — відкрийте її, перегляньте й опублікуйте в розділі «Розклад»»); hard > 0 is «з конфліктами» with «Чернетку збережено — перегляньте конфлікти в редакторі перед публікацією», as the web panel's «Готово з конфліктами»; CANCELLED with assignments = stopped, best timetable kept (scores and penalties as above), without = nothing kept; FAILED (the reason without a Java class name); `/admin/generation?job=` | on |
| `SUBSTITUTION_DECLINED` | dispatchers | `status-changed` DECLINED | on |
| `SUBSTITUTION_OBJECTION` | dispatchers | `teacher-replied` «Не можу» after the order | on |
| `REQUEST_OVERDUE` | dispatchers | `remindOverdue` (CONFIRM, deadline passed, lesson not over) | on |
| `ABSENCE_REPORTED` | dispatchers | `absence.reported` (never the reason) | off; **on without bot** |
| `ABSENCE_CANCELLED` | dispatchers | `absence.cancelled` by the teacher (`cancelledBy` WEB; the dispatcher's own cancel sends nothing): teacher, dates, pairs, «Скасовано через», then what core did — changes of the absence not yet in a published order were cancelled automatically; *if* any were already in a published order, they stay: check them on the changes page and add an amendment if needed (conditional: the event does not say whether an APPLIED change exists, and usually none does, since a teacher withdraws only a future absence) | off; **on without bot** |
| `TEACHER_UNREACHABLE` | dispatchers | `reportTeachersWithoutTelegram` (one per teacher and date) | off; **not listed without bot** |
| `TEACHER_NO_EMAIL` | dispatchers | **without bot only.** `reportTeachersUnreachableByMail`: a request or notice still waiting `app.bot.no-telegram-notice-delay` after it came or last changed, whose teacher no letter reaches (`MailReach`: no active account, no or an unverified address, or that kind switched off); one letter per teacher and lesson date «Викладач не отримає листа: …» with the reason, the pairs and advice that fits the reason (add an address, ask to switch letters on, invite); each request is checked once (`admin_warned_at`), one given to another teacher or sent as the other kind again after the same delay; core down → nothing marked, retried next minute | on; **listed without bot only** |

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
core `GET /api/internal/mail-recipients?teacherId|accountId|role=ADMIN` (CONTRACTS §4, cached 5 min in Redis),
active people only (enabled, not revoked, not demo), the kind switched on, a **verified** address
(`MailAddresses.verify`: Google sign-in, or a domain of `MAIL_TRUSTED_DOMAINS`); one rendered letter per person in
`email_message` (dedup `{intent}:{account}`). Skipped people are counted and logged by account id
(`no_address`, `unverified`, `opted_out`), never by address. core unreachable → the intent is RETRYING with
backoff; Telegram is not affected. Then it **sends** due letters.

**Anti-noise.** Substitution letters wait `app.mail.settle-delay` (2 min). A newer letter of the same change to the
same person replaces the ones still waiting (SUPERSEDED): a room change within the delay gives one letter of the
first kind with the final room, a cancellation within the delay gives nothing. «Reached him» counts only letters
sent since the last cancellation he got, so a change that went to another teacher and came back, then was cancelled
within the delay, sends no cancellation. The person's settings are checked against the kind the letter is finally
written as: a change folded into a waiting notice follows the notice setting. Right before sending,
`SubstitutionMailRelevance` drops a notice, request or reminder the change no longer needs (answered in Telegram
during the delay, cancelled, reassigned) and a changed letter of a change no longer in force — FAILED «Неактуальне:
…», like Telegram; every substitution letter is dropped once the lesson is over.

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
(`Ticket`: the pair big, time and date, the day track of pairs 1–8 with this one marked, then group, room, discipline,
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

**Retries** (`EmailRetryPolicy`): connection problems, timeouts, 4xx, a 5xx after `DATA` → 30 s · 2^(n-1) up to
30 min, FAILED after 6 attempts; a 5xx refusal of the recipient (`RCPT TO`) or a letter that cannot be built →
FAILED at once; not sent within 12 h → FAILED as stale. A refused login or a refused sender (`MAIL FROM`, e.g. a
relay that does not accept `MAIL_FROM`; logged once a minute as a configuration problem) is something an admin
fixes: the letter waits for the fix with no attempt limit and without spending an attempt (so after the fix it
still has all 6 for ordinary failures), until the 12 h max age. While such a problem stands, `MailChannel` lets one
letter at a time try the server, after 30 s · 2^(n-1) up to 30 min (n = consecutive configuration failures of the
channel); the other letters wait without an SMTP login, so a wrong password costs one failed login per interval,
not one per letter. The first letter that goes out clears the problem. **Limits** (`EmailRateGuard`, Redis, keys
hold a SHA-256 prefix of the address): 2 letters/s overall, 20/hour per address with a burst of 5 (wait, no attempt
spent), 60 sent letters per address and day (only letters that went out count; then FAILED «Перевищено денний
ліміт листів…»); Redis down → letters go without limits (logged). Metrics: `notification.emails{outcome=sent|retry|failed|deferred|stale|obsolete|not_allowed|superseded|
not_needed|no_address|unverified|opted_out|recipients_unavailable}`, gauge `notification.emails.pending`. Retention:
SENT/FAILED/SUPERSEDED letters and finished intents 30 days (nightly housekeeping).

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
| `order.published` | stores the order (only PUBLISHED); each bound group chat of `affectedGroups` gets **only its rows** (compact HTML; a MERGE_SUBGROUPS row reads «👥 2 пара: обидві підгрупи разом — Ін.мова · Можаровська, ауд. 12 / замість …») + the order PNG; each affected teacher with Telegram gets his rows (matched by name: same surname, compatible initials — «Поліщук Л.» ≠ «Поліщук М.»); admin chats get a summary (counts, who has no Telegram) + PNG; schedules cache invalidated; PNG pre-rendered after commit. Group chats are visitors (14.11.2026): an order dated before core's `publicHistoryFrom` (back-filled or amended later; the documents' day rule, `PublicHistoryGate`) skips them, teachers and admin chats still get theirs and the summary says «ℹ️ Чатам груп не надсилалося…»; the window is read before the event's transaction (meta cached 30 s, orders of today and later need none); core unreachable → group chats get it as before (WARN). `OrderDistributionIT` |
| `substitution.confirmation-requested` | request to the teacher's chat (or reminder; «✏️ Заміну змінено» when the details he sees changed); no Telegram → the request is marked, admins are told later once per teacher and date if it is still pending (§3); reassigned change → old message «неактуальний» |
| `substitution.details-changed` | a CONFIRM request already confirmed got a new room: info-only «✏️ Заміну змінено» to the teacher's chat, no buttons, no deadline; the stored request takes the new details, status and answer stay; a copy still pending here is confirmed (§3) |
| `substitution.status-changed` | final states (CONFIRMED/DECLINED/CANCELLED/APPLIED) edit all request messages (an unanswered NOTIFY notice of an APPLIED change keeps its buttons); a late event that would move the copy back is ignored (§3); DECLINED → admin chats «Оберіть інший варіант на сторінці змін.» |
| `substitution.teacher-replied` | NOTIFY answer that kept the status (from Telegram or the cabinet): the notice messages show it; an objection (DECLINE on APPLIED) → admin chats «Потрібне доповнення до розпорядження» |
| `absence.reported` | admin chats: teacher, dates, pairs, source (reason is never in the event) |
| `absence.cancelled` | the teacher withdrew it (`cancelledBy` WEB): admin chats «↩️ Відсутність скасовано» with teacher, dates, pairs, «Скасовано через», what happened to its changes (the same two sentences as the letter) and the changes link; purpose `ABSENCE_ADMIN`, part `absence-cancelled`. `cancelledBy` ADMIN (the dispatcher did it) → nothing |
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
signature «Заступник директора з НР ⇥ Микола ПОЛІЩУК». Rows are printed in core's order. Amendments print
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
  запису, тому щоночі о 03:20 (`InactiveTeacherChats`) чати викладачів звіряються зі списком активних викладачів
  core. Кого в списку немає, перепитуємо поодинці (`GET /api/internal/teachers/{id}`), і відв’язуємо лише того,
  кого core назвав неактивним або не знає (404). Неповний чи недоступний список нікого не відв’язує
  (`InactiveTeacherChatsIT`).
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
* `GET /api/notify/bot.connected` is true only if `getMe` works **and** updates are received.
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

Manual run on the host (own database, no polling, not consuming the shared queue; on the diploma stand the
containers are `rozklad-diploma-<svc>-1`):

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
  once: a crash between the SMTP call and its record resends it after the lease (2 min).

## 13. Diploma (wave 0b): kinds, preferences, router, inbox, conversion

Package `preference`:

- `NotificationKind`: the coursework `EmailKind` values (same names, e-mail defaults kept) plus every diploma kind,
  declared up front so later lanes never edit the enum: `STUDENT_GRADES_DIGEST`, `STUDENT_SUBSTITUTION`,
  `STUDENT_CONTROL_PERIOD`, `STUDENT_DEBT`, `STUDENT_RATING_PUBLISHED`, `STUDENT_WEEKLY`, `CLAIM_SUBMITTED`,
  `CLAIM_DECIDED`, `JOURNAL_REMINDER`, `CURATOR_DAILY`, `CURATOR_THRESHOLD`, `CURATOR_DEBTS`, `DOCUMENT_READY`. Each
  has an audience (TEACHER, CURATOR, ADMIN, STUDENT, ANYONE, SELF), `personal`, `urgent` (ignores quiet hours), a
  `ChannelRule` (NONE, ALWAYS, ON, OFF) per channel INAPP/TELEGRAM/EMAIL and its digest modes (first = default).
  Diploma kinds use INAPP and TELEGRAM, never EMAIL yet. The coursework kinds keep their own flows; their TELEGRAM rule
  only describes what those flows do.
- `NotificationPreference` (`notification_preference`, `V101__notification_preference`): Telegram and e-mail master
  switches, quiet hours (default 22:00–07:30) and only the deviations per kind. It is the single store of e-mail
  settings: `EmailPreferences` is a facade over the EMAIL channel; V101 copied `email_preference` (the old table stays,
  no longer written). `outbound_message` gains `notification_kind`, `account_id` (together, with a `binding_id`) and
  the purpose `NOTIFICATION`.
- `ChannelRouter.decide(Addressee, kind, now)` → `Route` (per channel SEND, DEFER until the end of quiet hours, or
  SKIP with NOT_USED / CHANNEL_OFF / KIND_OFF / NO_CHAT; plus the digest mode). Quiet hours defer only Telegram and only
  non-urgent kinds; the inbox is never deferred.
- `TelegramTargetPolicy` (§5.6 of the diploma roadmap): a message addressed to an account goes only to that person's
  own chat; a personal kind also needs a private chat and never goes to GROUP_CHAT, ADMIN_CHAT or SUBSCRIBER; a
  personal broadcast is refused. The switch over `BindingType` has no default branch, so `BindingType.STUDENT` (1-4a)
  will not compile until it is handled there.
- `RoutedTelegram.enqueue(route, html, dedupKey)` queues the Telegram part; `RoutedDeliveryCheck` re-checks the binding,
  the account (core `mail-recipients`, cached 1 min) and the policy right before sending. A failed check marks the
  message FAILED and logs only kind, masked chat and reason; core unreachable → retry, never an unchecked send.
- API `GET/PUT /api/notify/preferences/me` (CONTRACTS §6): kinds by the token's roles, GET one statement and no core
  call, `version` 0 for defaults and +1 per save, stale → 409 `PREFERENCES_CHANGED`.
- `ChatAllowlist` (`app.telegram.chat-allowlist` = `TELEGRAM_CHAT_ALLOWLIST`; empty = no restriction; a malformed
  entry stops the start): enforced in the delivery worker (FAILED, not retried), `BotReplies.send/edit` and
  `ChatAccess.mayTalkTo` (no conversation, no inline answers).
- Bot: `bot/menu/BotMenuItem` SPI and the `BotMenu` registry (rows per audience, typed text, aliases, commands;
  collisions stop the start). In a group an item's command or exact button text gets only «🔒 Доступно лише в
  особистому чаті з ботом.». `InlineQueries` offers groups, teachers and rooms only, never students.

Package `inbox`: `inbox_item` (`V102__inbox_item`; unique `(account_id, dedup_key)`, keyset page index, partial unread
index). `InboxWriter.write(accountId, kind, title, body, link, dedupKey)` joins the caller's transaction, writes once
per dedup key, accepts only in-app links and cuts long text with «…». `InboxRetention` deletes items older than 90
days at 03:50 Kyiv. `InboxChangedPublisher` sends one `inbox.changed {accountId, unread}` per account and transaction
after commit (count read after the commit; nothing on rollback; a broker failure is logged). Endpoints (CONTRACTS §6):
`GET /api/notify/inbox?cursor&limit`, `GET …/unread-count`, `POST …/{id}/read`, `POST …/read-all`; own items only, a
foreign id is 404. Nothing writes items in production yet: senders route with `ChannelRouter` and call `InboxWriter`
when the INAPP decision is not SKIP.

Package `documents`: `POST /api/internal/documents/convert` (SERVICE_CORE) for core's reports. `OfficeFormat` detects
DOCX/XLSX from the bytes and picks `writer_pdf_Export` / `calc_pdf_Export`; `PdfConverter` is the new SPI that
`LibreOfficeConverter` implements next to `DocxToPdfConverter` (the order path is unchanged); `DocumentConversion`
checks size (20 MB), kind and availability, then returns the PDF or one page PNG (`PdfPngRenderer.renderPage`,
`app.documents.png-scale` 2 = 144 DPI) with `X-Page-Count`; `DocumentsInternalProblems` maps the codes
(`DOCUMENT_TOO_LARGE` 413, `UNSUPPORTED_DOCUMENT` 415, `PAGE_OUT_OF_RANGE` 422 + `pageCount`, `CONVERTER_UNAVAILABLE`
503, `CONVERSION_FAILED` 500). Conversions run one at a time (90 s timeout each); every preview page is its own
conversion, so core caches pages per job. The image adds `libreoffice-calc-nogui`, fontconfig and Carlito/Caladea; a
fontconfig file maps Times New Roman → Liberation Serif, Arial → Liberation Sans, Calibri → Carlito, and the build
fails if `fc-match` disagrees. `LibreOfficeConversionIT` runs only with `SOFFICE_PATH`.

## 14. Diploma (wave 1): student chats

`V100__chat_binding_student` adds `BindingType.STUDENT`: private chats only, a personal 15-minute code, the student's
own group morning schedule allowed and on by default. A student gets a code only for himself through
`POST /api/notify/bindings/me/code` (`/api/notify/bindings/codes` with `type=STUDENT` is 403 for everybody); a code
used in a group chat or in another person's private chat is refused (`RejectReason.OTHER_PERSON`) and, in a group,
revoked. One student, one chat: a new chat replaces the old one, which is told. The chat's title is
`Студент · <group>` (no name stored). The bot greets the student by first name; `/stop` (in the private command menu)
removes the chat's STUDENT and SUBSCRIBER bindings. Routing (ROADMAP §5.6): `TelegramTargetPolicy` lets a personal kind
into a STUDENT chat only for the same account; `RoutedDeliveryCheck` asks core
(`GET /api/internal/notify/students/by-account/{accountId}`, cached 1 min; shared fixture
`testdata/contracts/notify/student-by-account.json`) right before sending whether the student is still linked,
enrolled and active, and retargets the chat after a group transfer. With `TELEGRAM_ENABLED=false` nothing of this is
queued or shown.

## 15. Diploma (wave 3): journal reminders, curator summaries, bindings for core

`V104__journal_reminder_dedupe` (`journal_reminder`, PK `column_id`) keeps one reminder per journal column.
`staff/JournalReminders` polls core every `app.staff-notify.poll-interval` (5 min) for pairs whose bell ended at least
10 minutes ago with no entry (`GET /api/internal/notify/journal/pending`, lookback 6 h); the columns of one teacher,
date and pair make one `JOURNAL_REMINDER` (inbox link `/me/journal/now?columnId=…`, Telegram only to the teacher's own
private chat; a Telegram decision deferred by quiet hours is dropped, the inbox keeps it). On study days at
`app.bot.digest-cron` the teacher gets the morning count «Чекають заповнення: N пар». `staff/CuratorSummaries` sends
`CURATOR_DAILY` at `app.staff-notify.curator-daily-cron` (env `STAFF_CURATOR_DAILY_CRON`, default
`0 30 16 * * MON-FRI`), skipping non-study and empty days, and polls threshold alerts (`alertsOnly=true`) which it tells
after a 10-minute settle period as `CURATOR_THRESHOLD`, or folds into the summary for curators who chose DAILY; told
alerts are acked in core (`POST /api/internal/notify/curator/alerts/ack`). `staff/PrivateRoutes` drops every non-private
chat from these routes on top of `TelegramTargetPolicy`. A confirmed substitution message gets the URL button «Відмітити
присутніх» when `PUBLIC_WEB_URL` is public. Switch `STAFF_NOTIFY_ENABLED`; tuning `STAFF_NOTIFY_POLL`, `STAFF_NOTIFY_GRACE`.

For the curator's access panel core asks `GET /api/internal/bindings/students?groupId&studentId=…` (SERVICE_CORE, at
most 200 ids): the STUDENT bindings of the group or of the listed students (core sends the roster, because a binding's
group can be stale after a transfer). Fixture `testdata/contracts/internal/student-bindings.json`.

