# Contracts — REST and events

All JSON uses camelCase, ISO dates (`2026-10-19`), times `HH:mm`, instants ISO-8601 UTC. IDs are UUID strings.
Errors are RFC 9457 ProblemDetail (`application/problem+json`): `{type,title,status,detail,errors:[{field,message}],conflicts:[Conflict]}`.
Paths below are as seen through the gateway (`http://localhost:8080`). Services expose the same paths.
Shared enums: `Parity = BOTH|NUMERATOR|DENOMINATOR`, `LessonKind = LECTURE|PRACTICE|LAB|SEMINAR|MIXED`,
`ChangeKind`, `ChangeStatus`, `RoomType` as in DOMAIN.md.

Common DTOs
```
Ref           {id, label}                                   // label = short display text
GroupRef      {id, code, course}
TeacherRef    {id, shortName, displayName}
DisciplineRef {id, shortName, name, color}
RoomRef       {id, name, type}
Conflict      {kind: TEACHER|GROUP|ROOM|CAPACITY|ROOM_TYPE|SHIFT|UNAVAILABLE (hard)
                     |WINDOW|BROKEN_DAY|DAY_OVERLOAD|DISCIPLINE_REPEAT|UNWANTED (soft), severity: HARD|SOFT,
               message, lessonIds:[uuid], date?, weekday?, pair}
Page<T>       {items:[T], page, size, total}
```

## 0. Authentication (sign-in service `auth`, contract version 2 of 12.11.2026)

Every protected call carries `Authorization: Bearer <access token>` issued by `auth`
(`docs/modules/auth.md`). What the services rely on:

| Claim | Value |
|---|---|
| `iss` | the one issuer of the environment: `http://localhost:8088/auth` (development), `https://<DOMAIN>/auth` (server) |
| `aud` | contains `rozklad-api` (every resource server checks it) |
| `sub` | the account id (UUID) for people; the client id for services |
| `roles` | flat list of `ADMIN`, `TEACHER`, `STUDENT` (diploma; never together with a staff role), `SERVICE` → authorities `ROLE_<NAME>`; a service token also has its own role: `SERVICE_NOTIFICATION` (`rozklad-notification`), `SERVICE_IMPORTER` (`rozklad-importer`) |
| `preferred_username` | the username (else the e-mail) for people; `service-account-<client_id>` for services; written to the actor columns |

Keys: `<issuer>/oauth2/jwks` (RS256, `kid` in the header). Service tokens: `client_credentials` at
`<auth>/auth/oauth2/token`. The SPA uses `rozklad-web` (code + PKCE, callback `/login/callback`, renewal
in a hidden iframe `/login/silent.html`). Version 2 dropped the old `realm_access.roles` claim and the
deprecated `keycloakUserId` of `GET /api/internal/teachers/{id}` (`docs/CHANGELOG-CONTRACTS.md`).

### 0.1 Own account (`auth`, not the gateway; 17.11.2026)

The SPA calls `auth` directly at `<issuer>/api/account/…` (on the server the same origin under `/auth`) with its
access token; only people tokens (`sub` = account id, `roles` ∋ `ADMIN` or `TEACHER`) pass, service tokens → 403,
no token → 401. A STUDENT token (diploma) gets `403 application/problem+json` `{type: urn:rozklad:auth:student-google-only,
code, detail}`: students sign in with Google only and have no own password. No CSRF (bearer only). The sign-in cookie that comes along (`credentials: 'include'`) only names the
session to keep. CORS only for `AUTH_CORS_ORIGINS` (development), with credentials.

| Endpoint | Answer |
|---|---|
| `GET /auth/api/account/password` | `{status: CHANGEABLE\|NO_PASSWORD\|DEMO, minLength, maxLength, reauthRequired}`: `NO_PASSWORD` = Google sign-in only (the SPA offers «Встановити пароль»), `DEMO` = a shared demo account of the server (kept); `reauthRequired` (added 17.11.2026; `false` unless `NO_PASSWORD`) = this browser's sign-in session does not prove a fresh Google sign-in of this account, so a first password needs the Google re-authentication below; 403 `account-inactive` |
| `POST /auth/api/account/password` `{currentPassword, newPassword}` | 204: the new password is stored and every **other** sign-in session of the account ends (this browser's stays; access tokens live until `exp`). 400 `validation` (a field missing or over 1024 characters), 400 `password-rejected` + `reason` (`too-short` = under `minLength` (8) characters, `too-long`, `missing-letter` / `missing-digit` / `missing-symbol` = no letter of any script / no digit / no character that is neither a letter, a digit nor a space (since 07.12.2026), `same-as-username` / `same-as-email` = contains the username or the e-mail's local part, `too-common` = a common password, its letters only, or only a word of the college or the site, `same-as-current`), 403 `account-inactive` \| `demo-account`, 409 `password-not-set` (use the next endpoint), 422 `current-password-wrong`, 429 `too-many-attempts` |
| `POST /auth/api/account/initial-password` `{newPassword}` (17.11.2026) | The first password of a Google-only account. Besides the token, the request must carry this browser's sign-in cookie (`credentials: 'include'`), whose session is still signed in as the token's account and finished a Google sign-in of that account at most 10 minutes ago (server-side session attributes written by the Google success handler; nothing from the client counts). 204: the password is stored (the account then signs in with Google **and** the password, login = username or e-mail), the proof is used up, every **other** sign-in session ends. 400 `validation` (missing or over 1024 characters), 400 `password-rejected` + `reason`, 403 `reauth-required` (no cookie, a session of another account, no or a stale Google sign-in), 403 `account-inactive` \| `demo-account`, 409 `password-already-set` (use the change endpoint), 429 `too-many-attempts` |

Problems: `type` `urn:rozklad:auth:<code>`, the same `code` as a property, Ukrainian `detail`. A current-password
check counts in the sign-in lockout of the account's identifier and network (`login_attempt.method = PASSWORD_CHANGE`);
so does a first-password attempt (`PASSWORD_SET`; one without a fresh Google sign-in is a failure).

**First sign-in by claim code** (diploma, wave 1, `docs/modules/auth.md`; anonymous, browser only, `Origin` must be a
web origin, else 403 `claim-origin`): `POST /auth/claim/start {code}` → 200 `{studentHint, groupCode, expiresAt}`
(`no-store`; the ticket is kept in this browser's sign-in session for 30 min, and `GET /auth/login` then goes straight to
Google), 400 `claim-malformed`, 404 `claim-not-found`, 410 `claim-gone` + `claimState`, 409 `claim-signed-in`, 429
`claim-throttled` (`Retry-After: 300`); `POST /auth/claim/cancel` → 204. The code travels in the body only (never a URL
or a log). Core issues tickets through `/auth/internal/accounts/claim-tickets` (`rozklad-core`, `accounts.manage`).

**Photos and sessions** (diploma wave 2, `docs/modules/auth.md`; ADMIN, TEACHER and STUDENT with an account-id `sub`,
service tokens 403; the password endpoints above stay staff-only): `GET /auth/api/account/avatar` →
`{hasPhoto, hidden, version, url, updatedAt}`; `PUT …/avatar/visibility {hidden, version}` (the avatar version, 409
`avatar-version-conflict`, 400 `version-required` / `hidden-required`); `DELETE …/avatar`; `GET /auth/api/account/sessions`
→ `{sessions:[{id, current, method: PASSWORD|GOOGLE|null, browser, os, network, signedInAt, lastActiveAt, expiresAt}],
accessTokenTtlSeconds}` (`current` needs the `/auth` cookie); `DELETE …/sessions/{id}` → 204, 404 `session-not-found`,
409 `session-current`; `POST …/sessions/revoke-others` → `{revoked, accessTokenTtlSeconds}`; `GET /auth/api/account/sign-ins?limit`
(1..50, 30 days) → `{items:[{at, method, outcome, network}]}`. The photo itself: `GET /auth/avatars/{accountId}?v&sig`
(permitAll, HMAC-SHA256 over `id:version` with `AVATAR_URL_KEY`; `image/jpeg`, `private, max-age=86400`; any refusal is
an empty 404). Ending a session stops its renewal; an access token already issued works until it expires.
`/internal/accounts` `AccountDto` + `avatarVersion` (null without a photo), `avatarHidden` (additive).

**Google Classroom grant** (diploma wave 3, `docs/modules/auth.md`; TEACHER and ADMIN, a STUDENT gets 403
`classroom-staff-only`): `GET /auth/api/account/google-classroom` → `{state: CONNECTED|NOT_CONNECTED|RECONNECT|UNAVAILABLE,
googleEmail, connectedAt, scopes[], demo}`; `POST …/google-classroom/start {returnTo}` (sign-in cookie) → `{authorizationUrl}`;
`DELETE …/google-classroom` → `{revokedAtGoogle}` (idempotent). Google comes back to `GET /auth/google/classroom/callback`,
which always answers 302 to the SPA with `?classroom=connected|denied|consumer|domain|scopes|expired|unavailable|failed`.
For core only (`sub = rozklad-core` and `SERVICE_CORE`): `POST /auth/internal/google/classroom-token {accountId}` →
`{accessToken, expiresAt}` (never the refresh token); 409 `classroom-not-connected` | `classroom-reconnect`, 503
`google-unavailable` | `classroom-grant-unavailable`, 502 `google-rejected`. Fixtures `testdata/contracts/auth/classroom-token*.json`.
`POST …/sessions/revoke-others` also deletes and revokes the caller's Classroom grant.

**Google re-authentication** (browser navigation, not an API call): `GET /auth/oauth2/authorization/google?reauth_return=<url>`
with `<url>` an absolute address on one of the SPA origins (`AUTH_WEB_ORIGINS`; anything else is ignored and the
sign-in is a plain one). It sends Google `prompt=select_account` and `max_age=0`; after a successful Google sign-in
(the allowlist as always) the browser goes back to `<url>`, after a failed one too. The SPA passes its current page
with `?password=set` and reopens the password dialog there, after a silent token renew: the callback gives the sign-in
session a new id, and an ID token issued before it has a stale `sid` that RP-initiated logout refuses.

## 1. Core — public (no auth)

| Method & path | Response |
|---|---|
| `GET /api/public/meta` | `{collegeName, semester:{id,name,startsOn,endsOn}, today, weekNumber, parity, studyDay:bool, currentPair:{number,startsAt,endsAt,minutesLeft}?, nextPair?, bellProfile:{id,name}, nextStudyDay:{date,weekday,weekNumber,parity}?, publicHistoryFrom, now?, standTime?:true, features:{telegram}}`; `publicHistoryFrom` = today − `changesHistoryDays`, the same for every caller; `features.telegram` = the Telegram bot runs (`TELEGRAM_ENABLED`, false in the coursework: hide every bot UI, e-mail and the cabinet are the channels; a response without `features` comes from an older core that had the bot) |
| `GET /api/public/search?q=&limit=10` | `[{type: GROUP\|TEACHER\|ROOM, id, label, sublabel, url}]` (fuzzy, Latin/Cyrillic tolerant) |
| `GET /api/public/groups` | `[{id, code, course, specialty:{letters,name}, department, shift}]` |
| `GET /api/public/teachers` | `[{id, shortName, displayName, cycleCommission, fullName, firstName}]`; `fullName` («Кренцін Михайло Дмитрович») and `firstName` are `null` unless the setting `showTeacherFullNames` is on and the first name is known |
| `GET /api/public/rooms` | `[{id, name, type, capacity, building, maxParallel}]` |
| `GET /api/public/bells?date=` | `{profile:{id,name}, date, weekday, studyDay, slots:[{pair, startsAt, endsAt}]}` (+ `profiles` list when no date) |
| `GET /api/public/schedule/{group\|teacher\|room}/{id}?from=&to=` | `ScheduleDto` below (max 31 days); visitors: `from` ≥ the Monday of the week of `publicHistoryFrom`, else 404 `history-not-public` |
| `GET /api/public/changes?date=` | `{date, parity, studyDay, weekdayLabel, order:{id,number,publishedAt,imported}?, amendments:[{id,number,publishedAt,imported}], groups:[{group:GroupRef, items:[ChangeView]}], publishedFrom?, publishedUntil?}`; visitors: `date` ≥ `publicHistoryFrom`, else 404 `history-not-public` |
| `GET /api/public/ics/{group\|teacher}/{id}.ics` | `text/calendar` for the semester (published lessons); visitors get it from the Monday of the week of `publicHistoryFrom` |
| `GET /api/public/invites/{token}` | `{valid, status, teacherName, expiresAt, kind: INVITE\|PASSWORD, username?}` (also password links, page `/password/:token`) |
| `POST /api/public/invites/{token}/accept` `{username, password}` | 201 `{username}`; 409 username taken (or not the username of the linked account, which is not named); 410 expired/used/revoked or access revoked (`inviteStatus`); 422 `TEACHER_HAS_ACCOUNT` (an invite, not a password link, for an account that already signs in) \| `INVITE_NOT_FOR_DEMO` \| `INVITE_NOT_FOR_ADMIN` (the linked account has the role ADMIN); 400 `password-rejected` + `reason` as below |

**Public history window** (owner decision 14.11.2026). Visitors see substitutions and orders from
`publicHistoryFrom` (meta) on, every future date included; schedules and ICS, which carry substitutions, by whole
weeks from the Monday of that date's week. A request with a valid token of ADMIN or TEACHER has no limit; so has
the bot's SERVICE_NOTIFICATION on changes, schedules and ICS (the bot limits its other chats itself). Order
documents are the exception: there only ADMIN and TEACHER are staff, and every service token is a visitor (the bot
renders its pictures internally and never fetches them over this endpoint). An invalid or expired token is 401 as on
every path. Refusal: 404 ProblemDetail `{type: "urn:rozklad:problem:history-not-public", title: "Архів недоступний",
detail, code: "HISTORY_NOT_PUBLIC", publicHistoryFrom}`. Changes, schedules, ICS and order documents answer with
`Vary: Authorization`; answers to staff are `private` (changes and schedules `no-cache, private`; a visitor's changes
answer sets no Cache-Control of its own, so Spring Security's `no-store` default applies). The Telegram bot applies the
window to its chats that are not staff's, and bound group chats are visitors: an `order.published` dated before
`publicHistoryFrom` (back-filled or amended later; the documents' day rule) goes to teacher and admin chats only
(core unreachable: as before).

```
ScheduleDto { owner:{type,id,label}, from, to, days:[DayDto] }
DayDto      { date, weekday (1..5), weekdayLabel, parity, studyDay, note?, lessons:[LessonView], practices:[PracticeDto] }
PracticeDto { periodId, title, startsOn, endsOn, supervisors:[TeacherRef], groups:[GroupRef], courses:[int],
              kind:{code, name, color?, effect}, room:RoomRef? }
            # every period of a SUSPEND kind of the day (practice, НС, сесія…; the name is kept): group schedule —
            # the blocks the group is at ([] when a DAY_OFF applies); teacher schedule — the blocks the teacher
            # supervises ([] on a college-wide DAY_OFF); room schedule: []. `kind` is always present (absent only
            # from an older core), `room` is null when none (display only)
LessonView  { id, pair, startsAt, endsAt, discipline:DisciplineRef, teacher:TeacherRef?, room:RoomRef?,
              group:GroupRef, subgroup (0..n), parity: BOTH|NUMERATOR|DENOMINATOR?,
              kind: REGULAR|SUBSTITUTED|CANCELLED|ADDITIONAL|MOVED|ROOM_CHANGED|BLOCK,
              online:bool, original:{discipline?,teacher?,room?,pair?}?, reasonText?, changeId? }
            # parity: of the template row a base-timetable lesson comes from (BOTH = every week; NUMERATOR /
            # DENOMINATOR = «лише по чисельниках / знаменниках»), also when it was cancelled; null for a lesson
            # a change, an additional pair or a block created
ChangeView  { pairLabel, rowType, from:{discipline?,teacher?}, reasonText?, to:{discipline?,teacher?}, room?, subgroupNote?, orderNumber?, previousRoom? }  // ROOM_CHANGE of one change: from = scheduled lesson, previousRoom = its room
```

Personal calendar feed (diploma wave 2, `cabinet`): `GET /api/public/ics/{token}.ics` (permitAll) → `text/calendar`,
the student's own lessons 14 days back to about 11 weeks ahead, cancelled lessons left out, changed ones prefixed
«Зміна:», no grades; `private, max-age=900`, `X-Robots-Tag: noindex`, `Referrer-Policy: no-referrer`. An unknown,
rotated or revoked token or a switched-off account → 404. The token is the only secret of the address: core and nginx
logs mask it.

## 2. Core — admin (role ADMIN)

Catalog (CRUD with `GET list (page, q, filters, sort)`, `GET {id}`, `POST`, `PUT {id}`, `DELETE {id}` → 204 or 409 if referenced):
`/api/admin/departments`, `/specialties`, `/cycle-commissions`, `/teachers` (`+ /{id}/aliases`, `/{id}/disciplines`),
`/disciplines` (`+ /{id}/aliases`), `/buildings`, `/rooms`, `/groups` (`+ /{id}/subgroups`).

Calendar: `/api/admin/semesters` (CRUD, `POST /{id}/activate`), `/api/admin/semesters/{id}/weeks` (GET weeks with parity,
`PUT|DELETE /{weekStart}`: override / clear the override → 204), `/api/admin/bell-profiles` (CRUD incl. slots), `/api/admin/calendar-periods` (CRUD, filter by semester),
`/api/admin/shift-windows` (GET/PUT), `/api/admin/period-kinds` (CRUD, «Види періодів»), `GET /api/admin/group-semesters?semesterId=`.

Period kinds (owner's decision 15.11.2026, option Б). A kind is data: `PeriodKindDto {id, code, name, effect, color?, aliases:[string],
noteTemplate?, builtin, active, position, usage, version}`, `PeriodEffect = DAY_OFF|SUSPEND|ONLINE|INFO` (behaviour comes from the
effect only; priority on overlap DAY_OFF > SUSPEND > ONLINE > INFO; BLOCK is not accepted yet → 400 `effect`). 15 builtin kinds
(К С БЗ НП ВП ПП Т ЗУ НС І Д А ФН Р ВКР) keep their code and are switched off instead of deleted.
| Method & path | Notes |
|---|---|
| `GET /api/admin/period-kinds?active=` · `GET /{id}` | by `position`, then `code`; `usage` = periods of the kind |
| `POST /api/admin/period-kinds` `{code, name, effect, color?, aliases?, noteTemplate?, active?, position?}` | 201 + `Location`; code/alias equal (case ignored) to another kind's code or alias → 409 «Код «НС» уже має вид «…».» |
| `PUT /api/admin/period-kinds/{id}` (+ `version`) | 200; builtin code changed → 400; an effect change of a kind with periods re-checks them like a period edit (409 `conflicts[]` for live changes; 409 plain when switching to/from ONLINE or to a non-SUSPEND effect while a period has a room or supervisors) |
| `PUT /api/admin/period-kinds/{id}?dryRun=true` | 200 `PeriodKindImpactDto {kind, effectChanged, periods, dates, groups:[GroupRef], lessons:{added, removed, updated}, conflicts, blockers:[string], canApply}`; rolled back, no event |
| `DELETE /api/admin/period-kinds/{id}` | 204; 409 builtin or in use |
| `GET /api/admin/group-semesters?semesterId=` | `[{semesterId, group:GroupRef, theoryWeeks?, exams?, source, updatedAt}]` by group code; 400 without `semesterId` |

Load: `/api/admin/load?semesterId&groupId` (CRUD) → `LoadItemDto {id, semesterId, group, discipline, lessonKind, hoursPerWeek,
plannedHours, planSource, splitSubgroups, teachers:[{subgroup, teacher}], requiredRoomType, preferredRoom, controlForm, source, pattern:{whole, half}, streamId?, note?, version}`
(`planSource` AUTO: the system counts `plannedHours` over the group's theory days and recounts it; FIXED: a set number; a
request without `plannedHours` makes the plan AUTO);
`POST /api/admin/load/derive-from-version/{versionId}` → `{versionId, semesterId, created, updated, removed, skipped, items:[LoadItemDto]}` (derived items: TIMETABLE_DERIVED).

Contingent (diploma, `docs/modules/contingent.md`): `/api/admin/students?q&on` (CRUD, `StudentDetailDto {student,
memberships[], funding[], subgroups[]}`), `POST /{id}/memberships {action: ENROLL|TRANSFER|LEAVE|EXPEL|RETURN, groupId?,
date, orderRef?}` (422 codes `STUDENT_ALREADY_STUDYING`, `STUDENT_NOT_STUDYING`, `TRANSFER_SAME_GROUP`,
`MEMBERSHIP_TOO_EARLY`, `MEMBERSHIP_LATER_EXISTS`, `RETURN_WITHOUT_BREAK`, `MEMBERSHIP_OVERLAP`), `POST /{id}/funding
{funding, validFrom}`, `DELETE /{id}/funding/{fundingId}`, `POST /api/admin/students/bulk?dryRun {groupId, enrolledOn,
semesterId?, orderRef?, text}` → `BulkResult` (422 `STUDENT_PASTE_INVALID` + `rows` when the real run has row errors);
`GET/POST /api/admin/groups/{id}/students?on`, `GET/PUT /api/admin/groups/{id}/student-subgroups?semesterId`.
`StudentDto` has `accountId` (nullable, wave 0b). `PUT /api/admin/students/{id}/account {accountId, version}` links an
existing STUDENT account of `auth` → `StudentDetailDto`; 400 missing field or unknown account (`errors[accountId]`),
404 unknown student, 409 `ACCOUNT_IS_STAFF` (ADMIN or TEACHER role) \| `ACCOUNT_LINKED_ELSEWHERE` \| stale `version`,
422 `ACCOUNT_NOT_STUDENT`, 503 `auth` down; linking the same account again changes nothing.
Wave 1 (details: `docs/CHANGELOG-CONTRACTS.md` «Diploma wave 1», `docs/modules/contingent.md`): student accounts
`GET|POST /api/admin/groups/{groupId}/student-accounts[?dryRun]` (states `NONE|GRANTED|SIGNED_IN|DISABLED`, a plan with an
`action` per student) and `POST|DELETE /api/admin/students/{id}/account`; claim codes `GET|POST|DELETE
/api/admin/students/{id}/claim-code` (POST is the only answer that carries the code); roster import
`POST /api/admin/students/import/preview` (multipart `file` or `text`), `POST …/import/apply?dryRun`,
`GET …/import/template.xlsx`.

Curator (diploma, wave 1): `/api/me/curator/groups`, `/api/me/curator/groups/{groupId}/overview|attendance|excuses`,
`/api/me/curator/students/{studentId}/absences` (TEACHER, ADMIN; the group's curator or any ADMIN, anyone else 404),
excuses with `If-Match`; `GET/PUT /api/admin/curator/rules` (ADMIN). Shapes: `docs/CHANGELOG-CONTRACTS.md` «Diploma
wave 1».

Rating (diploma, wave 1, ADMIN): `GET/PUT /api/admin/rating/scheme` `{scheme, conversion, fivePointMax, version, …}`
(409 `RATING_SCHEME_CHANGED`), `GET/PUT /api/admin/rating/coefficients?semesterId&specialtyId&course` (only the listed
rows change; 409 `RATING_COEFFICIENT_CHANGED`).

Reports (diploma, `docs/modules/reports.md`): three families with the same endpoints, `/api/admin/reports` (ADMIN),
`/api/me/reports` (TEACHER, ADMIN; curator and own-teacher scopes) and `/api/student/me/documents` (STUDENT, own
documents only): `GET …/catalog` → `[{kind, title, description, scope: COLLEGE|GROUP|TEACHER|STUDENT, formats:[docx|xlsx|pdf],
params:[{name, type, required, label}], async}]`; `POST …/{kind}?format=docx|xlsx|pdf` body `{groupId?, date?, …}` → a sync
kind **200** file (`Content-Disposition: attachment; filename*=UTF-8''…`, `X-Report-Job-Id`, `Cache-Control: no-store`), an
async kind **202** `JobDto` + `Location`; `GET …/jobs/{id}` → `JobDto {id, kind, title, format, status: PENDING|RUNNING|DONE|FAILED,
fileName, sizeBytes, pageCount, dataRevision, createdAt, finishedAt, expiresAt, error:{code, message}?}`; `GET …/jobs/{id}/file`
(not finished → 409 `REPORT_NOT_READY`; a FAILED job → its problem); `GET …/jobs/{id}/preview.png?page=1` (PNG of one page,
`X-Page-Count`; any format, pages rendered once and cached; past the end → 422 `PAGE_OUT_OF_RANGE` + `pageCount`). Admin only:
`GET/PUT /api/admin/reports/signatories/{kind}` `{kind, version?, signatories:[{title, fullName}]}` (≤ 10; `version: null`
creates; stale → 409 `SIGNATORIES_CHANGED`). Codes: 404 `REPORT_KIND_NOT_FOUND` (unknown or not in this family), 400
`REPORT_FORMAT_NOT_SUPPORTED` and field errors, 403 `REPORT_FORBIDDEN` \| `ACCOUNT_NOT_LINKED_TO_STUDENT`, 404
`REPORT_JOB_NOT_FOUND` (unknown, expired after 7 days, someone else's, another family, access lost), 503
`REPORT_QUEUE_FULL` \| `CONVERTER_UNAVAILABLE` (PDF and preview only; DOCX and XLSX keep working), 502 `CONVERSION_FAILED`,
422 `REPORT_TOO_LARGE`, 500 `REPORT_FAILED`. First kind: `group-roster` (sync; DOCX, XLSX, PDF; params `groupId`, `date`).

AI help (diploma, `docs/modules/assist.md`): `GET/PUT /api/admin/assist/purposes` → `{version, providerMode: LIVE|DEMO|OFF,
purposes:[{purpose, title, enabled, defaultEnabled, studentData, mode, updatedAt?, updatedBy?}]}` in enum order; PUT
`{version, purposes:[{purpose, enabled}]}` (a partial list; the others keep theirs) → the same; stale → 409
`ASSIST_PURPOSES_CHANGED`, a duplicate, unknown or incomplete entry → 400 `errors[]`. The list `version` is the sum of
(row version + 1).

Journal (diploma, `docs/modules/journal.md`): `POST /api/admin/journal/semesters/{id}/gradebooks` → `{semesterId,
gradebooks, sync: SyncSummary}`; `POST /api/admin/journal/gradebooks/{id}/sync` → `SyncSummary {groups,
gradebooksCreated, inserted, relinked, moved, orphaned, deleted}`; marks and labels: `/api/admin/journal/marks|labels`
(college) and `/api/me/journal/marks|labels` (the college's plus the teacher's own; changing a college entry is 403
`JOURNAL_NOT_OWNER`), CRUD with `version` (409 `stale-data`), `DELETE …?version=`; a code or name taken in the
teacher's visible set is 400 on `code` / `name`.

Journal, wave 1f (details and codes: `docs/CHANGELOG-CONTRACTS.md` «Diploma wave 1f»): grade scale per gradebook
(`GradebookSummaryDto.gradeScale`, `GradebookDto.scale`, `PUT /api/me/journal/gradebooks/{id}/grade-scale
{gradeScale|null, version, reason?}`); admin `GET/PUT /api/admin/journal/settings` and
`GET /api/admin/journal/discipline-grade-scales`, `PUT …/{disciplineId}`; column colour `colour` + `colourMeaning`
through the column PUT (colour-only body: `kind`, `version`, `colour`, `colourMeaning`); pair topic
`PUT /api/me/journal/columns/{cid}/log {topic, version|null, reason?}` and `GradebookDto.log[] {columnId, topic,
version, updatedAt, updatedBy}`; group view `GET /api/me/journal/groups/{groupId}/gradebooks?semesterId` (role
`VIEWER`, read only); subgroup write rule (`OTHER_SUBGROUP`, `GradebookDto.writeSubgroups`).

Journal, wave 1 (details: `docs/CHANGELOG-CONTRACTS.md` «Diploma wave 1»): control periods (КП) — builtin period kind,
`GET/PUT /api/me/journal/columns/{cid}/computation`, `GradebookDto.derived/controlPeriods/range`, `?range=all|kp<N>`,
a batch grade in a КП column needs `overrideReason` (`OVERRIDE_REASON_REQUIRED`); `GET /api/me/journal/now[?columnId]`
and `/api/me/journal/today` (roll call); visibility: op and `GradebookEntryDto.commentPublic`, `MarkDto.excused`,
`LabelDto.visibleToStudent`, sources `IMPORT`, `AI_ASSISTED`. `PeriodKindDto.publicNote` (false only for КП: no
public day note, bot or order note).

Journal, wave 2 (details and codes: `docs/CHANGELOG-CONTRACTS.md` «Diploma wave 2»): topic plan
`GET/PUT /api/me/journal/gradebooks/{id}/topic-plan` (`version` = the plan's), `POST …/topic-plan/paste?dryRun` and
`…/topic-plan/import-program?dryRun` (both default to a dry run), `GET …/topic-suggestions`, `POST …/topic-suggestions/accept
{version, columnIds?|until?, reason?}`; the pair log PUT + `planItemId`, `unlinkPlanItem` and `GradebookDto.log[].planItemId`;
`POST /api/admin/import/journal/disciplines/{id}/topic-plan` (ADMIN, SERVICE_IMPORTER). Exports
`GET /api/me/journal/gradebooks/{id}/export.xlsx|.docx|.pdf` (whoever reads the gradebook) and
`GET /api/me/journal/groups/{groupId}/export.xlsx?semesterId` (admin and the curator: all; another teacher: own OWNER
gradebooks; 404 `GRADEBOOKS_NOT_FOUND`); attachments with `ETag`, `If-None-Match` → 304, PDF 503
`CONVERTER_UNAVAILABLE` / 502 `CONVERSION_FAILED`, 422 `EXPORT_TOO_LARGE`. Teacher timesheet
`GET /api/me/reports/timesheet?month=YYYY-MM[&teacherId=]` and the report kind `teacher-timesheet` (XLSX, DOCX, PDF).

Curator, wave 2 (shapes: `docs/CHANGELOG-CONTRACTS.md` «Diploma wave 2»): `GET /api/me/curator/groups/{groupId}/grades|risks?semesterId`
(ETag, 304), `GET /api/me/curator/students/{studentId}?semesterId` (card), notes
`GET|POST /api/me/curator/groups/{groupId}/students/{studentId}/notes`, `PUT|DELETE …/groups/{groupId}/notes/{noteId}`
(`If-Match`; 428 `IF_MATCH_REQUIRED`, 409 `CURATOR_NOTE_CHANGED`; a teacher of the group who is not its curator 403
`CURATOR_NOTES_FORBIDDEN`), group labels `GET|POST /api/me/curator/groups/{groupId}/labels`, `PUT|DELETE …/labels/{labelId}`
(`If-Match`, 409 `CURATOR_LABEL_CHANGED`, 422 `GROUP_LABEL_NO_GRADEBOOKS`), `POST /api/admin/curator/rules/preview` (ADMIN,
nothing saved).

Student cabinet, wave 2 (STUDENT only, the caller's own data through `contingent.CurrentStudent`; another person's
gradebook or column is 404): `GET /api/student/me/grades?semesterId`, `…/grades/{gradebookId}`,
`…/grades/{gradebookId}/columns/{columnId}/explain`, `GET /api/student/me/absences?semesterId` (422 `CABINET_NO_SEMESTER`
without an active semester); `GET /api/student/me/schedule?from&to` (≤ 31 days, default the current week),
`GET /api/student/me/news`, `POST /api/student/me/seen/{schedule|grades|absences}`; `GET|POST|DELETE
/api/student/me/calendar-token` (POST is the only answer with the token; optional `If-Match`, 409 `CALENDAR_TOKEN_CHANGED`).

Wave 3 (shapes, codes and statement budgets: `docs/CHANGELOG-CONTRACTS.md` «Diploma wave 3»; security rows in
`security-matrix/3-*.csv`):
- Finals (`journal.md`): `GET|PUT /api/me/journal/gradebooks/{id}/final-formula`, `GET …/finals`, `POST …/close
  {version, dryRun, confirmWarnings, reason}` (422 `FINALS_CLOSE_BLOCKED` | `FINALS_CLOSE_NEEDS_CONFIRMATION` with a
  `checklist`), `POST …/debts/{debtId}/retake`; ADMIN `GET|PUT /api/admin/journal/final-formula` (the college formula) and
  `POST /api/admin/journal/gradebooks/{id}/reopen` (`If-Match`, `{reason}`). The gradebook read adds `finals[]` and
  `finalsState`; a batch answer adds `warnings[]` (`REPEATED_DIGIT`, `PAIR_CANCELLED`, `STUDENT_ON_LEAVE`). While a statement
  is closed every grade write answers 409 `FINALS_LOCKED`.
- Sheets migration (owner or ADMIN with `reason`): `POST /api/me/journal/gradebooks/{id}/migration/preview` (multipart
  `file`, xlsx/xls/csv ≤ 20 MB), `POST …/migration/apply?dryRun`, `GET …/migration/imports`,
  `POST …/migration/imports/{importId}/undo`; codes `SHEETS_*`.
- Rating extras: ADMIN `GET|PUT /api/admin/rating/extra-types`; STUDENT `GET /api/student/me/rating[?semesterId]` (forecast),
  `POST /api/student/me/rating/simulate`, `GET /api/student/me/rating/extra-types`, `GET|POST /api/student/me/rating/claims`
  (multipart, evidence JPEG/PNG/PDF ≤ 5 MB), `GET …/claims/{id}/evidence`; curator `GET /api/me/curator/claims[?status]`,
  `POST /api/me/curator/claims/{id}/approve|reject` (`If-Match`), `GET …/claims/{id}/evidence`.
- Curator access panel: `GET /api/me/curator/groups/{groupId}/students/access` → `GroupAccessDto`,
  `POST /api/me/curator/students/{studentId}/claim-code` → 201 `IssuedClaimDto` (no-store).
- Reports: `GET /api/me/reports/absences?groupId&from&to` (the group's curator or ADMIN) and its ADMIN mirror
  `/api/admin/reports/absences`; report kinds `group-absences` (XLSX/DOCX/PDF) and `department-absences` (ADMIN, async).
  Journal health: `GET /api/me/reports/reconciliation?semesterId` and ADMIN `GET /api/admin/reports/reconciliation?semesterId&groupId`.
- Search: `GET /api/me/search?q&limit` (TEACHER, ADMIN) and `GET /api/student/search?q&limit` (STUDENT) → `SearchHit[]`
  `{type, id, label, sublabel, hint, url, avatarUrl}`, `limit` per type.
- Homes: `GET /api/me/home` (TEACHER, ADMIN) → `StaffHomeDto`, `GET /api/student/me/home` (STUDENT),
  `GET /api/admin/journal/overview?date` (ADMIN).
- Ask and drafts (TEACHER, ADMIN): `GET /api/assist/query?q` → `InterpretDto`, `POST /api/assist/query/run` (body `QueryDsl`)
  → `ResultDto`, `POST /api/assist/draft {kind, tone, context, groupId?, studentId?, discipline?}` → `DraftDto`.
- Google Classroom (`classroom` module): `GET /api/me/classroom?groupId&semesterId` (rows of the caller's gradebooks;
  ADMIN gets every row), `POST /api/me/classroom/create` → counts `created`, `linked`, `alreadyLinked`, `failed` and a line
  per row (Google's quota or an outage stops the batch with 429/503 and the rows done so far), `POST /api/me/classroom/link`
  (201), `DELETE /api/me/classroom/{gradebookId}` (`If-Match` = the link's version; unlinks only), `GET /api/me/classroom/courses`
  (the teacher's existing courses), `POST /api/me/classroom/send` (→ `{capability, codes, chats}`; no-op until 4-4b), the
  curator's code list `GET /api/me/classroom/export.xlsx|.pdf?groupId&semesterId`; ADMIN `GET /api/admin/classroom?semesterId&groupId`
  (linked classes) and `GET|PUT /api/admin/classroom/settings` (provider override, name template, `providers[{provider,
  ready}]`, `placeholders`, `example`). Wire records: `classroom.internal.ClassroomDtos`.

Timetable:
| Method & path | Notes |
|---|---|
| `GET /api/admin/timetable/versions?semesterId` | list `{id,semesterId,name,status,source,effectiveFrom,publishedAt,publishedBy,generationJobId,notes,createdAt,lessonCount,hardConflicts,softWarnings,metrics}` |
| `POST /api/admin/timetable/versions` `{semesterId,name,copyFromVersionId?}` | 201 draft |
| `GET · DELETE /api/admin/timetable/versions/{id}` | the version (list item shape); DELETE a draft only: 204, else 409 |
| `GET /api/admin/timetable/versions/{id}/lessons?groupId&teacherId&roomId` | `[TemplateLessonDto]` |
| `POST/PUT/DELETE /api/admin/timetable/versions/{id}/lessons[/{lessonId}]` | edit draft; response includes `conflicts` for the touched slot |
| `POST /api/admin/timetable/versions/{id}/lessons/{lessonId}/move` `{weekday,pair,parity,roomId?}` | 200 or 409 `conflicts` (`?dryRun=true` for DnD preview) |
| `GET /api/admin/timetable/versions/{id}/conflicts` | `{hard:[Conflict], soft:[Conflict]}` |
| `GET /api/admin/timetable/versions/{id}/metrics` | `MetricsDto {groupWindows, teacherWindows, brokenDays, latePairs, maxPairsPerDay, perGroup:[{group:GroupRef, windows, brokenDays, latePairs, maxPairsPerDay, onePairDays?, loneSubgroupSlots?}], hardConflicts?, teacherShiftWaits?, studentOnePairDays?, loneSubgroupSlots?, teacherDays?, teacherOnePairDays?, teacherOverloadDays?}` (fields with `?` are additive, genfix: `null` in metrics stored before them; counts per kind of week; `latePairs` = group-days with a «4-та пара зміни», `LatePairs`; `teacherWindows` excludes waits between shifts) |
| `GET /api/admin/timetable/versions/{a}/diff/{b}` | `{added:[..], removed:[..], moved:[{from,to}]}` |
| `POST /api/admin/timetable/versions/{id}/publish` `{effectiveFrom}` | 200 `{materializedLessons, keptLessons, coveredByChanges, conflicts, pendingDecisions}` / 409 conflicts |
`TemplateLessonDto {id, weekday, pair, parity, group:GroupRef, subgroup, discipline, teacher?, room?, lessonKind, loadItemId?, pinned, online, streamId?, version}`;
`PUT …/lessons/{lessonId}` and `POST …/move` accept `version` (the lesson's version the edit is based on): an older one → 409 `stale-data`.

Generation:
| Method & path | Notes |
|---|---|
| `POST /api/admin/generation/jobs` `{semesterId, scope:{groupIds?:[], courses?:[]}, baseVersionId? (absent = the published version), fromScratch? (additive, `true` = no base at all: the scope is built from the load alone, groups outside it stay as published, the job's `baseVersionId` is null; 422 `GENERATION_BASE_VERSION_MISMATCH` together with `baseVersionId`), timeLimitSeconds? (10..600; absent = auto mode: the scheduler stops when the timetable stops getting better, at the latest at its safety cap), weights?:{windows,brokenDays,latePairs,preferences,homeRoom, teacherWindows?,teacherShiftWait?,stability?,subgroupsTogether?,studentOnePairDay?,teacherDays?,teacherOverload?,disciplineTwice?,specialRooms?}}` (each weight 0..1000; the 9 last ones are optional, absent → default, `teacherWindows` → `windows`) | 202 `{jobId}`; 422 `GENERATION_LOAD_EXCEEDS_SLOTS` with `problems:[{kind: GROUP\|TEACHER\|ROOM_TYPE, id, label, requiredPairs, availablePairs, message}]` when the load does not fit the grid (nothing is stored) |
| `GET /api/admin/generation/jobs?semesterId` / `GET /{jobId}` | `{id,status,startedAt,finishedAt,bestScore,progress:[{t,hard,soft}],resultVersionId?,analysis?,metricsBefore?,metricsAfter?,error?}` + additive (genfix) `scope:{groupIds,courses}` (as requested), `groups:[GroupRef]` (resolved, by course and code), `weights` (all 14, normalised), `hardScore?`, `softScore?` (parsed from `bestScore`), `outcome?:{moved, roomChanged, total, perGroup:[{group:GroupRef, moved, total}], roomAssigned?, added?, kept?}` (SOLVED only: units with a base lesson, moved = other weekday, pair or week; additive `roomAssigned` = same slot, the base had no room and got one; `added` = placed free units without a base lesson; `kept` = pinned, stream and out-of-scope lessons the solver did not move; `null` for older jobs), `legacyWeights?` (repair: `true` when the job stored only the five weights of the first schema, so the later rules did not exist for that run; `null` without weights) + additive (auto mode) `timeLimitSeconds` `null` for a job without a limit, `stopRequested` (the dispatcher stopped the running job; it stays RUNNING until the scheduler returns its best timetable), `stopReason?: NO_IMPROVEMENT\|TIME_LIMIT\|SAFETY_CAP\|STOPPED` (why a job with a timetable stopped; `null` for older jobs and jobs without a timetable) + additive (base score) `baseHardScore?`, `baseSoftScore?` (the solver's score of the timetable the run started from, under the run's own rules and weights, before solving: «Було» of the hard violations; `null` for a run from scratch, older jobs and older schedulers) |
| `POST /api/admin/generation/jobs/{jobId}/cancel` | 202 with the job. «Зупинити»: a QUEUED job is CANCELLED at once; a RUNNING one gets `stopRequested: true` and ends SOLVED with `stopReason: STOPPED` and a draft of the best timetable so far (CANCELLED when the scheduler had no complete timetable yet); stopping a stopped or cancelled job again returns it; 409 for a finished job |

Substitutions:
| Method & path | Notes |
|---|---|
| `GET /api/admin/absences?from&to&teacherId` · `GET {id}` (any status) · `POST` `{teacherId,dateFrom,dateTo,pairs?,reasonCategory,comment?}` · `PUT {id}` (+ required `version`) · `DELETE {id}` | |
| `GET /api/admin/absences/{id}/affected` | `[{date, lesson:LessonView, decision:{changeId,status,kind}?, asSubstitute}]` (`asSubstitute`: the absent teacher is the substitute of `decision`) |
| `GET /api/admin/lessons/{lessonId}/options` | `{lesson:LessonView, options:[Option], declined:[{teacher:TeacherRef, at}], past:bool}` — options in server order; may contain any subset of kinds (REPLACE_DISCIPLINE, MERGE_SUBGROUPS, SWAP, CANCEL; never REPLACE_TEACHER or ADDITIONAL) |
| `GET /api/admin/lessons/{lessonId}/teacher-availability?q=` | `[{teacher:TeacherRef, status: FREE\|BUSY\|ABSENT\|UNAVAILABLE\|DECLINED, detail?, relation: GROUP\|SAME_DISCIPLINE\|OTHER, groupDisciplines:[DisciplineRef], notOfferedReason?: ONLY_THIS_DISCIPLINE\|SUBGROUPS_ONLY\|WHOLE_GROUP_ONLY, cohortDisciplineIds:[Uuid]}]`, every active teacher except the lesson's own, ordered by `relation` (GROUP → SAME_DISCIPLINE → OTHER), then FREE first, then alphabetical; `detail` «3 пара, 4КІ2» (BUSY), «14:05» (DECLINED, Kyiv time) or the teacher's other pairs that day (FREE: «Цього дня пар немає», «Сьогодні має 2-гу пару», «Цього дня має 2, 4 і 8 пари»; «Сьогодні» only for today's lesson); `groupDisciplines` what a GROUP teacher teaches the lesson's cohort (else `[]`); `notOfferedReason` only for a FREE GROUP teacher whom the load keeps out of the options (`null` does not promise an option: hours are not checked); `cohortDisciplineIds` the ids of `groupDisciplines`, other than the lesson's own, that keep the cohort rule H2 (whole-group lesson: unsplit; subgroup lesson: split), same order, `[]` for non-GROUP; `q` filters by name (DOMAIN §7) |
| `GET /api/admin/absences/{id}/plan?date=` | `{date, lessons:[{lesson:LessonView, options:[Option], proposedIndex?, declined:[…], past}]}` — proposal per undecided lesson of the absent teacher on `date` (default the absence's first day; outside the absence → 400 `errors[date]`); nothing is created |
| `POST /api/admin/changes` `{kind, date, pairFrom, pairTo?, groupId, subgroup?, originalLessonId?, newDisciplineId?, newTeacherId?, newRoomId?, swapLessonId?, reasonCode, reasonText?, absenceId?}` | 201 `ChangeDto` (status after approval-mode rules) / 409 conflicts. Any pair 1–8 whatever the group's shift; REPLACE_DISCIPLINE without `newRoomId` gets the substitute's usual room when it is free (`new.room`), else none (the lesson's room) — DOMAIN §7. MERGE_SUBGROUPS: `originalLessonId` + `swapLessonId` (the other subgroup's lesson of the same discipline and pair), no `newTeacherId`/`newDisciplineId` |
| `POST /api/admin/changes/batch` `{changes:[CreateChangeRequest]}` (1..50) | 201 `[ChangeDto]` in request order; one transaction: any 400/409 creates nothing; field errors `changes[i].field` |
| `GET /api/admin/changes?date&status` · `GET /{id}` · `PUT /{id}` `{newRoomId?, reasonCode, reasonText?, version}` · `DELETE /{id}` | DELETE → CANCELLED; an APPLIED change → 422 |
| `POST /api/admin/changes/{id}/request-confirmation` · `POST /{id}/confirm` (admin override) | request-confirmation for a pair that is already over → 422 `CHANGE_LESSON_OVER` (DOMAIN §7) |
| `GET /api/admin/dashboard?date` | `{date, parity, absences:n, uncoveredLessons:n, undecidedLessons:n, pending:n, confirmed:n, declined:n, orderDraft:{id,itemCount}?, generation:{status}?, aiSpendToday?, alerts:[...]}` |
`Option {kind, score (position only, deprecated), title, reasons:[string], teacher?, discipline?, room?, swapLesson?, warnings:[string], date?, pair?, band: CLEAN|EASY_CANCEL|CAUTION|LAST, recommended:bool, suggestedRoom?}` (`swapLesson`: moved lesson of a SWAP or the other subgroup's lesson of a MERGE_SUBGROUPS; `date`/`pair` always null now)
`ChangeDto {id, kind, status, date, pairFrom, pairTo, group, subgroup, original:{discipline,teacher,room}, new:{discipline?,teacher?,room?}, reasonCode, reasonText, absenceId?, confirmDeadline?, respondedAt?, orderId?, history:[{at,actor,from,to,comment}], approvalMode: AUTO|CONFIRM|NOTIFY, …, teacherAnswer: CONFIRM|DECLINE|null}` (round 7: `teacherAnswer` is the assigned teacher's answer in the current round; NOTIFY + APPLIED + DECLINE = objection, an amendment is needed; `confirmDeadline` is never later than the start of the first pair, or the end of the last pair while it is going on; a CONFIRM change created for a pair already over comes back CONFIRMED with `approvalMode` AUTO)

Orders:
| Method & path | Notes |
|---|---|
| `GET /api/admin/orders?from&to&q&status` | page of `{id, number, date, kind, status, itemCount, publishedAt, imported}` |
| `GET /api/admin/orders/draft?date=` | builds/refreshes the draft for the date → `OrderDto` |
| `DELETE /api/admin/orders/{id}` | discards a draft → 204 (the changes stay confirmed); deletes an **imported** paper order (`imported: true`) → 204, 409 while it has amendments; an order the system published → 422 `ORDER_ALREADY_PUBLISHED` |
| `GET /api/admin/orders/{id}` | `OrderDto {id, number?, date, kind, parentId?, status, title, weekdayLabel, parityLabel, items:[OrderItemDto], roomChanges:[OrderItemDto], notes:[string], signatoryPosition, signatoryName, subtitle, dateLabel, publishedAt?, publishedBy?, version, imported}` |
| `PUT /api/admin/orders/{id}/notes` `{notes:[string], version}` | edit notes of a draft (stale `version` → 409) |
| `POST /api/admin/orders/{id}/publish` | 200 `OrderDto` (number assigned, changes APPLIED, event `order.published`) |
| `GET /api/admin/orders/numbering?semesterId` · `PUT {semesterId, firstNumber}` | `{semesterId, firstNumber, lastNumber?, nextNumber}`; next = max(last + 1, first); 422 `ORDER_NUMBER_USED` when `firstNumber ≤ last` |
`OrderItemDto {id, groupCode, pairLabel, rowType, fromDiscipline, fromTeacher, reasonText, toDiscipline, toTeacher, roomText, changeId?}`

Accounting: `GET /api/admin/accounting?semesterId&groupId` → `[{group, discipline, plan, fact, remaining, forecast, status, forecastFinishDate?, suggestion?, hoursPerWeek, planSource}]`
(`planSource` AUTO | FIXED | MIXED);
`GET /api/admin/accounting/theory?semesterId&groupId` → `[{group, semesterWeeks, theoryWeeks, numeratorWeeks, denominatorWeeks, studyDays, graphTheoryWeeks?, offPeriods:[{id, kind:{code, name, color, effect}, title, startsOn, endsOn}]}]`
(groups with load, by course and code; weeks off theory are not planned, DOMAIN §9);
`GET /api/admin/accounting/teachers?month=2026-10` → `[{teacher, substitutionsCount, substitutionsHours, missedCount}]`.

Identity & settings: `POST /api/admin/invites {teacherId, email?}` → `{token, url, expiresAt, email?}` (`email`: the teacher's
address, set on his account at once, an account without a password is created if he has none; 409 `EMAIL_TAKEN` |
`EMAIL_FROM_GOOGLE`, 422 `INVITE_NOT_FOR_ADMIN` | `TEACHER_HAS_ACCOUNT` (the account already signs in: use a password link
of «Доступи») | `INVITE_NOT_FOR_DEMO`, 400 `errors[email]`); `GET /api/admin/invites`
(a password link for a STUDENT account, an old link of an account that became a student's, or an invite whose teacher
account has the STUDENT role → 422 `STUDENT_GOOGLE_ONLY`, nothing written);
Access («Доступи», CHANGELOG-CONTRACTS «step 4»): `GET /api/admin/access?q&role&status` → `[AccessDto]`, `POST {email,
displayName?, roles, teacherId?}` → 201, `PATCH /{accountId} {roles?, displayName?, teacherId?, email?}` (`email` sets the
address letters go to; 409 `EMAIL_TAKEN` | `EMAIL_FROM_GOOGLE`, 400 `errors[email]`), `POST /{accountId}/revoke|restore|password-link`,
`DELETE /{accountId}/google`; students never appear in the list (`excludeRole=STUDENT` at `auth` plus a filter in core),
and `PATCH` of a STUDENT account → 422 `STUDENT_ACCOUNT`;
`GET/PUT/DELETE /api/admin/teachers/{id}/account` (`PUT {username}` links an existing account of the sign-in service → `{teacherId,
teacherName, linked, userId, username, enabled}`; 422 `ACCOUNT_NOT_FOUND`/`ACCOUNT_DISABLED`, 409 taken, 503; `DELETE` → 204);
`GET/PUT /api/admin/settings` → `{approvalMode: NOTIFY (default)|CONFIRM|AUTO, confirmTimeoutMinutes, signatoryPosition, signatoryName, collegeName, hoursPerPair, showTeacherFullNames, changesHistoryDays, activeBellProfileId, teacherMaxPairsPerDay, fridayMaxPairs, version}` (PUT needs the `version` of GET, stale → 409; `changesHistoryDays` 0..365, default 7, days of substitution history visitors see; a PUT without it keeps the stored value; `teacherMaxPairsPerDay` 1..8, default 4, the generator's soft daily limit of a teacher, kept the same way; `fridayMaxPairs` 1..8, default 3, the most pairs a group has on Friday, a hard rule of the generator (owner, 15.11.2026), kept the same way).

Import apply (role ADMIN or SERVICE_IMPORTER): `POST /api/admin/import/catalog` `{departments, specialties, teachers, disciplines, rooms, groups, aliases}`
(upsert by natural keys: group code, teacher shortName, discipline shortName, room name) → `{created, updated, ids:{...}}`;
`POST /api/admin/import/timetable` `{semesterId, name, lessons:[{weekday,pair,parity,groupCode,subgroup,disciplineShortName,teacherShortName?,roomName?,online}]}` → draft version id;
`POST /api/admin/import/load` `{semesterId, items:[...]}` (absent fields keep stored values; absent `splitSubgroups` updates the one item of group × discipline × lesson kind whatever its split, 400 `items[i].splitSubgroups` when both a whole-group and a split item exist); `POST /api/admin/import/changes` `{date, items:[...], replace?}` (historic orders, stored as `imported`; `replace` corrects an earlier import);
`POST /api/admin/import/calendar-periods[?dryRun=true]` `{academicYear, periods:[{sourceKey, kindCode, title, startsOn, endsOn, scope, groupCodes?, courses?, roomName?, studyMode?, orderNote?}], groupSemesters:[{groupCode, semesterNumber, theoryWeeks?, exams?}]}`
(the academic calendar: items split over the semesters of the year — key `sourceKey` or `sourceKey|S<n>`; upsert by key of `IMPORT` rows only, `IMPORT` rows of the year the request lacks are deleted, `MANUAL` rows are reported, never touched: those with a key the request produces in `manual`, the others of the same effect that share a group and dates with an item in `manualOverlaps` (hand-made rows, and edited imported rows whose key the file no longer produces); one calendar re-check, live-change clash → 409 `conflicts[]`, in a dry run listed with `canApply: false` and rolled back)
→ `{dryRun, academicYear, canApply, created, updated, unchanged, deleted, skippedManual, periods:[{sourceKey, storedKey, action: CREATE|UPDATE|UNCHANGED|DELETE|SKIP_MANUAL, periodId?, semesterId, kindCode, startsOn, endsOn, groupCodes}], manual:[{storedKey, periodId, title, differs}], manualOverlaps:[{periodId, kindCode, title, startsOn, endsOn, groupCodes, sourceKey}], outOfSemester:[{sourceKey, kindCode, startsOn, endsOn, groupCodes, kept:[{storedKey, semesterId, startsOn, endsOn}]}], groupSemesters:{created, updated, unchanged, skipped:[{groupCode, semesterNumber, reason}]}, conflicts, lessons:{added, removed, updated}}`.
`POST /api/admin/import/timetable` honours `Idempotency-Key`. Dates in requests: years 2000–2100.

SSE: `GET /api/events/stream` (ADMIN, TEACHER, STUDENT) → events `change.updated`, `absence.created`, `absence.updated`,
`generation.progress`, `generation.completed`, `order.published`, `schedule.changed`, `ping` (every 25 s). Data = JSON
of the related DTO; both absence events carry `AbsenceDto.Summary` without reason or comment.
Diploma event names (core `SseEventTypes`, web `ServerEventMap`): `inbox.changed {unread}` (since wave 0b, to the
addressed account only, relayed from notification), `documents.ready {jobId}` (since wave 0b, to the requester of a
report job when it is DONE or FAILED); `journal.changed {gradebookId, revision, reason?}` (wave 1) after a committed
journal write to every reader of the gradebook (owners, fresh substitutes, the curator, VIEWERs), the author's other tabs
included; ids and a number only.
The server ends a stream when the access token it was opened with expires (at most 30 min); the client
reconnects with a fresh token. Staff (an account with ADMIN or TEACHER) and students have separate pools:
429 (`too-many-requests`) above 10 streams of one staff account or 3 of one student, 503 (`service-unavailable`)
when the pool is full (1000 staff streams, 1000 student streams), both with `Retry-After: 30`. Students never
take the streams of the dispatcher and the teachers.
Optional header `X-Tab-Id` (UUID, kept in the tab's `sessionStorage`): a new stream of the same account and tab
replaces the open one, which gets `stream.replaced` (`{}`) and ends; the replaced stream does not count towards
the per-account cap. On `stream.replaced` the client takes a new tab id (a duplicated tab copies `sessionStorage`).

## 3. Core — teacher (role TEACHER, or ADMIN with a linked teacher)

`GET /api/me` (TEACHER, ADMIN, STUDENT) → `{userId, username, roles, teacher:{id,shortName,displayName}?, extensions?}`;
`extensions` is an object filled by diploma modules (`identity.UserProfileContributor`) and is omitted when empty, so
the coursework JSON is unchanged. `student` (wave 0b, STUDENT accounts linked to a student only):
`{id, groupId?, groupCode?, subgroups:[{disciplineId?, number}]}` for today: `groupId`/`groupCode` are `null` when the
student studies in no group today (before enrolment, academic leave, expelled); `subgroups` are today's assignments in the
semester that contains today, the default one (`disciplineId: null`) first. One SQL statement; the whole `/api/me` of a
student is at most 3. `curatedGroups` `[{id, code}]` (wave 1): the active groups a teacher-linked account curates; absent
otherwise. Everything else under `/api/me/**` stays TEACHER and ADMIN only; the student's own data lives under
`/api/student/**` (STUDENT only). Server code resolves the caller's student with `contingent.CurrentStudent`: no caller
→ 401, a non-student or an unlinked STUDENT account → 403 `ACCOUNT_NOT_LINKED_TO_STUDENT`.

`GET /api/capabilities` (TEACHER, ADMIN, STUDENT; `Cache-Control: no-store`) → `{ai:{mode: LIVE|DEMO|OFF, purposes:
{STUDENT_LIST_LAYOUT: LIVE|DEMO|OFF, …all 8}}}`: `ai.mode` is the importer's provider (OFF while the importer cannot be
asked; cached 60 s, 15 s after a failure), a purpose is OFF when switched off. Errors of AI help (any assist caller): 503
`AI_DISABLED` \| `AI_UNAVAILABLE`, 429 `AI_BUDGET_EXCEEDED`, 422 `AI_PAYLOAD_REJECTED`, 502 `AI_ANSWER_INVALID`.

`GET /api/me/schedule?from&to` → `ScheduleDto`; `GET/POST /api/me/absences`, `DELETE /api/me/absences/{id}` (own only, future only;
a report starts today to 90 days ahead and at most 10 reports per teacher in 24 hours: 422 `ABSENCE_TOO_FAR`, `ABSENCE_LIMIT`;
an inactive teacher reports nothing himself: 422 `TEACHER_INACTIVE`);
`GET /api/me/changes?status` → changes where I am the new teacher; `POST /api/me/changes/{id}/confirm|decline` `{comment?}`;
`GET/PUT /api/me/preferences?semesterId` → `[{weekday,pair,kind,note}]`. `GET /api/me/template?semesterId` → `[TemplateLessonDto]`: the teacher's own lessons of the semester's published version (empty without one), for «мої пари» in the wishes grid.

## 4. Core — internal (service roles, client credentials)

Per service account: `changes/{id}/reply`, `absences`, `teachers/{id}` and `mail-recipients` → SERVICE_NOTIFICATION (the notification service: e-mail and, when enabled, the bot);
`catalog/snapshot` → SERVICE_IMPORTER; `/api/internal/notify/**` (diploma internals for notification, e.g. wave 1
`GET /api/internal/notify/students/by-account/{accountId}` → `{studentId, accountId, firstName, groupId, groupCode,
enrolled, accountActive}`, 404 when no student is linked; fixture `testdata/contracts/notify/student-by-account.json`;
wave 2 `GET …/students/{studentId}/digest?since=<instant>[&gradebookId=…]` (≤ 35 days back), `…/students/{studentId}/bot-summary`
and `…/substitutions/{changeId}/students`, fixtures `student-digest.json`, `student-bot-summary.json`,
`substitution-students.json` in the same folder, read by core's and notification's tests; wave 3
`GET …/journal/pending?since=<instant>` (≤ 8 days back), `GET …/curator/digests?date&alertsOnly` (today−7..today) and
`POST …/curator/alerts/ack {ids}` (1..500, idempotent), fixtures `journal-pending.json`, `curator-digests.json`,
`curator-alerts-ack.json`) →
SERVICE_NOTIFICATION; any other `/api/internal/**` → 403. The plain SERVICE role and core's own SERVICE_CORE open
none of them.


`POST /api/internal/changes/{id}/reply` `{teacherId, decision: CONFIRM|DECLINE, comment?}` → `ChangeDto` (403 if teacher mismatch; CONFIRM requests: 409 if not pending; NOTIFY changes (DOMAIN §7): CONFIRM keeps the status, DECLINE declines a CONFIRMED change or records an objection to an APPLIED one, the same answer again → 200 unchanged, another answer once declined/objected or a cancelled change → 409; a DECLINE that would change the state once the change's pairs are over → 422 `CHANGE_LESSON_OVER` «Пара вже минула — відмовитися вже не можна.», in both modes; CONFIRM stays allowed); the same rules for `POST /api/me/changes/{id}/confirm|decline`;
`POST /api/internal/absences` `{teacherId, dateFrom, dateTo, pairs?, reasonCategory, comment?, source:"BOT"}` → 201;
`GET /api/internal/catalog/snapshot` → `{groups:[{id,code,course,subgroups}], teachers:[{id,shortName,displayName,lastName,aliases}], disciplines:[{id,shortName,name,aliases}], rooms:[{id,name,type}], specialties:[...], semesters:[...], periodKinds:[{id, code, name, effect, color, aliases, noteTemplate, active}]}` (`periodKinds`: every kind, inactive ones too);
`GET /api/internal/teachers/{id}` → `{id, lastName, firstName, middleName, shortName, displayName, cycleCommission, active, accountId, linked}` (`accountId` = `sub` of the account's tokens);
`GET /api/internal/mail-recipients?teacherId={uuid}` | `?accountId={uuid}` | `?role=ADMIN` (exactly one; other roles → 400) → `[{accountId, teacherId?, displayName, username?, email?, googleLinked, roles[], enabled, revoked, demo}]`: the people accounts of `auth` an e-mail would reach (`email` = the sign-in address, lower case, `null` for accounts created by invite; `googleLinked` = Google confirmed it). Facts only: disabled, revoked and demo accounts are listed, the mail channel decides. An unknown teacher or account, a teacher without an account and an account `auth` lost → `[]`; `auth` down → 503 `identity-unavailable`.

## 5. Importer (role ADMIN; `ai/parse-absence` also SERVICE)

`/api/import/ai/assist/**` is core's AI help (diploma, wave 0b): SERVICE_CORE only, hidden from outside by the
gateway and Caddy (404).

```
POST /api/import/ai/assist/{PURPOSE}   PURPOSE = STUDENT_LIST_LAYOUT | PROGRAM_TOPICS | SHEETS_COLUMN_ALIGN | NL_QUERY |
                                                 REPORT_INTENT | GROUP_SUMMARY | TEXT_DRAFT | PED_COUNCIL_NARRATIVE
  {"input": <masked JSON>, "guard": {"salt": "<base64url>", "hashes": ["<32 lower hex>", …], "allowlist": ["[S1]", …]}}
  200 {purpose, output, mode: LIVE|DEMO, provider: anthropic|demo|fake, model, inputTokens, outputTokens, costUsd}
  404 AI_PURPOSE_UNKNOWN · 400 validation · 422 AI_PAYLOAD_REJECTED + reasons[ROSTER_NAME|EMAIL|PHONE|DIGITS|NAME_TRIPLE|
  INITIALS|TOO_LARGE] (never the text) · 429 AI_BUDGET_EXCEEDED (money budget or the purpose's daily cap) ·
  502 AI_ANSWER_INVALID · 503 AI_DISABLED | AI_UNAVAILABLE
GET /api/import/ai/assist/status → {mode: LIVE|DEMO|OFF, provider: anthropic|demo|fake|disabled}
```

`hash` = hex of the first 16 bytes of SHA-256(UTF-8(`salt + ":" + word`)), `word` in the normal form (NFC, Ukrainian
lower case, every apostrophe as `'`, Latin look-alikes as Cyrillic inside a mixed-script word); the guard scans only
`input`, and only `[UPPER_CASE]` allowlist entries count, so a name can never be allowlisted. Checks run in the order
purpose → size (≤ 200 000 chars) → guard → provider → daily cap → money budget → call → schema, so a rejected payload
costs nothing and records no usage.

| Method & path | Notes |
|---|---|
| `POST /api/import/jobs` multipart `file`, `kind` (TIMETABLE_XLSX\|DISCIPLINE_PROGRAM\|CURRICULUM\|ORDER_DOCUMENT\|ACADEMIC_CALENDAR_XLSX), `semesterId?`, `options?` (json) | 202 `ImportJobDto`; 413 `payload-too-large` also when a ZIP package (XLSX, DOCX) unpacks to more than 100 MB or uses ZIP64 sizes |
| `GET /api/import/jobs?kind&status` · `GET /api/import/jobs/{id}` | `ImportJobDto {id, kind, fileName, status: UPLOADED\|PARSING\|NEEDS_REVIEW\|READY\|APPLYING\|APPLIED\|FAILED, createdAt, summary:{recognized, unknown, conflicts, warnings, nothingToApply?}, report:[ReportRow], draft:json, ai:{model, inputTokens, outputTokens, costUsd}?, options?, mappings?, result?, canApply, version?, error?}` (lists omit draft, options, mappings, result) |
| `PUT /api/import/jobs/{id}/mappings` `{mappings:[{type: TEACHER\|DISCIPLINE\|GROUP\|ROOM, raw, targetId? , createNew?:{...}, addAlias:bool}]}` | re-normalizes, returns job |
| `PUT /api/import/jobs/{id}/draft` (ORDER_DOCUMENT) `{version, number, kind, date, …, rows:[…], notes, …}` | reviewed rows replace the draft; AI-read orders cannot be applied before this |
| `PUT /api/import/jobs/{id}/options` `{version, options:{groupCodes?, hoursPerWeek?, versionName?, …}}` | new application parameters (same validation as upload; `sheet`/`semesterNumber` cannot change), report rebuilt, returns job |
| `POST /api/import/jobs/{id}/apply` | 202 → APPLIED with core result ids |
| `POST /api/import/ai/parse-absence` `{text, teacherId?, today}` | `{dateFrom, dateTo, pairs?, reasonCategory, confidence, clarification?}` |
| `GET /api/import/ai/usage` | `{today:{calls, inputTokens, outputTokens, costUsd}, dailyBudgetUsd, remainingUsd, model:{text,vision}, enabled}` + additive (wave 0b) `mode: LIVE\|DEMO\|OFF`, `provider`, `purposes:[{purpose, provider, calls, inputTokens, outputTokens, costUsd}]` (today, Kyiv day) |
`ReportRow {severity: OK|INFO|WARN|ERROR, type, raw?, matched?:{id,label,score}, suggestions:[{id,label,score}], location?, message, mappable?}`
(`raw` and `location` are absent on rows without a value or place: import options, the calendar's «Буде створено…»
summary, a program's AI warnings; additive `mappable: false` marks a TEACHER/DISCIPLINE/GROUP/ROOM remark of parsing or
readiness that is not a draft entity, so it takes no `mappings[]` decision; additive `summary.nothingToApply: true`
when core's last dry-run of an academic calendar finds nothing to change, also in the job list.)
(`type` adds `PERIOD_KIND`, `PERIOD` for ACADEMIC_CALENDAR_XLSX; a code of a kind with effect ONLINE is a blocking ERROR `PERIOD_KIND`
until skipped, because the file has no study mode.) ACADEMIC_CALENDAR_XLSX (графік освітнього процесу): XLSX only,
`semesterId` ignored; options `{sheet?, academicYear?, skipCodes?, skipGroups?, titles?, rooms?}` (defaults: НС «Основи національного
спротиву», room «401»); draft `{academicYear, sheet, groups, codes, legend, periods, groupSemesters, check}` (`check` = core's last dry
run); one apply step `calendar` → `POST /api/admin/import/calendar-periods` with `Idempotency-Key: import-job:<id>:calendar`
(re-sendable; 409 `conflicts[]` → back to NEEDS_REVIEW). Details: `docs/modules/importer.md`.

## 6. Notification (role ADMIN unless stated)

Diploma access: STUDENT may call `/api/notify/bindings/me/**`, `/api/notify/preferences/me` and
`/api/notify/inbox/**` (wave 1: a student binds and unlinks only his own private chat; a STUDENT account core links to
no student → 422 `student-not-linked`). `/api/internal/**` of notification (documents, binding counts) is SERVICE_CORE only.
Wave 3: `GET /api/internal/bindings/students?groupId&studentId=…` (≤ 200 ids, else 400) → the STUDENT Telegram bindings
of a group or of the listed students, for the curator's access panel (fixture `testdata/contracts/internal/student-bindings.json`).

Notification preferences (wave 0b, ADMIN, TEACHER, STUDENT; own settings):
`GET /api/notify/preferences/me` → `PreferencesDto {version, channels:[{channel: INAPP|TELEGRAM|EMAIL, available, enabled,
switchable}], quietHours:{enabled, from "HH:mm", to}, kinds:[{kind, audience, label, description, personal, urgent,
channels:[{channel, enabled, defaultEnabled, switchable}], digestModes:[IMMEDIATE|DAILY|WEEKLY], digestMode,
defaultDigestMode}]}`; kinds are listed by the token's roles; one SQL statement, no call to core. `version` is 0 for the
defaults and grows by one per save. `PUT` `{version (required), telegramEnabled?, emailEnabled?, quietHours?, kinds?:
{KIND: {channels?: {CHANNEL: bool}, digestMode?}}}` (unmentioned values keep their state) → the same DTO; stale → 409
`PREFERENCES_CHANGED`; 400 field errors (`version`, `kinds.X`, `kinds.X.channels.Y`, `kinds.X.digestMode`,
`quietHours.from|to`); 422 `KIND_NOT_ALLOWED` \| `CHANNEL_NOT_SWITCHABLE` \| `DIGEST_MODE_NOT_SUPPORTED`. The e-mail page
(`/api/notify/email/me`) keeps its contract and edits the EMAIL channel of the same settings (its `version` is the raw
row version, `null` before the first save).

Document conversion for core (wave 0b, SERVICE_CORE only): `POST /api/internal/documents/convert?format=pdf|png&page=1`,
multipart part `file` (DOCX or XLSX, detected from the bytes, ≤ 20 MB) → `application/pdf` or `image/png` of one page
(144 DPI), headers `X-Page-Count`, `Cache-Control: no-store`. Errors with `code`: 413 `DOCUMENT_TOO_LARGE`, 415
`UNSUPPORTED_DOCUMENT`, 422 `PAGE_OUT_OF_RANGE` + `pageCount`, 503 `CONVERTER_UNAVAILABLE` (no LibreOffice), 500
`CONVERSION_FAILED` (error, 90 s timeout, or the single LibreOffice slot busy too long), 400 bad `format`/`page`/empty file.

| Method & path | Notes |
|---|---|
| `GET /api/notify/bot` | `{username, link, mode: POLLING\|WEBHOOK, connected}` (+ `problem`, `enabled`: false while the bot is switched off, `TELEGRAM_ENABLED`) |
| `GET /api/notify/bindings` · `DELETE /api/notify/bindings/{id}` | `[{id, type: GROUP_CHAT\|TEACHER\|ADMIN_CHAT\|SUBSCRIBER\|STUDENT, chatId(masked), title, groupId?, teacherId?, createdAt}]` (+ `groupCode`, `digestEnabled`, `telegramAccount`, `studentId` for STUDENT chats) |
| `PATCH /api/notify/bindings/{id}` `{digestEnabled}` (round 7) | 200 `BindingDto`; morning schedule at 07:30 for GROUP_CHAT/SUBSCRIBER/STUDENT only, else 422 `digest-not-supported`; 404 unknown; 400 `errors[digestEnabled]`; 409 `TELEGRAM_DISABLED` while the bot is off |
| `POST /api/notify/bindings/codes` `{type, groupId?, teacherId?}` (ADMIN; TEACHER may create own TEACHER code) | `{code, deepLink, expiresAt}`; TEACHER and ADMIN_CHAT codes expire in 15 min, others in 24 h; `type=STUDENT` → 403 for everybody; 409 `TELEGRAM_DISABLED` while the bot is off |
| `POST /api/notify/bindings/me/code` `{teacherId?, studentId?}` (ADMIN, TEACHER, STUDENT; wave 1) | `BindingCodeDto` for the caller's own private chat: TEACHER for a teacher, STUDENT for a student (15 min); another person's id → 403; 422 `student-not-enrolled` \| `teacher-not-linked`; 409 `TELEGRAM_DISABLED` |
| `GET /api/notify/bindings/me` (TEACHER, ADMIN with a linked teacher, STUDENT) | `{teacherId, teacherName, bound, binding?: BindingDto, botUsername, botLink, audience: TEACHER\|STUDENT, studentId, studentName, groupCode}` (teacher fields `null` for a student and vice versa); 422 `teacher-not-linked` \| `student-not-linked` |
| `DELETE /api/notify/bindings/me` (TEACHER, ADMIN with a linked teacher, STUDENT) | 204: the caller's own TEACHER or STUDENT chat is unlinked (also when none); 422 `teacher-not-linked` |
| `GET /api/notify/deliveries?orderId&status` | delivery log |
| `POST /api/notify/test` | sends a test message to `TELEGRAM_OWNER_CHAT_ID` → `DeliveryDto`; 503 `TELEGRAM_DISABLED` while the bot is off, 422 `owner-chat-missing`, 502 when Telegram refuses the message |
| `GET /api/notify/email/me` (TEACHER, ADMIN; the account is the token's `sub`) | `{channel:{enabled, reason?}, address?, addressStatus: VERIFIED\|UNVERIFIED\|MISSING, verifiedBy?: GOOGLE\|TRUSTED_DOMAIN, enabled, version?, kinds:[{kind, audience: TEACHER\|ADMIN, label, description, enabled, defaultEnabled, switchable}]}`: own e-mail settings; teacher kinds for an account linked to a teacher, dispatcher kinds for ADMIN; a kind's `enabled` is the person's choice and is kept while the master `enabled` is off (a letter goes only when both are on); 503 core down |
| `PUT /api/notify/email/me` `{enabled, kinds?: {KIND: bool}, version?}` (TEACHER, ADMIN) | 200 the same; 400 `errors[enabled]`, `errors[kinds.X]` (unknown kind); 422 `email-kind-not-allowed`; 409 outdated `version` |
| `POST /api/notify/email/me/test` (TEACHER, ADMIN) | 202 `{status: "QUEUED"}`: a test letter to the caller's own verified address; 422 `email-account-inactive` (disabled, revoked or demo account) \| `email-missing` \| `email-not-verified`; 503 `email-disabled`; 429 `email-test-limit` (3 an hour) |
| `GET /api/notify/email/status` | `{enabled, mode: OFF\|DEV_CATCHER\|SMTP, host, port, from, replyTo, tls: STARTTLS\|SSL\|NONE, problem?}` (never the SMTP username or password) |
| `GET /api/notify/email/deliveries?status&kind&page&size` | letter log, newest first: page of `{id, kind, to (masked), accountName, subject, status: QUEUED\|RETRYING\|SENT\|FAILED\|SUPERSEDED, attempts, error, createdAt, sentAt, nextAttemptAt}` |
| `GET /api/notify/events/dead-letters` (ADMIN) | `{queue, count}`: events in `notification.q.events.dlq` (failed every retry); 503 when RabbitMQ cannot be asked |
| `POST /api/notify/events/dead-letters/replay` (ADMIN) | `{replayed}`: moves the messages now in the DLQ back to `notification.q.events`, each once; 503 when RabbitMQ cannot be asked |
| `GET /api/documents/orders/{orderId}.{docx\|pdf\|png}` (public for PUBLISHED orders; visitors only for orders dated from core's `publicHistoryFrom`, else 404 `history-not-public`; ADMIN or TEACHER token: any; `Vary: Authorization`, staff answers `private`; core unreachable for a past-dated order of a visitor → 503) | file |
| `POST /api/documents/orders/render?format=docx\|pdf\|png` body `OrderPayload` (ADMIN, drafts) | file |
| `GET /api/notify/inbox?cursor&limit` (ADMIN, TEACHER, STUDENT; own inbox: the token's `sub`) | `{items:[{id, kind, title, body, link, createdAt, read}], nextCursor}` newest first (`createdAt` desc, then `id` desc); `limit` 1..50 (default 20); `cursor` = the opaque `nextCursor` of the previous page, `null` on the last page; 400 `errors[cursor]` for a cursor the service did not issue, `errors[limit]`. `kind` is a `NotificationKind` name, `body`/`link` may be `null`, `link` is a path inside the web app. Items older than 90 days are removed |
| `GET /api/notify/inbox/unread-count` (ADMIN, TEACHER, STUDENT) | `{unread}` |
| `POST /api/notify/inbox/{id}/read` (ADMIN, TEACHER, STUDENT) | 200 `{unread}` (count after the change); idempotent (an already read item: 200, nothing changes); a foreign or unknown id → 404 `not-found` (never reveals another account's item) |
| `POST /api/notify/inbox/read-all` (ADMIN, TEACHER, STUDENT) | 200 `{unread}`: marks read every item created up to the call; an item arriving during the call stays unread |

## 7. Events (exchange `rozklad.events`, topic; JSON; every payload has `eventId`, `occurredAt`, `version`=1)

Records live in `libs/contracts` (`ua.vtc.rozklad.contracts.events`). Coursework events implement `RozkladEvent`
(topology `RozkladEvents`); diploma platform events implement `PlatformEvent` (topology `PlatformEvents`), same
exchange and envelope.

| Routing key | Producer → consumers | Payload (besides envelope) |
|---|---|---|
| `timetable.version.published` | core → notification | `versionId, semesterId, effectiveFrom, name` |
| `schedule.changed` | core → notification | `dates:[date], groupIds:[uuid], teacherIds:[uuid], reason` (cache invalidation) |
| `generation.requested` | core → scheduler | `jobId, semesterId, timeLimitSeconds?, weights, problem: ProblemSnapshot` (`timeLimitSeconds` positive = the old fixed limit; absent/null = auto mode, additive: deploy the scheduler before core) |
| `generation.cancel` | core → scheduler | `jobId` |
| `generation.progress` | scheduler → core | `jobId, elapsedMs, hardScore, softScore` |
| `generation.completed` | scheduler → core | `jobId, status SOLVED\|FAILED\|CANCELLED, hardScore, softScore, assignments:[{unitId, weekday, pair, parity, roomId}], analysis:[{constraint, matchCount, score, constraintId?, bonus?, scopeMatchCount?}], error?, stopReason?` (additive, genfix: `constraintId` ASCII id, `bonus` true for reward rows, absent = false; `scopeMatchCount` matches involving a free unit, absent = unknown → use `matchCount`; additive, auto mode: `stopReason` `NO_IMPROVEMENT\|TIME_LIMIT\|SAFETY_CAP\|STOPPED` for a job with a timetable, absent otherwise and from older schedulers; a CANCELLED completion with assignments is the best timetable of a stopped job, which core keeps as a draft; additive, base score: `baseScore?:{hardScore, softScore}` the solver's score of the starting timetable (base version, warm-started) under the run's own weights and settings before solving, units without a starting place count for nothing; absent for a run from scratch, without a timetable and from older schedulers) |
| `substitution.confirmation-requested` | core → notification | `changeId, teacherId, date, pair, startsAt, endsAt, groupCode, subgroup, disciplineName (what the teacher teaches: the new discipline of REPLACE_DISCIPLINE), originalTeacherName, roomName?, deadline?` (MERGE_SUBGROUPS: `subgroup` 0 — the teacher takes the whole group) + additive (round 7, nullable) `mode: CONFIRM\|NOTIFY` (null = CONFIRM; NOTIFY has no deadline), `kind`, `originalDisciplineName`, `reasonCode`; sent again with the same `changeId` after a reminder or a room edit of a pending request or a NOTIFY notice in force |
| `substitution.details-changed` | core → notification | `changeId, teacherId, date, pair, startsAt?, endsAt?, groupCode, subgroup, disciplineName, originalTeacherName?, roomName?, kind, originalDisciplineName?, reasonCode?` (the fields mean the same as in `confirmation-requested`; no `mode`, no `deadline`) — information only: what the teacher reads about a CONFIRM request already CONFIRMED changed (the dispatcher gave it a new room); nothing to answer, the change stays CONFIRMED with its answer |
| `substitution.teacher-replied` | core → notification | `changeId, teacherId, decision: CONFIRM\|DECLINE, status, date, pair, groupCode` — a NOTIFY answer that kept the status: «Добре», or «Не можу» on an APPLIED change (objection, admin chats are told an amendment is needed) |
| `substitution.status-changed` | core → notification | `changeId, status, teacherId, date, groupCode` (edit bot message / notify admins) |
| `absence.reported` | core → notification | `absenceId, teacherId, teacherName, dateFrom, dateTo, pairs, source, actorAccountId?` (additive, 07.12.2026: the absent teacher's own account when he registered it himself, otherwise `null`; the dispatchers' letter skips it) |
| `absence.cancelled` | core → notification | `absenceId, teacherId, teacherName, dateFrom, dateTo, pairs, cancelledBy: WEB\|ADMIN` (additive, 03.12.2026), `actorAccountId?` (additive, 07.12.2026) — only on a real active → cancelled transition; no reason or comment |
| `order.published` | core → notification | `OrderPayload` (all fields of `OrderDto` + `semesterName`, `affectedGroups:[{groupId, code}]`, `affectedTeachers:[{teacherId, name}]`) |
| `inbox.changed` (diploma, `PlatformEvent`) | notification → core | `accountId, unread` (v1): the account's in-app inbox changed (an item arrived or was read), `unread` ≥ 0 is the count after the commit. Ids and a count only. Core relays it as SSE `inbox.changed {unread}` to that account's streams only; each core instance consumes from its own exclusive queue `core.q.inbox-relay.<random>` (TTL 60 s, no DLQ): a live hint, the web polls the count every 60 s and on focus |
| `journal.entries.changed` (diploma, `PlatformEvent`) | core → notification | `gradebookId, groupId, studentIds[], columnIds[]` (v1): journal cells of these students changed (grid, phone, offline queue, paste, accepted AI values, a restored cell, an own column with its cells; not an import, a student label or a lesson topic). Ids only, never a value (DEC-09). `occurredAt` is the moment of the edit (core domain clock). Published through core's outbox in the edit's transaction; consumed from the durable queue `notification.q.platform` (DLQ `notification.q.platform.dlq`), processed once per `eventId`. Notification reads the current values at send time from `GET /api/internal/notify/students/{id}/digest?since=` |
| `rating.snapshot.published` (diploma, `PlatformEvent`) | core → notification (pre-declared, no publisher or queue yet) | `snapshotId, studentIds:[uuid]` (v1); ids only (DEC-09) |

Message properties (additive, optional): `message_id` = the event's `eventId`; header `X-Request-Id` = the
request id of the HTTP request (or of the consumed message) that caused the event. A consumer puts both into
its MDC (`requestId`, `eventId`) while it handles the message and forwards `X-Request-Id` on the calls it
makes; a message without the header gets a new request id. Events re-sent after a restart or a broker failure
(outbox resubmission, scheduler's resend of `generation.completed`) have no header.

`ProblemSnapshot { timeslots:[{weekday,pair}], shiftWindows:[{shift,weekday,firstPair,lastPair}], groups:[{id,code,size,shift,subgroups:[n],fridayMaxPairs?}],
rooms:[{id,name,type,capacity,maxParallel}], teachers:[{id,name,unavailable:[{weekday,pair}], unwanted:[{weekday,pair}], maxPairsPerDay?}],
units:[{unitId, loadItemId, groupId, subgroup, disciplineId, teacherId, weight: WHOLE|HALF, requiredRoomType?, preferredRoomId?, homeRoomId?,
pinned:{weekday,pair,parity,roomId}?, initial:{weekday,pair,parity,roomId}?, teacherRoomId?, online?, siblingKey?}] }`
(`teacherRoomId`, round 7: the teacher's usual room for the discipline, DOMAIN §5; core sends `homeRoomId` as null since round 7;
`online` (additive, absent = false): a pinned online lesson whose room is kept for reference and occupied by nothing, DOMAIN §5;
genfix, additive: `maxPairsPerDay` the teacher's daily limit (absent = none; core sends the setting `teacherMaxPairsPerDay`);
owner's answers round 2, additive: `groups[].fridayMaxPairs` the most pairs of the group on Friday, hard for the group-days the run may change
(absent = no limit; core sends the setting `fridayMaxPairs` for every group);
`siblingKey` = `loadItemId:w1|w2|…|h`, equal on the subgroup copies of one weekly occurrence of a split item (free units of an
item with 2+ subgroups only); `initial` is also the base placement for stability, and the `teacherId` of a unit matched to a base
lesson is that lesson's teacher; `requiredRoomType` is only the load's own type: core derives none from the base version,
the scheduler reads the base rooms from `initial`/`pinned` for the soft rule `specialRooms`)

`GenerationWeights {windows, brokenDays, latePairs, preferences, homeRoom, teacherWindows, teacherShiftWait, stability,
subgroupsTogether, studentOnePairDay, teacherDays, teacherOverload, disciplineTwice, specialRooms}`: soft weights, 0 = off,
never negative. `windows` weighs nothing since group windows became a hard rule of the scheduler (owner's answers round 2,
15.11.2026); it stays for compatibility and as the fallback of an absent `teacherWindows`. The last nine are additive: an absent one takes its default, an absent `teacherWindows` equals `windows` (one
weight covered groups and teachers before). `DEFAULT` = (30, 10, 0, 5, 1, 10, 3, 1, 30, 10, 5, 3, 10, 30), tuned by replaying
the college's real generation requests (scheduler `SnapshotReplayTest`); since the owner's answers of 15.11.2026 `latePairs`
is 0 (the 4th pair is normal) and `subgroupsTogether` 30. The defaults and the statistics behind them are in CHANGELOG-CONTRACTS «Generator
quality» and «Owner's answers». `specialRooms`: a lesson of a load item that keeps to the sports hall or the sports ground (its
base lessons with a room all stood there or, without a base, its preferred room is one or its teacher's usual room is one
and its discipline is nowhere in an ordinary room) is placed in another kind of
room (per week occurrence). The subgroup copies of one occurrence (`siblingKey`) of two teachers in one slot is a hard rule
of the scheduler (no weight); `subgroupsTogether` weighs what it cannot demand: one teacher's two copies on neighbouring
pairs, a key whose copies cannot all be parallel by the data (one teacher for two of three copies, no common free slot),
and a lone subgroup lesson. `contracts.LatePairs` holds the one definition of a «4-та пара зміни»: a pair
whose position in the group's shift window is 3 or more (0-based): shift 1 the 4th pair, shift 2 the 8th, none on Friday shift 2.

Calendar periods (`/api/admin/calendar-periods`): request adds `supervisorIds?:[uuid]` (керівники: only for a kind with effect
SUSPEND, active teachers, each once; field errors `supervisorIds` / `supervisorIds[i]`), `kindId?:uuid` and `roomId?:uuid` (SUSPEND
only, display only); `kind` (legacy enum HOLIDAY|NO_CLASSES|PRACTICE|STUDY_MODE|EXAM_SESSION) is optional and deprecated, kept one
release: `kindId` wins, else `kind` → its builtin kind (К, БЗ, НП, ФН, І), else 400 `kindId` «Вкажіть вид періоду.»; an inactive kind
cannot be chosen for a new period or a kind change; `studyMode` iff effect ONLINE. Any PUT on an imported row makes it `MANUAL`.
`CalendarPeriodDto` adds `supervisorIds:[uuid]`, `supervisors:[TeacherRef]` (empty for other effects), `kindId`, `periodKind:{id, code,
name, color?, effect}`, `roomId?`, `room?:RoomRef`, `source: MANUAL|IMPORT`, `sourceKey?`; `kind` stays (deprecated): the builtin's
legacy value for К/БЗ/НП/ФН/І, else by effect DAY_OFF→NO_CLASSES, SUSPEND→PRACTICE, ONLINE→STUDY_MODE, INFO→EXAM_SESSION.
