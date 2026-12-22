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
               message, lessonIds:[uuid], date?, weekday?, pair, owner?:{type: GROUP|TEACHER, id, label}}
              // owner: whose window, broken day or overloaded day it is (WINDOW, BROKEN_DAY, DAY_OVERLOAD)
              // for changes (/api/admin/changes) CAPACITY and ROOM_TYPE come as severity SOFT (see acceptWarnings)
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
| `roles` | flat list of `ADMIN`, `DISPATCHER` (additive, 15.12.2026), `TEACHER`, `SERVICE` → authorities `ROLE_<NAME>`; a person may hold several (e.g. `DISPATCHER` + `TEACHER`); a service token also has its own role: `SERVICE_NOTIFICATION` (`rozklad-notification`), `SERVICE_IMPORTER` (`rozklad-importer`) |
| `preferred_username` | the username (else the e-mail) for people; `service-account-<client_id>` for services; written to the actor columns |

Keys: `<issuer>/oauth2/jwks` (RS256, `kid` in the header). Service tokens: `client_credentials` at
`<auth>/auth/oauth2/token`. The SPA uses `rozklad-web` (code + PKCE, callback `/login/callback`, renewal
in a hidden iframe `/login/silent.html`). Version 2 dropped the old `realm_access.roles` claim and the
deprecated `keycloakUserId` of `GET /api/internal/teachers/{id}` (`docs/CHANGELOG-CONTRACTS.md`).

### 0.1 Own account (`auth`, not the gateway; 17.11.2026)

The SPA calls `auth` directly at `<issuer>/api/account/…` (on the server the same origin under `/auth`) with its
access token; only people tokens (`sub` = account id, `roles` ∋ `ADMIN`, `DISPATCHER` or `TEACHER`) pass, service tokens → 403,
no token → 401. No CSRF (bearer only). The sign-in cookie that comes along (`credentials: 'include'`) only names the
session to keep. CORS only for `AUTH_CORS_ORIGINS` (development), with credentials.

| Endpoint | Answer |
|---|---|
| `GET /auth/api/account/password` | `{status: CHANGEABLE\|NO_PASSWORD\|DEMO, minLength, maxLength, reauthRequired}`: `NO_PASSWORD` = Google sign-in only (the SPA offers «Встановити пароль»), `DEMO` = a shared demo account of the server (kept); `reauthRequired` (added 17.11.2026; `false` unless `NO_PASSWORD`) = this browser's sign-in session does not prove a fresh Google sign-in of this account, so a first password needs the Google re-authentication below; 403 `account-inactive` |
| `POST /auth/api/account/password` `{currentPassword, newPassword}` | 204: the new password is stored and every **other** sign-in session of the account ends (this browser's stays; access tokens live until `exp`). 400 `validation` (a field missing or over 1024 characters), 400 `password-rejected` + `reason` (`too-short` = under `minLength` (8) characters, `too-long`, `missing-letter` / `missing-digit` / `missing-symbol` = no letter of any script / no digit / no character that is neither a letter, a digit nor a space (since 07.12.2026), `same-as-username` / `same-as-email` = contains the username or the e-mail's local part, `too-common` = a common password, its letters only, or only a word of the college or the site, `same-as-current`), 403 `account-inactive` \| `demo-account`, 409 `password-not-set` (use the next endpoint), 422 `current-password-wrong`, 429 `too-many-attempts` |
| `POST /auth/api/account/initial-password` `{newPassword}` (17.11.2026) | The first password of a Google-only account. Besides the token, the request must carry this browser's sign-in cookie (`credentials: 'include'`), whose session is still signed in as the token's account and finished a Google sign-in of that account at most 10 minutes ago (server-side session attributes written by the Google success handler; nothing from the client counts). 204: the password is stored (the account then signs in with Google **and** the password, login = username or e-mail), the proof is used up, every **other** sign-in session ends. 400 `validation` (missing or over 1024 characters), 400 `password-rejected` + `reason`, 403 `reauth-required` (no cookie, a session of another account, no or a stale Google sign-in), 403 `account-inactive` \| `demo-account`, 409 `password-already-set` (use the change endpoint), 429 `too-many-attempts` |

Problems: `type` `urn:rozklad:auth:<code>`, the same `code` as a property, Ukrainian `detail`. A current-password
check counts in the sign-in lockout of the account's identifier and network (`login_attempt.method = PASSWORD_CHANGE`);
so does a first-password attempt (`PASSWORD_SET`; one without a fresh Google sign-in is a failure).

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
| `GET /api/public/rooms/free?date=&pair=` | `{date, pair, startsAt?, endsAt?, studyDay, pairs:[{pair, startsAt, endsAt}], rooms:[{id, name, type, capacity, building, maxParallel, freePlaces}]}`: active rooms free at the pair, by building then name; occupied = SCHEDULED, not online dated lessons at `(date, pair)` (a stream counts once), a room is free while they are fewer than `maxParallel`, `freePlaces` = how many more groups it takes; `date` defaults to today, `pair` (1..8) to the current or next pair of today, else the first; bad `date`/`pair` → 400 `validation`; visitors: `date` ≥ the Monday of the week of `publicHistoryFrom`, else 404 `history-not-public`; `Vary: Authorization` |
| `GET /api/public/bells?date=` | `{profile:{id,name}, date, weekday, studyDay, slots:[{pair, startsAt, endsAt}]}` (+ `profiles` list when no date) |
| `GET /api/public/schedule/{group\|teacher\|room}/{id}?from=&to=` | `ScheduleDto` below (max 31 days); visitors: `from` ≥ the Monday of the week of `publicHistoryFrom`, else 404 `history-not-public` |
| `GET /api/public/changes?date=` | `{date, parity, studyDay, weekdayLabel, order:{id,number,publishedAt,imported,correctedAt?}?, amendments:[{id,number,publishedAt,imported}], groups:[{group:GroupRef, items:[ChangeView]}], publishedFrom?, publishedUntil?}`; visitors: `date` ≥ `publicHistoryFrom`, else 404 `history-not-public` |
| `GET /api/public/ics/{group\|teacher}/{id}.ics` | `text/calendar` for the semester (published lessons); visitors get it from the Monday of the week of `publicHistoryFrom`; `?subgroup=1..9` of a group: the lessons of the whole group and of this subgroup only (else 400; ignored for a teacher) |
| `GET /api/public/invites/{token}` | `{valid, status, teacherName, expiresAt, kind: INVITE\|PASSWORD, username?, email?}` (also password links, page `/password/:token`); `email`: the address the person signs in with, only while valid and only for an account the link can set up, else `null` |
| `POST /api/public/invites/{token}/accept` `{username?, password}` | `username` optional for an account with an e-mail (kept, or derived from the address: lower case, `+` → `.`, `-2`, `-3`… when taken); an explicit one is checked as before; blank without an e-mail → 400 `errors[username]`. 201 `{username}`; 409 username taken (or not the username of the linked account, which is not named); 410 expired/used/revoked or access revoked (`inviteStatus`); 422 `TEACHER_HAS_ACCOUNT` (an invite, not a password link, for an account that already signs in) \| `INVITE_NOT_FOR_DEMO` \| `INVITE_NOT_FOR_ADMIN` (the linked account has the role ADMIN or DISPATCHER) \| `TEACHER_INACTIVE` (the teacher is marked inactive; the invite is not used up, `GET` shows it as `valid: false`, `status: REVOKED`); 400 `password-rejected` + `reason` as below |

**Public history window** (owner decision 14.11.2026). Visitors see substitutions and orders from
`publicHistoryFrom` (meta) on, every future date included; schedules and ICS, which carry substitutions, by whole
weeks from the Monday of that date's week. A request with a valid token of ADMIN, DISPATCHER or TEACHER has no limit; so has
the bot's SERVICE_NOTIFICATION on changes, schedules and ICS (the bot limits its other chats itself). Order
documents are the exception: there only ADMIN, DISPATCHER and TEACHER are staff, and every service token is a visitor (the bot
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
              online:bool, original:{discipline?,teacher?,room?,pair?}?, reasonText?, changeId?, mergedSubgroups? }
            # mergedSubgroups (additive, 22.12.2026): true for a lesson that MERGE_SUBGROUPS made one for both subgroups
            # (kind stays SUBSTITUTED), also after a new room or another teacher of the same discipline; left out of the
            # JSON for every other lesson
            # startsAt/endsAt: the bells of the row's own pair, also for BLOCK (one row per pair of the block; a
            # client that shows the whole block takes the end from the row of its last pair, same changeId and subgroup)
            # parity: of the template row a base-timetable lesson comes from (BOTH = every week; NUMERATOR /
            # DENOMINATOR = «лише по чисельниках / знаменниках»), also when it was cancelled; null for a lesson
            # a change, an additional pair or a block created
            # kind, original: against the lesson the chain of changes began with, not against the previous version of the
            # order. A lesson that corrections gave its teacher, discipline and room back is REGULAR again (original and
            # reasonText null, changeId kept). A correction of the room alone keeps the rest: SUBSTITUTED and MOVED with
            # their reasonText (and original.pair), ADDITIONAL, BLOCK. A cancelled lesson is left out next to the same
            # discipline that takes place in the same pair for the same students (a pair given back as an ADDITIONAL
            # one); cancelled again after that, the pair is one CANCELLED row, the last one. A cancelled pair of the
            # whole group gives way to the later lessons of both subgroups the same way
ChangeView  { pairLabel, rowType, from:{discipline?,teacher?}, reasonText?, to:{discipline?,teacher?}, room?, subgroupNote?, orderNumber?, previousRoom? }  // ROOM_CHANGE of one change: from = scheduled lesson, previousRoom = its room, subgroupNote when it moves one subgroup
            # one item per pair: a pair that a correction or an amendment changed again is its last state against the
            # timetable (`from` of the first decision, `to` and `room` of the last); nothing when it is as in the
            # timetable again, a ROOM_CHANGE (previousRoom = the room of the timetable, no reason) when only the room
            # differs. A CANCELLATION is listed while anybody it was about has no lesson of that discipline in the
            # pair; given back, it leaves only the ADDITIONAL item, and an ADDITIONAL pair nobody has any more only its
            # CANCELLATION. A SWAP has two items, one for the pair it fills and one for the pair its lesson leaves; each is
            # followed on its own. Not followed, so a later correction is an item of its own: MERGE_SUBGROUPS, a pair
            # split into subgroups or joined from them, a change over several pairs (BLOCK, ADDITIONAL «5-6») and a row
            # that stands for both subgroups. A BLOCK of a correction that took over a pair leaves only its own item for
            # it: an item of one pair is not listed, one of several pairs keeps the pairs left to it (two items when
            # they are apart); the pair a SWAP left and a cancelled pair keep their items. The order document and
            # `OrderDto` list every step
```

## 2. Core — admin (role ADMIN or DISPATCHER)

Two office roles (15.12.2026). `ADMIN` may do everything. `DISPATCHER` (the dispatcher office) may do everything
below as well, except the **system area**, where it may only read: `GET` → 200, any other method → 403 `forbidden`
ProblemDetail. The system paths of core: `/api/admin/settings`, `/api/admin/access/**`, `/api/admin/invites/**`,
`/api/admin/teachers/{id}/account`. In notification every `/api/notify/**` except the caller's own endpoints
(`bindings/codes`, `bindings/me`, `email/me`) is system (§6). So a dispatcher can never grant or revoke access, change a
role or link an account, and only an ADMIN gives the role DISPATCHER. The actuator stays ADMIN's. The last-admin rule
(409 `LAST_ADMIN`) counts ADMIN only: a dispatcher is not an admin.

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

Timetable:
| Method & path | Notes |
|---|---|
| `GET /api/admin/timetable/versions?semesterId` | list `{id,semesterId,name,status,source,effectiveFrom,publishedAt,publishedBy,generationJobId,notes,createdAt,lessonCount,hardConflicts,softWarnings,metrics}` |
| `POST /api/admin/timetable/versions` `{semesterId,name,copyFromVersionId?}` | 201 draft |
| `GET · DELETE /api/admin/timetable/versions/{id}` | the version (list item shape); DELETE a draft only: 204, else 409 |
| `GET /api/admin/timetable/versions/{id}/lessons?groupId&teacherId&roomId` | `[TemplateLessonDto]` |
| `POST/PUT/DELETE /api/admin/timetable/versions/{id}/lessons[/{lessonId}]` | edit draft; response includes `conflicts`: HARD ones of the touched slots, for POST and PUT only the SOFT ones the edit caused (DELETE: every conflict of the touched slot) |
| `POST /api/admin/timetable/versions/{id}/lessons/{lessonId}/move` `{weekday,pair,parity,roomId?}` | 200 or 409 `conflicts` (`?dryRun=true` for DnD preview); 200 lists SOFT conflicts only when the move causes them; an online lesson is checked without its room, as when it is saved |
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
| `GET /api/admin/absences?from&to&teacherId` · `GET {id}` (any status) · `POST` `{teacherId,dateFrom,dateTo,pairs?,reasonCategory,comment?}` · `PUT {id}` (+ required `version`) · `DELETE {id}` | `AbsenceDto {id, teacher:TeacherRef, dateFrom, dateTo, pairs?, reasonCategory, comment?, source, status, createdBy, createdAt, version, hasPublishedChanges: bool}`, also in `/api/me/absences`; `hasPublishedChanges`: a published order has a decision made for this absence (not a ROOM_CHANGE): cancelling the absence brings no such pair back, only a correction does |
| `GET /api/admin/absences/{id}/affected` | `[{date, lesson:LessonView, decision:{changeId,status,kind}?, asSubstitute}]` (`asSubstitute`: the absent teacher is the substitute of `decision`; `decision` also names the open or applied SWAP / MERGE_SUBGROUPS for the lesson it moves or merges, so one change may be the decision of two rows) |
| `GET /api/admin/lessons/{lessonId}/options` | `{lesson:LessonView, options:[Option], declined:[{teacher:TeacherRef, at}], past:bool}` — options in server order; may contain any subset of kinds (REPLACE_DISCIPLINE, MERGE_SUBGROUPS, SWAP, CANCEL; never REPLACE_TEACHER or ADDITIONAL) |
| `GET /api/admin/lessons/{lessonId}/teacher-availability?q=` | `[{teacher:TeacherRef, status: FREE\|BUSY\|ABSENT\|UNAVAILABLE\|DECLINED, detail?, relation: GROUP\|SAME_DISCIPLINE\|OTHER, groupDisciplines:[DisciplineRef], notOfferedReason?: ONLY_THIS_DISCIPLINE\|SUBGROUPS_ONLY\|WHOLE_GROUP_ONLY, cohortDisciplineIds:[Uuid]}]`, every active teacher except the lesson's own (a cancelled lesson lists him too: «Повернути пару»), ordered by `relation` (GROUP → SAME_DISCIPLINE → OTHER), then FREE first, then alphabetical; `detail` «3 пара, 4КІ2» (BUSY), «14:05» (DECLINED, Kyiv time) or the teacher's other pairs that day (FREE: «Цього дня пар немає», «Сьогодні має 2-гу пару», «Цього дня має 2, 4 і 8 пари»; «Сьогодні» only for today's lesson); `groupDisciplines` what a GROUP teacher teaches the lesson's cohort (else `[]`); `notOfferedReason` only for a FREE GROUP teacher whom the load keeps out of the options (`null` does not promise an option: hours are not checked); `cohortDisciplineIds` the ids of `groupDisciplines`, other than the lesson's own, that keep the cohort rule H2 (whole-group lesson: unsplit; subgroup lesson: split), same order, `[]` for non-GROUP; `q` filters by name (DOMAIN §7) |
| `GET /api/admin/absences/{id}/plan?date=` | `{date, lessons:[{lesson:LessonView, options:[Option], proposedIndex?, declined:[…], past}]}` — proposal per undecided lesson of the absent teacher on `date` (default the absence's first day; outside the absence → 400 `errors[date]`); nothing is created |
| `POST /api/admin/changes` `{kind, date, pairFrom, pairTo?, groupId, subgroup?, originalLessonId?, newDisciplineId?, newTeacherId?, newRoomId?, swapLessonId?, reasonCode, reasonText?, absenceId?, secondTeacherId?, secondRoomId?, joinLessonId?, acceptWarnings?}` | 201 `ChangeDto` (status after approval-mode rules) / 409 conflicts. Any HARD conflict (busy teacher, group or room, absent substitute, UNAVAILABLE) → 409 `schedule-conflict` with every conflict; only SOFT ones (`CAPACITY` room too small, `ROOM_TYPE` room of another type than the load item requires; unknown sizes are not checked) → 409 `schedule-conflict` with them unless `acceptWarnings: true`, which saves the change (DOMAIN §7). Any pair 1–8 whatever the group's shift; REPLACE_DISCIPLINE without `newRoomId` gets the substitute's usual room when it is free (`new.room`), else none (the lesson's room) — DOMAIN §7. MERGE_SUBGROUPS: `originalLessonId` + `swapLessonId` (the other subgroup's lesson of the same discipline and pair), no `newTeacherId`/`newDisciplineId`. Split into subgroups: REPLACE_DISCIPLINE of a whole-group lesson + `secondTeacherId` (subgroup 2; `new*` = subgroup 1) + optional `secondRoomId`; 400 `errors[secondTeacherId]` for a subgroup lesson, a group without subgroups 1 and 2 or the same teacher twice, `errors[secondRoomId]` without `secondTeacherId`; always confirmed at once (`approvalMode` AUTO). Joining subgroups: REPLACE_DISCIPLINE of a subgroup lesson + `joinLessonId` (the other subgroup's lesson of the same group, date and pair, any discipline/teacher; omit `subgroup` or send the original's) → one whole-group lesson of `newDisciplineId`/`newTeacherId` in `newRoomId` or the original's room, the change's `subgroup` is 0; 400 `errors[joinLessonId]` for another kind, with `secondTeacherId`, a whole-group original, another group/date/pair or the same subgroup; 409 when the joined lesson is already changed or has an open decision; approval as usual. `absenceId`: an absence of the lesson's teacher that covers its date and pair, else 422 `ABSENCE_MISMATCH` (a lesson without a teacher takes none; ADDITIONAL and BLOCK are not compared); 422 `ABSENCE_CANCELLED` when it is cancelled, also at the same moment |
| `POST /api/admin/changes/batch` `{changes:[CreateChangeRequest]}` (1..50) | 201 `[ChangeDto]` in request order; one transaction: any 400/409 creates nothing; field errors `changes[i].field`; `acceptWarnings` per item |
| `GET /api/admin/changes?date&status` · `GET /{id}` · `PUT /{id}` `{newRoomId?, reasonCode, reasonText?, version, acceptWarnings?}` · `DELETE /{id}` | DELETE → CANCELLED; an APPLIED change → 422. PUT with another room: SOFT conflicts of it → 409 unless `acceptWarnings: true`; the same room is not asked again |
| `POST /api/admin/changes/{id}/request-confirmation` · `POST /{id}/confirm` (admin override) | request-confirmation for a pair that is already over → 422 `CHANGE_LESSON_OVER`, for a split into subgroups → 422 `CHANGE_SPLIT_SUBGROUPS` (DOMAIN §7); a DRAFT/DECLINED change asked again is refused only by HARD conflicts (its warnings were accepted) |
| `GET /api/admin/dashboard?date` | `{date, parity, absences:n, uncoveredLessons:n, undecidedLessons:n, pending:n, confirmed:n, declined:n, orderDraft:{id,itemCount}?, generation:{status}?, aiSpendToday?, alerts:[...]}`; `uncoveredLessons`: lessons of absent teachers without a decision, with only a declined one, or with an open one that keeps the absent teacher (ROOM_CHANGE, another discipline he teaches himself); `undecidedLessons`: the part of them that is neither `pending` nor `declined`; `declined`: refusals nobody has settled with a new decision (a lesson declined by several teachers in a row counts once) |
`Option {kind, score (position only, deprecated), title, reasons:[string], teacher?, discipline?, room?, swapLesson?, warnings:[string], date?, pair?, band: CLEAN|EASY_CANCEL|CAUTION|LAST, recommended:bool, suggestedRoom?}` (`swapLesson`: moved lesson of a SWAP or the other subgroup's lesson of a MERGE_SUBGROUPS; `date`/`pair` always null now)
`ChangeDto {id, kind, status, date, pairFrom, pairTo, group, subgroup, original:{discipline,teacher,room}, new:{discipline?,teacher?,room?}, reasonCode, reasonText, absenceId?, confirmDeadline?, respondedAt?, orderId?, history:[{at,actor,from,to,comment}], approvalMode: AUTO|CONFIRM|NOTIFY, …, teacherAnswer: CONFIRM|DECLINE|null, secondSubgroup:{discipline,teacher,room?}|null, joinLessonId: uuid|null, joinedOriginal:{discipline,teacher,room?}|null, assignedTeacherAbsent: bool, currentRoom:{id,name,type}|null}` (`currentRoom`: the room the pair has after the last published ROOM_CHANGE that followed this applied change; `new.room` stays the room of the decision itself; `null` when none followed; for a change that created several lessons (a split, a block, several additional pairs) also until all of them are in one new room; `supersededBy {changeId, kind, orderId}`: the published change that later decided about the pair of this applied one, a BLOCK that took it over included; `assignedTeacherAbsent`: the change is open and a teacher it assigns (either one of a split) has an active absence at one of its pairs; `secondSubgroup`: subgroup 2's side of a whole-group pair split into subgroups, `null` for every other change; `joinLessonId` / `joinedOriginal`: the other subgroup's lesson a change joins into one whole-group pair and its discipline, teacher and room, `original` being the chosen subgroup's lesson and `swapLessonId` the same id, `null` for every other change; round 7: `teacherAnswer` is the assigned teacher's answer in the current round; NOTIFY + APPLIED + DECLINE = objection, an amendment is needed; `confirmDeadline` is never later than the start of the first pair, or the end of the last pair while it is going on; a CONFIRM change created for a pair already over comes back CONFIRMED with `approvalMode` AUTO)

Orders:
| Method & path | Notes |
|---|---|
| `GET /api/admin/orders?from&to&q&status` | page of `{id, number, date, kind, status, itemCount, publishedAt, imported, correctedAt?}` |
| `GET /api/admin/orders/draft?date=` | builds/refreshes the draft for the date → `OrderDto`; after an order the system published, new changes of the date make a draft of `kind: CORRECTION` (`number: null`, `parentId` = the order, all its rows plus the new ones); with nothing new → the latest published document |
| `DELETE /api/admin/orders/{id}` | discards a draft → 204 (the changes stay confirmed); deletes an **imported** paper order (`imported: true`) → 204, 409 while it has amendments; an order the system published → 422 `ORDER_ALREADY_PUBLISHED` |
| `GET /api/admin/orders/{id}` | `OrderDto {id, number?, date, kind: ORDER\|AMENDMENT\|CORRECTION, parentId?, status, title, weekdayLabel, parityLabel, items:[OrderItemDto], roomChanges:[OrderItemDto], notes:[string], signatoryPosition, signatoryName, subtitle, dateLabel, publishedAt?, publishedBy?, version, imported, revision, correctedAt?, correctedBy?}` |
| `GET /api/admin/orders/{id}/revisions` | earlier versions of a corrected order, newest first: `[{revision, title, items:[OrderItemDto with id null], roomChanges, notes, signatoryPosition, signatoryName, publishedAt, publishedBy?, replacedAt, replacedBy?}]`; `[]` for an order never corrected; unknown id → 404 |
| `PUT /api/admin/orders/{id}/notes` `{notes:[string], version}` | edit notes of a draft (stale `version` → 409) |
| `POST /api/admin/orders/{id}/publish` | 200 `OrderDto` (number assigned, changes APPLIED, event `order.published`). A CORRECTION draft → 200 the corrected order itself (same id and number, `revision + 1`, `correctedAt/By`), the draft is gone; nothing new, no differing row and the same notes → 422 `CORRECTION_EMPTY` |
| `GET /api/admin/orders/numbering?semesterId` · `PUT {semesterId, firstNumber}` | `{semesterId, firstNumber, lastNumber?, nextNumber}`; next = max(last + 1, first); 422 `ORDER_NUMBER_USED` when `firstNumber ≤ last` |
`OrderItemDto {id, groupCode, pairLabel, rowType, fromDiscipline, fromTeacher, reasonText, toDiscipline, toTeacher, roomText, changeId?}`

Accounting: `GET /api/admin/accounting?semesterId&groupId` → `[{group, discipline, plan, fact, remaining, forecast, status, forecastFinishDate?, suggestion?, hoursPerWeek, planSource}]`
(`planSource` AUTO | FIXED | MIXED);
`GET /api/admin/accounting/theory?semesterId&groupId` → `[{group, semesterWeeks, theoryWeeks, numeratorWeeks, denominatorWeeks, studyDays, graphTheoryWeeks?, offPeriods:[{id, kind:{code, name, color, effect}, title, startsOn, endsOn}]}]`
(groups with load, by course and code; weeks off theory are not planned, DOMAIN §9);
`GET /api/admin/accounting/teachers?month=2026-10` → `[{teacher, substitutionsCount, substitutionsHours, missedCount}]`.

Identity & settings: `POST /api/admin/invites {teacherId, email?}` → `{token, url, expiresAt, email?}` (`email`: the teacher's
address, set on his account at once, an account without a password is created if he has none; 409 `EMAIL_TAKEN` |
`EMAIL_FROM_GOOGLE`, 422 `INVITE_NOT_FOR_ADMIN` (the account has the role ADMIN or DISPATCHER) | `TEACHER_HAS_ACCOUNT` (the account already signs in: use a password link
of «Доступи») | `INVITE_NOT_FOR_DEMO`, 400 `errors[email]`); `GET /api/admin/invites`;
Access («Доступи», CHANGELOG-CONTRACTS «step 4»): `GET /api/admin/access?q&role&status` → `[AccessDto]`, `POST {email,
displayName?, roles ⊆ {ADMIN, DISPATCHER, TEACHER} (other → 400 «Невідома роль»), teacherId?}` → 201, `PATCH /{accountId} {roles?, displayName?, teacherId?, email?}` (`email` sets the
address letters go to and revokes the open password links and invites made for the old one; 409 `EMAIL_TAKEN` | `EMAIL_FROM_GOOGLE`, 400 `errors[email]`), `POST /{accountId}/revoke|restore|password-link`,
`DELETE /{accountId}/google` (ends the sign-ins of the account). Every change here, `POST /api/admin/invites` and
`PUT|DELETE /api/admin/teachers/{id}/account` first ask `auth` about the caller: 403 `forbidden` when that account is disabled or no longer
ADMIN, whatever the token says; 503 when `auth` does not answer (a change `auth` made before its answer was lost is finished: 200);
`GET/PUT/DELETE /api/admin/teachers/{id}/account` (`PUT {username}` links an existing account of the sign-in service → `{teacherId,
teacherName, linked, userId, username, enabled}`; 422 `ACCOUNT_NOT_FOUND`/`ACCOUNT_DISABLED`, 409 taken, 503; `DELETE` → 204);
`GET/PUT /api/admin/settings` → `{approvalMode: NOTIFY (default)|CONFIRM|AUTO, confirmTimeoutMinutes, signatoryPosition, signatoryName, collegeName, hoursPerPair, showTeacherFullNames, changesHistoryDays, activeBellProfileId, teacherMaxPairsPerDay, fridayMaxPairs, version}` (PUT needs the `version` of GET, stale → 409; `changesHistoryDays` 0..365, default 7, days of substitution history visitors see; a PUT without it keeps the stored value; `teacherMaxPairsPerDay` 1..8, default 4, the generator's soft daily limit of a teacher, kept the same way; `fridayMaxPairs` 1..8, default 3, the most pairs a group has on Friday, a hard rule of the generator (owner, 15.11.2026), kept the same way).

Import apply (role ADMIN, DISPATCHER or SERVICE_IMPORTER): `POST /api/admin/import/catalog` `{departments, specialties, teachers, disciplines, rooms, groups, aliases}`
(upsert by natural keys: group code, teacher shortName, discipline shortName, room name; absent fields keep stored values;
`groups[].subgroups?:[n]` adds the missing numbers and never removes one: a TIMETABLE_XLSX import sends new groups with the
subgroups of the file, and an existing group as `{code, subgroups}` only when it lacks some) → `{created, updated, ids:{...}}`;
`POST /api/admin/import/timetable` `{semesterId, name, lessons:[{weekday,pair,parity,groupCode,subgroup,disciplineShortName,teacherShortName?,roomName?,online}]}` → draft version id;
`POST /api/admin/import/load` `{semesterId, items:[...]}` (absent fields keep stored values; absent `splitSubgroups` updates the one item of group × discipline × lesson kind whatever its split, 400 `items[i].splitSubgroups` when both a whole-group and a split item exist); `POST /api/admin/import/changes` `{date, items:[...], replace?}` (historic orders, stored as `imported`; `replace` corrects an earlier import);
`POST /api/admin/import/calendar-periods[?dryRun=true]` `{academicYear, periods:[{sourceKey, kindCode, title, startsOn, endsOn, scope, groupCodes?, courses?, roomName?, studyMode?, orderNote?}], groupSemesters:[{groupCode, semesterNumber, theoryWeeks?, exams?}]}`
(the academic calendar: items split over the semesters of the year — key `sourceKey` or `sourceKey|S<n>`; upsert by key of `IMPORT` rows only, `IMPORT` rows of the year the request lacks are deleted, `MANUAL` rows are reported, never touched: those with a key the request produces in `manual`, the others of the same effect that share a group and dates with an item in `manualOverlaps` (hand-made rows, and edited imported rows whose key the file no longer produces); one calendar re-check, live-change clash → 409 `conflicts[]`, in a dry run listed with `canApply: false` and rolled back)
→ `{dryRun, academicYear, canApply, created, updated, unchanged, deleted, skippedManual, periods:[{sourceKey, storedKey, action: CREATE|UPDATE|UNCHANGED|DELETE|SKIP_MANUAL, periodId?, semesterId, kindCode, startsOn, endsOn, groupCodes}], manual:[{storedKey, periodId, title, differs}], manualOverlaps:[{periodId, kindCode, title, startsOn, endsOn, groupCodes, sourceKey}], outOfSemester:[{sourceKey, kindCode, startsOn, endsOn, groupCodes, kept:[{storedKey, semesterId, startsOn, endsOn}]}], groupSemesters:{created, updated, unchanged, skipped:[{groupCode, semesterNumber, reason}]}, conflicts, lessons:{added, removed, updated}}`.
`POST /api/admin/import/timetable` honours `Idempotency-Key`. Dates in requests: years 2000–2100.

SSE: `GET /api/events/stream` (ADMIN, DISPATCHER, TEACHER; office events reach ADMIN and DISPATCHER) → events `change.updated`, `absence.created`, `absence.updated`,
`generation.progress`, `generation.completed`, `order.published`, `schedule.changed` (also after a calendar edit, reason
`CALENDAR_CHANGED`), `ping` (every 25 s). Data = JSON of the related DTO; both absence events carry `AbsenceDto.Summary` without reason or comment.
The server ends a stream when the access token it was opened with expires (at most 30 min); the client
reconnects with a fresh token. 429 (`too-many-requests`) above 10 streams of one account, 503
(`service-unavailable`) above 1000 in all, both with `Retry-After: 30`.
Optional header `X-Tab-Id` (UUID, kept in the tab's `sessionStorage`): a new stream of the same account and tab
replaces the open one, which gets `stream.replaced` (`{}`) and ends; the replaced stream does not count towards
the 10. On `stream.replaced` the client takes a new tab id (a duplicated tab copies `sessionStorage`).
The web holds the stream only in the tab a person is looking at (`web/src/api/live-tabs.ts`): without HTTP/2 a browser
gives a site six connections for all its tabs, and six open streams left none for a seventh tab. A tab that comes back
reconnects and reads again what the events could have changed.

## 3. Core — teacher (role TEACHER, or ADMIN/DISPATCHER with a linked teacher)

`GET /api/me` (TEACHER, ADMIN or DISPATCHER) → `{userId, username, roles, teacher:{id,shortName,displayName}?}` (`teacher` is `null`
without a link; the other `/api/me/**` then answer 403 `forbidden` «Ваш обліковий запис не прив'язано до викладача…»);
`GET /api/me/schedule?from&to` → `ScheduleDto`; `GET/POST /api/me/absences`, `DELETE /api/me/absences/{id}` (own only, future only;
a report starts today to 90 days ahead and at most 10 reports per teacher in 24 hours: 422 `ABSENCE_TOO_FAR`, `ABSENCE_LIMIT`;
an inactive teacher reports nothing himself: 422 `TEACHER_INACTIVE`);
`GET /api/me/changes?status` → changes where I am the new teacher; `POST /api/me/changes/{id}/confirm|decline` `{comment?}`;
`GET/PUT /api/me/preferences?semesterId` → `[{weekday,pair,kind,note}]`. `GET /api/me/template?semesterId` → `[TemplateLessonDto]`: the teacher's own lessons of the semester's published version (empty without one), for «мої пари» in the wishes grid.

## 4. Core — internal (service roles, client credentials)

Per service account: `changes/{id}/reply`, `absences`, `teachers/{id}` and `mail-recipients` → SERVICE_NOTIFICATION (the notification service: e-mail and, when enabled, the bot);
`catalog/snapshot` → SERVICE_IMPORTER; any other `/api/internal/**` → 403. The plain SERVICE role opens none of them.


`POST /api/internal/changes/{id}/reply` `{teacherId, decision: CONFIRM|DECLINE, comment?}` → `ChangeDto` (403 if teacher mismatch; CONFIRM requests: 409 if not pending; NOTIFY changes (DOMAIN §7): CONFIRM keeps the status, DECLINE declines a CONFIRMED change or records an objection to an APPLIED one, the same answer again → 200 unchanged, another answer once declined/objected or a cancelled change → 409; a DECLINE that would change the state once the change's pairs are over → 422 `CHANGE_LESSON_OVER` «Пара вже минула — відмовитися вже не можна.», in both modes; CONFIRM stays allowed); the same rules for `POST /api/me/changes/{id}/confirm|decline`;
`POST /api/internal/absences` `{teacherId, dateFrom, dateTo, pairs?, reasonCategory, comment?, source:"BOT"}` → 201;
`GET /api/internal/catalog/snapshot` → `{groups:[{id,code,course,subgroups}], teachers:[{id,shortName,displayName,lastName,aliases}], disciplines:[{id,shortName,name,aliases}], rooms:[{id,name,type}], specialties:[...], semesters:[...], periodKinds:[{id, code, name, effect, color, aliases, noteTemplate, active}]}` (`periodKinds`: every kind, inactive ones too);
`GET /api/internal/teachers/{id}` → `{id, lastName, firstName, middleName, shortName, displayName, cycleCommission, active, accountId, linked}` (`accountId` = `sub` of the account's tokens);
`GET /api/internal/mail-recipients?teacherId={uuid}` | `?accountId={uuid}` | `?role=ADMIN|DISPATCHER` (exactly one; `DISPATCHER` additive 15.12.2026; other roles → 400 `errors[role]`) → `[{accountId, teacherId?, displayName, username?, email?, googleLinked, roles[], enabled, revoked, demo}]`: the people accounts of `auth` an e-mail would reach (`email` = the sign-in address, lower case, `null` for accounts created by invite; `googleLinked` = Google confirmed it). Facts only: disabled, revoked and demo accounts are listed, the mail channel decides. An unknown teacher or account, a teacher without an account and an account `auth` lost → `[]`; `auth` down → 503 `identity-unavailable`.

## 5. Importer (role ADMIN or DISPATCHER; `ai/parse-absence` also SERVICE)

| Method & path | Notes |
|---|---|
| `POST /api/import/jobs` multipart `file`, `kind` (TIMETABLE_XLSX\|DISCIPLINE_PROGRAM\|CURRICULUM\|ORDER_DOCUMENT\|ACADEMIC_CALENDAR_XLSX), `semesterId?`, `options?` (json) | 202 `ImportJobDto`; 413 `payload-too-large` also when a ZIP package (XLSX, DOCX) unpacks to more than 100 MB or uses ZIP64 sizes |
| `GET /api/import/jobs?kind&status` · `GET /api/import/jobs/{id}` | `ImportJobDto {id, kind, fileName, status: UPLOADED\|PARSING\|NEEDS_REVIEW\|READY\|APPLYING\|APPLIED\|FAILED, createdAt, summary:{recognized, unknown, conflicts, warnings, nothingToApply?}, report:[ReportRow], draft:json, ai:{model, inputTokens, outputTokens, costUsd}?, options?, mappings?, result?, canApply, version?, error?}` (lists omit draft, options, mappings, result) |
| `PUT /api/import/jobs/{id}/mappings` `{mappings:[{type: TEACHER\|DISCIPLINE\|GROUP\|ROOM, raw, targetId? , createNew?:{...}, addAlias:bool}]}` | re-normalizes, returns job; `addAlias` saves the spelling in the catalog on apply for every kind with a catalog step; a spelling over 100 characters or an elective placeholder of a curriculum comes back with `addAlias: false` |
| `PUT /api/import/jobs/{id}/draft` (ORDER_DOCUMENT) `{version, number, kind, date, …, rows:[…], notes, …}` | reviewed rows replace the draft; AI-read orders cannot be applied before this |
| `PUT /api/import/jobs/{id}/options` `{version, options:{groupCodes?, hoursPerWeek?, versionName?, …}}` | new application parameters (same validation as upload; `sheet`/`semesterNumber` cannot change), report rebuilt, returns job |
| `POST /api/import/jobs/{id}/apply` | 202 → APPLIED with core result ids |
| `POST /api/import/ai/parse-absence` `{text, teacherId?, today}` | `{dateFrom, dateTo, pairs?, reasonCategory, confidence, clarification?}` |
| `GET /api/import/ai/usage` | `{today:{calls, inputTokens, outputTokens, costUsd}, dailyBudgetUsd, remainingUsd, model:{text,vision}, enabled}` |
`ReportRow {severity: OK|INFO|WARN|ERROR, type, raw?, matched?:{id,label,score}, suggestions:[{id,label,score}], location?, message, mappable?, creatable?}`
(`raw` and `location` are absent on rows without a value or place: import options, the calendar's «Буде створено…»
summary, a program's AI warnings; additive `mappable: false` marks a TEACHER/DISCIPLINE/GROUP/ROOM remark of parsing or
readiness that is not a draft entity, so it takes no `mappings[]` decision; additive `creatable: false`
when the import cannot create a record for the value, `createNew` is refused with 400, otherwise absent; additive `summary.nothingToApply: true`
when core's last dry-run of an academic calendar finds nothing to change, also in the job list.)
(`type` adds `PERIOD_KIND`, `PERIOD` for ACADEMIC_CALENDAR_XLSX; a code of a kind with effect ONLINE is a blocking ERROR `PERIOD_KIND`
until skipped, because the file has no study mode.) ACADEMIC_CALENDAR_XLSX (графік освітнього процесу): XLSX only,
`semesterId` ignored; options `{sheet?, academicYear?, skipCodes?, skipGroups?, titles?, rooms?}` (defaults: НС «Основи національного
спротиву», room «401»); draft `{academicYear, sheet, groups, codes, legend, periods, groupSemesters, check}` (`check` = core's last dry
run); one apply step `calendar` → `POST /api/admin/import/calendar-periods` with `Idempotency-Key: import-job:<id>:calendar`
(re-sendable; 409 `conflicts[]` → back to NEEDS_REVIEW). Details: `docs/modules/importer.md`.

## 6. Notification (role ADMIN unless stated)

System area (Telegram and e-mail admin): every `/api/notify/**` row without its own roles below is `GET` for ADMIN
and DISPATCHER, any change (`DELETE`, `PATCH`, `POST`) ADMIN only, DISPATCHER → 403 (15.12.2026).

| Method & path | Notes |
|---|---|
| `GET /api/notify/bot` | `{username, link, mode: POLLING\|WEBHOOK, connected}` (+ `problem`, `enabled`: false while the bot is switched off, `TELEGRAM_ENABLED`; `connected: false` after three failed polls in a row, the reason is in `problem`) |
| `GET /api/notify/bindings` · `DELETE /api/notify/bindings/{id}` | `[{id, type: GROUP_CHAT\|TEACHER\|ADMIN_CHAT\|SUBSCRIBER, chatId(masked), title, groupId?, teacherId?, createdAt}]` (+ `groupCode`, `digestEnabled`, `telegramAccount`) |
| `PATCH /api/notify/bindings/{id}` `{digestEnabled}` (round 7) | 200 `BindingDto`; morning schedule at 07:30 for GROUP_CHAT/SUBSCRIBER only, else 422 `digest-not-supported`; 404 unknown; 400 `errors[digestEnabled]`; 409 `TELEGRAM_DISABLED` while the bot is off |
| `POST /api/notify/bindings/codes` `{type, groupId?, teacherId?}` (ADMIN; TEACHER and DISPATCHER may create only their own TEACHER code, other types → 403) | `{code, deepLink, expiresAt}`; TEACHER and ADMIN_CHAT codes expire in 15 min, others in 24 h; 409 `TELEGRAM_DISABLED` while the bot is off; 403 when the caller's account is disabled, revoked or no longer ADMIN (for an ADMIN token), 503 when it cannot be checked |
| `GET /api/notify/bindings/me` (TEACHER, ADMIN or DISPATCHER with a linked teacher) | `{teacherId, teacherName, bound, binding?: BindingDto, botUsername, botLink}`; 422 `teacher-not-linked` |
| `DELETE /api/notify/bindings/me` (TEACHER, ADMIN or DISPATCHER with a linked teacher) | 204: the caller's own TEACHER chat is unlinked (also when none); 422 `teacher-not-linked` |
| `GET /api/notify/deliveries?orderId&status` | delivery log; `lesson:{date, pair, pairTo?, groupCode}?` names the pair a message about a substitution is about |
| `POST /api/notify/test` | sends a test message to `TELEGRAM_OWNER_CHAT_ID` → `DeliveryDto`; 503 `TELEGRAM_DISABLED` while the bot is off, 422 `owner-chat-missing`, 502 when Telegram refuses the message |
| `GET /api/notify/email/me` (TEACHER, ADMIN, DISPATCHER; the account is the token's `sub`) | `{channel:{enabled, reason?}, address?, addressStatus: VERIFIED\|UNVERIFIED\|MISSING, verifiedBy?: GOOGLE\|TRUSTED_DOMAIN, enabled, version?, kinds:[{kind, audience: TEACHER\|ADMIN, label, description, enabled, defaultEnabled, switchable}]}`: own e-mail settings; teacher kinds for an account linked to a teacher, dispatcher kinds (`audience: ADMIN`) for ADMIN and DISPATCHER; a kind's `enabled` is the person's choice and is kept while the master `enabled` is off (a letter goes only when both are on); 503 core down |
| `PUT /api/notify/email/me` `{enabled, kinds?: {KIND: bool}, version?}` (TEACHER, ADMIN, DISPATCHER) | 200 the same; 400 `errors[enabled]`, `errors[kinds.X]` (unknown kind); 422 `email-kind-not-allowed`; 409 outdated `version` |
| `POST /api/notify/email/me/test` (TEACHER, ADMIN, DISPATCHER) | 202 `{status: "QUEUED"}`: a test letter to the caller's own verified address; 422 `email-account-inactive` (disabled, revoked or demo account) \| `email-missing` \| `email-not-verified`; 503 `email-disabled`; 429 `email-test-limit` (3 an hour) |
| `GET /api/notify/email/status` | `{enabled, mode: OFF\|DEV_CATCHER\|SMTP, host, port, from, replyTo, tls: STARTTLS\|SSL\|NONE, problem?}` (never the SMTP username or password) |
| `GET /api/notify/email/reach?teacherId=…&mode=NOTIFY\|CONFIRM` (ADMIN, DISPATCHER; 1–20 `teacherId`) | `[{teacherId, reached, obstacle: NO_ACCOUNT\|NO_ADDRESS\|UNVERIFIED\|OPTED_OUT\|MAIL_OFF\|null}]`: whether a letter about a change (`NOTIFY`, default) or a request to confirm it (`CONFIRM`) reaches the teacher; 503 when the accounts cannot be read |
| `GET /api/notify/email/deliveries?status&kind&page&size` | letter log, newest first: page of `{id, kind, to (masked), accountName, subject, status: QUEUED\|RETRYING\|SENT\|FAILED\|SUPERSEDED\|NOT_NEEDED, attempts, error, createdAt, sentAt, nextAttemptAt}` |
| `GET /api/notify/events/dead-letters` (ADMIN, DISPATCHER read) | `{queue, count}`: events in `notification.q.events.dlq` (failed every retry); 503 when RabbitMQ cannot be asked |
| `POST /api/notify/events/dead-letters/replay` (ADMIN) | `{replayed}`: moves the messages now in the DLQ back to `notification.q.events`, each once; 503 when RabbitMQ cannot be asked |
| `GET /api/documents/orders/{orderId}.{docx\|pdf\|png}` (public for PUBLISHED orders; visitors only for orders dated from core's `publicHistoryFrom`, else 404 `history-not-public`; ADMIN, DISPATCHER or TEACHER token: any; `Vary: Authorization`, staff answers `private`; core unreachable for a past-dated order of a visitor → 503). `?revision=N` (optional): an order corrected to revision N whose event has not come yet → 404 `not-found`, so a page never shows the old file under the new revision. `Cache-Control: no-cache` with an `ETag` | file |
| `POST /api/documents/orders/render?format=docx\|pdf\|png` body `OrderPayload` (ADMIN, DISPATCHER; drafts) | file |

## 7. Events (exchange `rozklad.events`, topic; JSON; every payload has `eventId`, `occurredAt`, `version`=1)

Records live in `libs/contracts` (`ua.vtc.rozklad.contracts.events`).

| Routing key | Producer → consumers | Payload (besides envelope) |
|---|---|---|
| `timetable.version.published` | core → notification | `versionId, semesterId, effectiveFrom, name` |
| `schedule.changed` | core → notification | `dates:[date], groupIds:[uuid], teacherIds:[uuid], reason` (cache invalidation) |
| `generation.requested` | core → scheduler | `jobId, semesterId, timeLimitSeconds?, weights, problem: ProblemSnapshot` (`timeLimitSeconds` positive = the old fixed limit; absent/null = auto mode, additive: deploy the scheduler before core) |
| `generation.cancel` | core → scheduler | `jobId` |
| `generation.progress` | scheduler → core | `jobId, elapsedMs, hardScore, softScore` |
| `generation.completed` | scheduler → core | `jobId, status SOLVED\|FAILED\|CANCELLED, hardScore, softScore, assignments:[{unitId, weekday, pair, parity, roomId}], analysis:[{constraint, matchCount, score, constraintId?, bonus?, scopeMatchCount?}], error?, stopReason?` (additive, genfix: `constraintId` ASCII id, `bonus` true for reward rows, absent = false; `scopeMatchCount` matches involving a free unit, absent = unknown → use `matchCount`; additive, auto mode: `stopReason` `NO_IMPROVEMENT\|TIME_LIMIT\|SAFETY_CAP\|STOPPED` for a job with a timetable, absent otherwise and from older schedulers; a CANCELLED completion with assignments is the best timetable of a stopped job, which core keeps as a draft; additive, base score: `baseScore?:{hardScore, softScore}` the solver's score of the starting timetable (base version, warm-started) under the run's own weights and settings before solving, units without a starting place count for nothing; absent for a run from scratch, without a timetable and from older schedulers) |
| `substitution.confirmation-requested` | core → notification | `changeId, teacherId, date, pair, startsAt, endsAt, groupCode, subgroup, disciplineName (what the teacher teaches: the new discipline of REPLACE_DISCIPLINE), originalTeacherName, roomName?, deadline?` (MERGE_SUBGROUPS: `subgroup` 0 — the teacher takes the whole group) + additive (round 7, nullable) `mode: CONFIRM\|NOTIFY` (null = CONFIRM; NOTIFY has no deadline), `kind`, `originalDisciplineName`, `reasonCode`; + additive (22.12.2026, nullable) `pairTo`: the last pair of a change over several pairs (null = one pair; `startsAt` is the bell of `pair`, `endsAt` of `pairTo`); sent again with the same `changeId` after a reminder or a room edit of a pending request or a NOTIFY notice in force |
| `substitution.details-changed` | core → notification | `changeId, teacherId, date, pair, startsAt?, endsAt?, groupCode, subgroup, disciplineName, originalTeacherName?, roomName?, kind, originalDisciplineName?, reasonCode?, pairTo?` (the fields mean the same as in `confirmation-requested`; no `mode`, no `deadline`) — information only: what the teacher reads about a CONFIRM request already CONFIRMED changed (the dispatcher gave it a new room); nothing to answer, the change stays CONFIRMED with its answer |
| `substitution.teacher-replied` | core → notification | `changeId, teacherId, decision: CONFIRM\|DECLINE, status, date, pair, groupCode, pairTo?` — a NOTIFY answer that kept the status: «Добре», or «Не можу» on an APPLIED change (objection, admin chats are told a correction is needed) |
| `substitution.status-changed` | core → notification | `changeId, status, teacherId, date, groupCode` (edit bot message / notify admins) |
| `absence.reported` | core → notification | `absenceId, teacherId, teacherName, dateFrom, dateTo, pairs, source, actorAccountId?` (additive, 07.12.2026: the absent teacher's own account when he registered it himself, otherwise `null`; the dispatchers' letter skips it), `affectedLessons?` (additive, 22.12.2026: the teacher's own lessons in the absence plus the ones he was to take over by an open change, counted when it is reported; `0` = the letter and the bot message say that no substitutions are needed, `null`/absent = not known, the text asks for them as before) |
| `absence.cancelled` | core → notification | `absenceId, teacherId, teacherName, dateFrom, dateTo, pairs, cancelledBy: WEB\|ADMIN` (additive, 03.12.2026), `actorAccountId?` (additive, 07.12.2026) — only on a real active → cancelled transition; no reason or comment |
| `teacher.access-revoked` | core → notification | `teacherId` (new event, 22.12.2026) — an administrator revoked the account linked to this teacher in «Доступи». notification unlinks the teacher's Telegram chat (and tells the chat so) and deletes his unused binding codes; restoring the account does not link the chat again |
| `order.published` | core → notification | `OrderPayload` (all fields of `OrderDto` + `semesterName`, `affectedGroups:[{groupId, code}]`, `affectedTeachers:[{teacherId, name}]`; additive 15.12.2026: `revision?`, `correction?: {added:[Item], removed:[Item]}` — a corrected order is sent again with the same `id` and `number`, the whole new rows and, in `correction`, only the rows added or changed (new ids) and removed (id `null`); `affected*` then cover only those rows; absent/`null` = a first publication; additive 22.12.2026: `Item.lessonTeacher?` — the teacher of the lesson a ROOM_CHANGE row moves (it prints no teacher), so the consumer finds the teacher's own rows) |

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
