# Substitutions, orders and accounting (core)

Daily work of the dispatcher: a teacher is absent → the affected lessons get ranked options →
changes are confirmed by the substitute teachers → the confirmed changes of a date become the
order (розпорядження) → publication applies them to the dated lessons and hands the order to
notification (e-mail to the affected teachers; Telegram only with the bot on, diploma) → accounting compares the plan with the lessons. Rules: DOMAIN §7–§9; contracts:
CONTRACTS §1–§4, §7; deviations: `docs/CHANGELOG-CONTRACTS.md` («Substitutions, orders, accounting»).

## 1. Modules and dependencies

```
accounting  ← substitution ← order
    ▲              │           │
    └── TeacherActivityProvider (interface in accounting, implemented in substitution)
```

| Module | Owns | Public API (base package) |
|---|---|---|
| `accounting` | plan/fact/forecast, teacher statistics endpoint | `AccountingQueries`, `DisciplineProgress`, `AccountingStatus`, `TeacherActivityProvider`, `TeacherActivity` |
| `substitution` | absences, affected lessons, options, changes, confirmations, reminders, preferences | `ChangePublication` (apply changes on publication), `SubstitutionOverview` (dashboard figures), entities and repositories |
| `order` | drafts, rows, numbering, publication, amendments, public changes, dashboard | entities and repositories |

* substitution needs accounting (REPLACE_DISCIPLINE prefers disciplines behind plan, skips finished
  ones), so accounting must not depend on substitution: the teacher statistics read changes through
  `TeacherActivityProvider`, an interface that accounting declares and substitution implements.
* The dashboard lives in `order`: it is the only module of the daily workflow that may read both
  substitutions and orders without a cycle.
* Integration: the calendar is read only through `calendar.CalendarQueries`. `SubstitutionCalendar`,
  `OrderCalendar` and `AccountingCalendar` are thin adapters that add the modules' 422 messages
  (no repository access, no own parity or bell rules). Settings come from `settings.SettingsService`
  (the module readers `SubstitutionSettings`, `OrderSettings`, `AccountingSettings` were removed; the
  confirmation timeout default is the settings default, 120 min). `LessonView`s come from
  `timetable.ScheduleQueries` (the module's own mapping was removed), refs are `catalog.*Ref`
  (`shared.ref` and `shared.time.StudyWeeks` were removed), `ReasonCode` moved to `shared.domain`
  with the printing rule shared with timetable.
* Shared files: `shared.text.UkrainianText` (weekday/month names, plural forms, collator; also the
  schedule labels merged from timetable), `shared.sse.SseAfterCommit` (SSE after commit).

## 2. Endpoints

| Path | Who | What |
|---|---|---|
| `GET/POST /api/admin/absences`, `GET/PUT/DELETE /{id}`, `GET /{id}/affected` | ADMIN | absences; list = active absences overlapping `[from, to]` (default today + 31 days) |
| `GET /api/admin/lessons/{lessonId}/options` | ADMIN | ranked options of a SCHEDULED lesson (band, recommended, suggested room, decliners, past) |
| `GET /api/admin/lessons/{lessonId}/teacher-availability?q=` | ADMIN | every active teacher's state at the lesson's pair (manual «Інший викладач…») |
| `GET /api/admin/absences/{id}/plan?date=` | ADMIN | day plan: a proposal per undecided lesson, nothing created |
| `GET/POST /api/admin/changes`, `POST /batch`, `GET/PUT/DELETE /{id}`, `POST /{id}/request-confirmation`, `POST /{id}/confirm` | ADMIN | changes and their workflow; `batch` = several changes in one transaction |
| `GET /api/admin/orders`, `GET /draft?date=`, `GET /{id}`, `PUT /{id}/notes`, `POST /{id}/publish` | ADMIN | orders |
| `POST /api/admin/import/changes` | ADMIN, SERVICE_IMPORTER | a paper order becomes a published order of record (text only, nothing applied or sent); a repeat → the stored one, `created:false` |
| `GET /api/admin/dashboard?date` | ADMIN | daily figures and alerts |
| `GET /api/admin/accounting?semesterId&groupId`, `GET /api/admin/accounting/theory?semesterId&groupId`, `GET /api/admin/accounting/teachers?month=2026-10` | ADMIN | accounting |
| `GET /api/public/changes?date` | anyone | published changes of a date; a visitor's date before `publicHistoryFrom` (today − `changesHistoryDays`) → 404 `history-not-public`, staff tokens see every date; `Vary: Authorization`; staff answers `Cache-Control: no-cache, private` (as schedules), a visitor's sets none of its own (Spring Security's `no-cache, no-store, max-age=0, must-revalidate`) |
| `GET /api/me/changes?status`, `POST /api/me/changes/{id}/confirm\|decline` | TEACHER/ADMIN with a linked teacher | «мої заміни» |
| `GET/POST /api/me/absences`, `DELETE /api/me/absences/{id}` | same | own absences (cancel only before they start); a report starts today to 90 days ahead (422 `ABSENCE_IN_PAST` / `ABSENCE_TOO_FAR`) and one teacher reports at most 10 absences in 24 hours, cancelled ones included (422 `ABSENCE_LIMIT`); a teacher marked inactive reports nothing himself (422 `TEACHER_INACTIVE`); the bot (`POST /api/internal/absences`) has the same limits, the dispatcher none |
| `GET/PUT /api/me/preferences?semesterId` | same | unwanted/unavailable grid (PUT replaces it) |
| `POST /api/internal/changes/{id}/reply`, `POST /api/internal/absences` | SERVICE | Telegram bot |

The bot (`/api/internal/changes|absences`) is off in the coursework (`TELEGRAM_ENABLED`); teachers answer in the
cabinet and get letters.

The account of a teacher is found by `teacher.account_id = sub`; an account without a
teacher gets 403 on `/api/me/*`.

## 3. Changes (DOMAIN §7)

* **Kinds and required fields** — `ChangeKindRules` (400 per field): REPLACE_TEACHER (lesson + new
  teacher, the discipline stays), REPLACE_DISCIPLINE (lesson + discipline + teacher), SWAP (lesson +
  another lesson of the same cohort — a later one, or for a future day also an earlier one; its discipline and
  teacher move into the slot), MERGE_SUBGROUPS (lesson + `swapLessonId` = the same discipline's lesson of another
  subgroup at the pair; its teacher takes both subgroups as one whole-group lesson in his room), CANCEL (lesson),
  ROOM_CHANGE (lesson + room), DISCIPLINE_FINISHED (lesson, reason FINISHED, optional discipline +
  teacher), ADDITIONAL (date, pairs, discipline, teacher), BLOCK (date, pair range, discipline, optional
  teacher; replaces every lesson of the cohort in the range). Ranges only for BLOCK and ADDITIONAL.
* **«Вичит.» lasts until the end of the semester** (DOMAIN §7) — when a DISCIPLINE_FINISHED change is applied
  (`ChangeApplier` → `FinishedDisciplineLessons`), besides its own pair every later base-timetable lesson
  (origin TEMPLATE, no `change_id`, still SCHEDULED, date after the change's) of the same group and discipline in
  the original's semester is cancelled: for a subgroup lesson only that subgroup's, for a whole-group lesson those
  of every cohort. Lessons another decision is about (DRAFT, PENDING, CONFIRMED or DECLINED change naming them as
  original or swap lesson) and lessons created by changes are left alone; a later ADDITIONAL pair of the discipline
  is published as usual. The rows are locked (`LessonRepository.lockTimetableLessonsAfter`, `FOR UPDATE`) before
  the open decisions are read, the cancelled lessons are linked in `change_replaced_lesson` (views show the change
  and its «Вичит.» as their reason, republications and calendar edits keep them cancelled) and their dates and
  teachers go into `schedule.changed` / the order's affected teachers. A finished discipline is not a missed pair
  in teacher statistics. Without a DISCIPLINE_FINISHED change the publication runs no extra statement.
* **Split into subgroups** (DOMAIN §7, migration `V1_813`) — REPLACE_DISCIPLINE with `secondTeacherId`
  (+ optional `secondRoomId`; `secondRoomId` alone or `secondTeacherId` on another kind → 400 from
  `ChangeKindRules`). `ChangeCommands.splitIntoSubgroups`: a whole-group lesson only, the group has subgroups 1 and 2
  (catalog or timetable), two different teachers (400 on `secondTeacherId`). `ChangeEffectPlanner.split` cancels the
  lesson and plans subgroup 1 (new teacher, `newRoomId` or the lesson's room, which the cancelled lesson frees) and
  subgroup 2 (second teacher, `secondRoomId` or none); `DatedSlotChecker` checks both as usual (two subgroups in one
  room only within `maxParallel`). Every reader of «whom does the change assign» uses `Change.assignedTeacherIds()` /
  `assigns(id)`: open-change promises in `DatedSlotChecker` (teacher and `secondRoomId`), `TeacherAvailability` and
  `OptionsGatherer` busy maps and cover burden, `AbsentSubstitutes` (either teacher absent → 409 UNAVAILABLE),
  `AffectedLessons`, `DailySubstitutionSummary.absentSubstitutes`, «Мої заміни»
  (`ChangeRepository.findAllAssignedTo`), SSE `change.updated` to both teachers, `ChangeApplier` (both get the order
  and `schedule.changed`), statistics (`ChangeLineage.takingOver`: one substitution each, undone per teacher).
  The split is always AUTO (`ChangeWorkflow.open`): `substitution.confirmation-requested` / `details-changed` name one
  teacher and notification keeps one request per change, so nobody is asked; «Нагадати» → 422
  `CHANGE_SPLIT_SUBGROUPS`, an answer of either teacher → 409 (another teacher → 403). `PUT` keeps
  `second_*` untouched. Order row (`ChangeRows.bySubgroup`): «Гарболінська/Прокопчук», «6/12» («6/» without a
  room for subgroup 2, one value when both match). `ChangeDto.secondSubgroup` = subgroup 2's side. Test:
  `SplitIntoSubgroupsIT`, `ChangeRowsTest`, `ChangeKindRulesTest`.
* **Joining subgroups** (DOMAIN §7, migration `V1_814`) — the reverse: REPLACE_DISCIPLINE of a subgroup lesson with
  `joinLessonId`, stored in `change.swap_lesson_id` (`Change.getJoinLessonId()` / `joinsSubgroups()`; the CHECK now
  allows the column for REPLACE_DISCIPLINE with `subgroup_number = 0` and no second teacher). `ChangeKindRules`: 400
  on `joinLessonId` for another kind, together with `secondTeacherId`, or equal to `originalLessonId`.
  `ChangeCommands.joinSubgroups`: the original is a subgroup lesson, the joined one another subgroup's lesson of the
  group-day at the same pair (400 on `joinLessonId`), still SCHEDULED (409); the cohort is 0 and the substitute's
  usual room is not looked up. `ChangeEffectPlanner.join` cancels both lessons and plans one whole-group lesson
  (`newRoomId` or the original's room, out of the stream). Everything that reads `getSwapLessonId()` as «the second
  lesson the change decides about» covers the joined lesson unchanged: `requireNoCompetingDecision` (409 both ways),
  `FreedLessons` / `DatedSlotChecker` (its teacher is free), `ChangeApplier` (one decision per lesson; its teacher
  gets the order), `FinishedDisciplineLessons`, the schedule and materialization SQL. Added for the joined lesson:
  `LessonDecisions` (decided by the join, read from the date's live changes it already loads, no new statement),
  `ChangeLineage.joinedTeacherOf` / `joinedSourceOf` (same lesson read as the originals) and statistics (its teacher
  misses one pair unless the change assigns him; a substitute's cover on it is undone). Order row
  (`ChangeRows.joinedText`): subgroup 0, «Ін.мова | Крисак Л./Харченко О.» (subgroup 1 first, equal values once).
  `ChangeDto.joinLessonId` + `joinedOriginal`. Test: `JoinSubgroupsIT`, `ChangeRowsTest`, `ChangeKindRulesTest`.
* **Validation on create** — the lesson must belong to the requested group/date/pair and still be
  SCHEDULED; dates of ADDITIONAL/BLOCK must be study days of a semester without a holiday or practice
  of the group (422); one open decision per lesson (409; a block may cover a lesson whose other
  decision only cancels it — order №35 has «1ТК1 1-4 ЗУ» and «1ТК1 1 Пари не буде»); conflicts of
  the lessons the change would create (409 `conflicts[]`, `DatedSlotChecker`). SOFT (owner's rule, 15.12.2026):
  capacity < group size and a room of another type than the load item requires — without `acceptWarnings: true`
  they refuse the change with 409 `schedule-conflict` listing only them (`severity: SOFT`), with it the change is
  saved; `requestConfirmation` of a DRAFT/DECLINED change and publication (`ChangeApplier`) do not block on them,
  and a `PUT` that keeps the room does not ask again. HARD, refused with or without the flag (the response lists the
  soft ones too): teacher, cohort, exclusive room or `maxParallel`, UNAVAILABLE (only for a teacher who takes
  the pair: a teacher who keeps his own pair — ROOM_CHANGE, the partner of MERGE_SUBGROUPS, DISCIPLINE_FINISHED
  without a substitute — is never refused because of his own grid, also at publication); pending/confirmed
  changes count as occupying their slots, and a lesson another open change takes away (its original or
  moved/merged lesson, not a room change; for a BLOCK every lesson of its group and cohort at its pairs) no longer
  holds its teacher. Its room is free only when nothing takes its place (`FreedLessons.withTheirRoom`: CANCEL,
  DISCIPLINE_FINISHED without a replacement); `OptionsGatherer.roomFree` counts the same. Shift windows are not
  enforced (real orders put extra pairs outside them): any pair 1–8, also at publication and when a later timetable republication re-checks the
  lessons kept from changes (`ShiftWindowRule` skips dated lessons, round 7). Decisions about one group-day
  are serialized by `lockGroupDay`.
* **Substitute's room** (round 7, DOMAIN §5/§7) — REPLACE_DISCIPLINE without `newRoomId`: `ChangeCommands.create`
  asks `effect.SubstituteRooms.usualFreeRoom(lesson, teacherId, disciplineId, ownChangeId)`: the substitute's usual
  room for the discipline in the group (`TeacherRoomQueries.published` → `TeacherRooms.forGroup`) when it differs
  from the lesson's room and `DatedSlotChecker.roomConflicts` finds no conflict at all (occupancy with open changes,
  and the soft capacity and room type warnings too: the automatic choice takes only a room that fits); then it
  becomes `newRoomId`. Otherwise `newRoomId` stays null and the lesson keeps its room — there is
  no warning field on `ChangeDto`, `new.room` shows the result. Online lessons keep their room. A given `newRoomId`
  wins. The recommender's `suggestedRoom` takes the room from the same `TeacherRooms.forGroup` (one statement for
  the whole pool) and counts its occupancy the way `roomConflicts` does (every lesson in the room that is not
  online or taken off without a replacement plus every open change moving a pair into it, against `maxParallel`), so
  the room offered in the options is the room `POST /changes` would choose, also for a shared room such as the sports hall. Test:
  `SubstituteRoomIT`.
* **Approval** (`ChangeWorkflow.open`, DOMAIN §7) — `substitution.approvalMode` decides for a change that
  assigns a teacher: NOTIFY (default) DRAFT → CONFIRMED, no deadline, `substitution.status-changed` plus
  `substitution.confirmation-requested` with `mode = NOTIFY` (the teacher is informed); CONFIRM DRAFT →
  PENDING_CONFIRMATION, deadline = now + `substitution.confirmTimeoutMinutes` (default 120), the request;
  AUTO DRAFT → CONFIRMED without a message. Without a teacher (CANCEL, ROOM_CHANGE, finished without
  replacement) always AUTO. The column `approval_mode` stores how the change was approved.
* **Transitions** (`ChangeStatusMachine`, illegal → 422 `CHANGE_ILLEGAL_TRANSITION`):
  DRAFT → PENDING/CONFIRMED/CANCELLED; PENDING → CONFIRMED/DECLINED/CANCELLED; CONFIRMED →
  APPLIED/CANCELLED; DECLINED → PENDING (ask again)/CANCELLED; APPLIED, CANCELLED final. CONFIRMED →
  DECLINED is not in the table: only the informed teacher of a NOTIFY change takes it
  (`ChangeWorkflow.declineAssigned`, `requireTeacherDecline`). Every transition writes `change_history`
  (creation is one entry `null → status`), publishes `substitution.status-changed` (into PENDING:
  `substitution.confirmation-requested` instead) and pushes SSE `change.updated` (ChangeDto) to ADMIN and to
  the assigned teacher after commit. A declined or cancelled change refreshes its group-day lessons
  (`DatedLessonRefresh`).
* **Teacher's answer** (`ChangeReplies`, cabinet and bot): only the assigned teacher (403). The answer takes
  the date lock first and only then reads the change (`findDateById`), so an answer racing with a publication
  sees the published state. CONFIRM request: only while PENDING (409). NOTIFY change: «Добре» on CONFIRMED or
  APPLIED → `teacher_answer = CONFIRM`, history entry with the same status on both sides, event
  `substitution.teacher-replied`; «Не можу» on CONFIRMED → DECLINED; «Не можу» on APPLIED → objection
  (`teacher_answer = DECLINE`, history APPLIED → APPLIED «… потрібне виправлення», `teacher-replied`), the order is
  never undone; the same answer again → 200 without a new entry or event; another answer after a decline or an
  objection, or on a cancelled change → 409. Actor in the history: the username, or «Кренцін М.Д. (Telegram)».
  `NotifyApprovalIT` covers every path, the race of «Не можу» with the publication and parallel answers with a
  cancel.
* **Dispatcher actions** — `confirm` instead of the teacher (DRAFT/PENDING; a declined change must be
  asked again or replaced: 422 `CHANGE_DECLINED`); `request-confirmation` starts a new round;
  `PUT` edits only the room and the reason (another teacher or discipline = cancel and create a new
  change, so the teacher who was asked gets «скасовано»), optimistic locking with `version`; a new room of a
  change whose teacher was already told (PENDING request, or NOTIFY and CONFIRMED) publishes
  `substitution.confirmation-requested` again (same change id, mode and deadline) with the new room — the
  notification service sees that the details changed and sends «✏️ Заміну змінено» with the new room and the
  same deadline instead of a reminder (`docs/modules/notification.md` §3);
  a new room of a CONFIRM request already CONFIRMED (by the teacher or for him) is never asked again: core publishes
  `substitution.details-changed` (the teacher's details with the new room, no mode, no deadline), notification sends
  an info-only «✏️ Заміну змінено» without buttons, and the change stays CONFIRMED with its answer
  (`NotifyApprovalIT.newRoomOfAConfirmedRequestIsAnInfoOnlyUpdate`); in every case the room counts as changed only
  when the room the teacher reads (the new one, or the lesson's own) changes;
  `DELETE` cancels (idempotent; APPLIED → 422).
* **Reminders** — `ConfirmationReminders` runs every `app.substitution.reminder-check-interval`
  (PT1M): a pending change past its deadline gets `reminded_at` and the confirmation request is sent
  again (same change id, the passed deadline) plus SSE; exactly once per confirmation round
  (column + optimistic lock).
* **Absences** — overlapping absences of one teacher are rejected (409); cancelling an absence or
  shrinking it cancels its changes that are no longer needed (history «Пара більше не входить у відсутність»,
  `status-changed`), the others stay; a teacher cancels only his own absence (403) and only before it starts
  (422 `ABSENCE_STARTED`); `absence.reported` carries no reason or
  comment; a real active → cancelled transition publishes `absence.cancelled` (`cancelledBy` ADMIN from
  `DELETE /api/admin/absences/{id}`, WEB from `DELETE /api/me/absences/{id}`; cancelling an already cancelled
  absence again is silent), and notification tells dispatchers only about the teacher's own cancel. Changes in
  status DRAFT, PENDING_CONFIRMATION, CONFIRMED or DECLINED made for the absence are cancelled; APPLIED ones (in a
  published order) stay, and `AbsenceDto.hasPublishedChanges` says so (one query per list,
  `ChangeRepository.findAbsenceIdsWithApplied`); SSE `absence.created` / `absence.updated` carry
  `AbsenceDto.Summary` (no reason/comment).
  A change with an original lesson is attached only to an absence of the lesson's teacher that covers its date and pair
  (422 `ABSENCE_MISMATCH`); a lesson without a teacher takes none.
* **Lock order** — teacher of the absence (`AbsenceRepository.lockTeacher`, report and edit) → rows of the absences →
  dates of the changes in ascending order (`ChangeRepository.lockDecisionsOf`) → lessons of the group-day
  (`lockGroupDay`) → changes. A decision made while its absence is cancelled or shortened: `create` / `createAll` lock
  the absences they answer first (`lockForDecisions`, `FOR SHARE`, by id), `AbsenceService.cancel` / `cancelOwn` /
  `update` read theirs with `lockById` before they look for its changes. So the cancellation waits for a decision being
  made and cancels it too, or the decision waits and gets the usual 422 `ABSENCE_CANCELLED` (`ABSENCE_MISMATCH` for a
  pair the absence lost). The other order (date, then absence) deadlocks. Test: `AbsenceDecisionRaceIT`.
* **Decision of a lesson** (`LessonDecisions`: affected lessons, dashboard, day plan) — a live change (open or
  applied) wins over declined ones whatever their age, so a declined change asked again is the decision even
  when a newer change of the lesson was declined meanwhile; only a lesson whose changes are all declined needs a
  decision (the newest decline is shown). The dashboard's decline alert disappears for the same reason.
  A live change is also the decision of its second lesson (`swapLessonId`: SWAP, MERGE_SUBGROUPS, join); a declined one
  is not. An open BLOCK decides the lessons it covers, a published one only those it took off. An open change that keeps
  the absent teacher in his lesson (ROOM_CHANGE, or another discipline he teaches himself) leaves it uncovered
  (`LessonDecisions.leavesUncovered`: `uncoveredLessons`, and `undecidedLessons` unless it is pending); it is cancelled
  before a cover is created (the 409 says so). `ChangeDto.assignedTeacherAbsent` marks open changes whose assigned
  teacher is absent. Test: `LessonDecisionsIT`.

## 4. Ranking (`OptionsGatherer` → `OptionRanker`, pure; DOMAIN §7)

* **Gathering** (`OptionsGatherer.forDay(date, lessons)`, the per-lesson endpoint is a day with one lesson): one
  query each for the day's lessons, open changes, absences, the weekday's preferences, declines
  (`OptionsDeclines`), the six-week cover ledger (+ one lineage lookup, `ChangeLineage` shared with the teacher
  statistics; it also reads the lessons created beside a block of the same group and day, to see what the block
  took), weekly hours of the pool's teachers and the usual rooms; per group the load items and
  `AccountingQueries.progressOfGroup`; catalog names in three batch reads. Budget asserted in `OptionsGatheringIT`:
  ≤ 30 statements per lesson (28 measured, v1 had 49 in the same scenario), a day plan ≤ 15 + 8 per group.
* **Pool**: other disciplines of the group for the lesson's cohort, each by its own teacher (REPLACE_DISCIPLINE);
  plus MERGE_SUBGROUPS, SWAP, CANCEL. Never REPLACE_TEACHER or ADDITIONAL.
* **Order**: band (CLEAN, EASY_CANCEL, CAUTION, LAST) → kind → integer cost → oldest last cover → title. Costs,
  chips and the «recommended» rule are in DOMAIN §7; `RankingFactor` switches single factors off for the offline
  evaluation only.
* **Day plan**: `DayPlanner` (pure) over the inputs of one `forDay` read.
* **Manual list**: `TeacherAvailability` (10 statements, budget ≤ 15 in `OptionsGatheringIT`): the states at the
  pair plus one load query (`LoadItemRepository.findTeachingOfGroupOrDiscipline`: teacher rows of the group's items
  and of the lesson's discipline) and one discipline read give each teacher a `relation` (DOMAIN §7).
* **Recommendation log**: `RecommendationLog` (change package) ranks the lesson before `POST /changes` and logs
  `substitution.recommendation …` after it succeeded.

## 5. Orders (DOMAIN §8)

* **Draft** (`GET /draft?date=`, advisory lock per date): rows of all CONFIRMED changes of the date
  (`OrderRowComposer`, pure), notes of the calendar periods active on the date (until the dispatcher
  edits them: `notes_edited`), signature from `order.signatoryPosition/Name` (default «Заступник
  директора з НР» / «Микола ПОЛІЩУК»), labels «ПОНЕДІЛОК» / «ЗНАМЕННИК». Rows stay untouched when the
  content did not change.
* **Rows**: REPLACEMENT, CANCELLATION («Пари не буде» on the right), ADDITIONAL («ДОДАТКОВО» on the
  left), BLOCK («1-4», the block on the left plus room) followed by AS_SCHEDULED rows («За розкладом»)
  for the group's other scheduled pairs (as order №105), FINISHED («Вичит.», right side only with a
  replacement), SWAP = replacement in the free slot + «Пари не буде» in the pair the lesson leaves,
  MERGE_SUBGROUPS (left: the absent teacher's subgroup «(п.)», right: the teacher who takes both, his room),
  ROOM_CHANGE in «ЗАМІНА АУДИТОРІЙ». Subgroups of one slot merge («Харченко О./Михальчук»,
  «304/309»), a single subgroup is marked «Крисак Л. (п.)»; one merged row takes one change of each subgroup, in creation
  order, a later change of the same subgroup prints its own row. Order: course, group code (Ukrainian
  collation), pair. Texts: discipline short name, teacher display name, room name; reasons «Відп.»,
  «Зв.зам.», «Вичит.», «Відр.», OTHER = free text; BLOCK/ADDITIONAL/ROOM_CHANGE have none.
* **Header**: `title` «РОЗПОРЯДЖЕННЯ» (draft) → «РОЗПОРЯДЖЕННЯ №35»; a correction keeps «РОЗПОРЯДЖЕННЯ №35»;
  amendment «ДОПОВНЕННЯ до розпорядження №35» (it takes the next number of the semester); `OrderDto.subtitle` «По коледжу про
  деякі зміни в розкладі занять», `OrderDto.dateLabel` «На 19 жовтня 2026 р.».
* **Publication** (one transaction): numbering lock (`pg_advisory_xact_lock` per semester) → the draft
  must equal the rows rebuilt from the current confirmed changes (otherwise 409 «Чернетка застаріла»)
  → `ChangePublication.apply`: plan all effects, cancel the replaced lessons, check the new ones
  (`conflicts[]` → 409, nothing published), insert lessons (origin CHANGE / ADDITIONAL / BLOCK,
  `change_id`), `SET CONSTRAINTS … IMMEDIATE`, changes → APPLIED with `order_id` → number = max + 1 →
  `order.published` (full `OrderPayload` with `semesterName`, `affectedGroups`, `affectedTeachers`),
  `schedule.changed` (ORDER_PUBLISHED), SSE `order.published` and `schedule.changed`.
* **Corrections** (DOMAIN §8, owner 15.12.2026): after an order the system published, newly confirmed changes
  of the date go into one draft of kind CORRECTION (`parent_id` = the order, no number). Its rows are rebuilt from
  every change the order applied plus the confirmed ones (`OrderDrafts.correctionChanges`), so the dispatcher sees
  the whole corrected document. With nothing confirmed and no edited notes, `GET /draft` drops the correction draft
  and returns the published order. Publishing (`OrderPublication.publishCorrection`): the stale check as above →
  `OrderCorrections.between(order, draft)` (a multiset diff of printed rows per section) → nothing confirmed, no
  differing row and the same notes → 422 `CORRECTION_EMPTY` → `ChangePublication.apply` with the order's id →
  the current version goes to `order_revision` → the order takes the draft's rows, notes and signatory,
  `revision + 1`, `corrected_at/by` → the draft is deleted → `order.published` with the same id and number,
  `revision` and `correction {added, removed}`; `affectedGroups/Teachers` = the applied changes plus the changes
  behind the differing rows. `GET /api/admin/orders/{id}/revisions` lists the earlier versions.
  Chains are not collapsed: a reverting change prints its own row next to the row it reverts.
* **Amendments** (legacy): only after an **imported** paper order do newly confirmed changes still go into a
  draft amendment with only these rows (422 `AMENDMENT_EMPTY` without rows). A legacy amendment draft after an order
  the system published is deleted by the next `GET /draft`. Published amendments keep rendering everywhere.
* **Statement budget**: the conflict check, the SSE views of the applied changes and the absent-substitute
  check read once per order (load items, preferences, calendar, absences of the date), not per row:
  `OrderPublicationIT.publicationReadsWithABoundedNumberOfStatements`, order №35 ≤ 100 statements (89 measured,
  130–160 before).
* **Public changes**: rows of the published documents of the date (main first), grouped by group. Visitors see
  the public history window and the future (`settings.PublicHistory`, owner decision 14.11.2026). A pair corrected
  several times is one row, its last state against the timetable (`CorrectedPairs`, the same story as
  `LessonViewAssembler` tells in the schedule): steps are followed through the single lesson each change created, a
  SWAP as a step of both its pairs. Merge, join, split, block and rows of both subgroups are not followed (CONTRACTS §1).
  Every row leaves the pairs a later block took over to the block's row (`CorrectedPairs.LaterBlocks`): the lesson the
  change created is cancelled, no other change of the list decided about it and a block covers it.
  Whether a cancelled pair came back is read from the lessons that take place that day (one more query, only for a
  corrected order), never guessed from the printed rows: `CorrectedPairsChainsTest` goes through every chain of up to
  four decisions about one pair.
  «Вичит.» never takes over a created lesson (`FinishedDisciplineLessons` skips them), so it needs no such rule.
* **What followed an applied change** (`ChangeViews.followers`) — `ChangeDto.supersededBy` and `currentRoom` are read
  from the chain of lessons and changes in batches. A block names no original lesson: its link is in
  `change_replaced_lesson` (`ReplacedLessons.takenBy`), asked once per list and only for cancelled lessons nobody else
  decided about. Test: `OrderPublicationIT`.

## 6. Accounting (DOMAIN §9)

Per group × discipline with load items: plan = Σ planned hours (counted by the load module over the group's theory
days — weeks off theory are not planned and not caught up, owner's rule 15.11.2026, DOMAIN §9 — unless a number was set);
rows add `hoursPerWeek` (Σ of the items) and `planSource` (AUTO, FIXED or MIXED); lessons = SCHEDULED dated lessons;
ended = earlier date, or today after the bell of the semester's profile (without a profile today's
pairs are not ended); fact/remaining × `accounting.hoursPerPair` (default 2); forecast = fact +
remaining; FINISHED (fact ≥ plan), WILL_OVERRUN (> plan + 2), WILL_UNDERRUN (< plan − 2), ON_TRACK;
`forecastFinishDate` = lesson on which the cumulative hours reach the plan. Split disciplines are
counted per cohort (subgroup k + whole-group lessons) and the cohort with the largest forecast is
reported. Suggestions: FINISHED/WILL_OVERRUN → DISCIPLINE_FINISHED for the future lessons after the
finish lesson (ids listed); WILL_UNDERRUN → ADDITIONAL with the number of pairs. Teacher statistics
(confirmed and applied changes of the month): substitutions = taking a colleague's pair (REPLACE_*,
finished with replacement), hours = pairs × hours per pair; missed = own pairs taken over, moved away
(SWAP) or cancelled. A substitution a later decision undid does not count: its pair was cancelled, given to someone else
or taken over by a block (the block's lessons in `ReplacedLessons`). An own pair stays an own pair after a new room or
a swap: a block that takes it is a missed pair; an extra pair or a substitute's pair, also a moved one, is not. Only
teachers with activity are listed.

`GET /api/admin/accounting/theory` (`AccountingTheory`): for every group with load in the semester (or `groupId`), by
course and code, `{group, semesterWeeks, theoryWeeks, numeratorWeeks, denominatorWeeks, studyDays, graphTheoryWeeks?,
offPeriods:[{id, kind:{code, name, color, effect}, title, startsOn, endsOn}]}` — why the plans are what they are, with
the academic calendar's number as a cross-check (the web warns when it differs). A constant number of queries for any
number of groups (`AccountingTheoryIT.theoryOfManyGroupsCostsNoMoreStatementsThanOfOne`); `progressOfGroup(s)` is
unchanged (plans are stored), so the options budgets did not move. Verified on the live stand (15.11.2026, read-only):
the old rule flagged 608 of 645 rows WILL_UNDERRUN; the new plan leaves 11, every one a discipline that lost two pairs
to a substitution with another discipline, and 5 WILL_OVERRUN that received them.

Numbering: `GET/PUT /api/admin/orders/numbering` (`OrderNumberingService`, table `order_numbering`, V1_602).
Without a row the semester starts at №1; `firstNumber` = 35 makes the first published order №35 (the
college's paper orders №1–34). The next number is max(last + 1, first); a first number at or below the last
used one is 422 `ORDER_NUMBER_USED` (numbers never go back or repeat).

## 7. Configuration

| Key | Default | Meaning |
|---|---|---|
| setting `substitution.approvalMode` | NOTIFY | NOTIFY (assign and inform), CONFIRM (ask and wait) or AUTO (assign silently) |
| setting `substitution.confirmTimeoutMinutes` | 120 | deadline of a confirmation round (CONFIRM only) |
| setting `order.signatoryPosition` / `order.signatoryName` | «Заступник директора з НР» / «Микола ПОЛІЩУК» | signature |
| setting `accounting.hoursPerPair` | 2 | academic hours per pair |
| `app.substitution.reminder-check-interval` (`SUBSTITUTION_REMINDER_INTERVAL`) | PT1M | reminder job period |

A stored setting of a wrong type fails loudly (IllegalStateException), it is never silently replaced.
Migrations: `V1_501` (`change.swap_lesson_id`, `change.reminded_at`), `V1_601`
(`order_document.notes_edited`, one draft amendment per date), `V1_505` (`approval_mode` NOTIFY,
`change.teacher_answer`), `V1_805` (the stored default `substitution.approvalMode` CONFIRM written by `system`
becomes NOTIFY; a value an administrator chose stays), `V1_620` (kind CORRECTION, one correction draft per order,
`order_document.revision/corrected_at/corrected_by`, table `order_revision`).

## 8. How to test

```bash
# unit + web slices of the area
mvn -q -pl services/core -am test -Dtest='OptionRankerTest,DayPlannerTest,ChangeStatusMachineTest,ChangeKindRulesTest,ChangeTest,HoursLedgerTest,OrderRowComposerTest,OrderTextsTest,UkrainianTextTest,*ControllerTest,*ControllersTest' -Dsurefire.failIfNoSpecifiedTests=false
# integration (Docker): lifecycle, order №35, numbering, absences → options → accounting
mvn -q -pl services/core -am verify -Dit.test='ChangeLifecycleIT,OrderPublicationIT,DisciplineFinishedIT,OrderNumberingIT,SubstitutionFlowIT,OptionsGatheringIT,ManualDecisionsIT' -Dtest='None*' -Dsurefire.failIfNoSpecifiedTests=false -Dfailsafe.failIfNoSpecifiedTests=false
# offline evaluation of the ranking on order №35 (excluded from the normal build, report in target/replay-order35.txt)
python scripts/eval/export_replay_cases.py   # read-only, refreshes src/test/resources/replay/order35.json
mvn -q -pl services/core -am test -Dtest=OptionRankerReplayTest -Dtest.excludedGroups= -Dsurefire.failIfNoSpecifiedTests=false
```

`OrderPublicationIT` rebuilds the real order №35 of 19.10.2026: 34 orders already published since
01.09 → the draft prints the exact rows and header, publication assigns №35, applies the lessons and
sends `order.published` / `schedule.changed` through the outbox; the public endpoint shows the result.
`DisciplineFinishedIT`: «Вичит.» cancels the discipline's later lessons (whole group: every cohort; subgroup:
its own), leaves other disciplines, other groups and lessons with their own decision, and an extra pair after it
still takes place; accounting's forecast drops with the cancelled pairs.
Manual run: own database on the shared PostgreSQL, port 38081.

## 9. Known gaps

* REST security is tested with `@WebMvcTest` slices; the integration tests call services directly
  (a real JWT would need the auth service or a second test context).
* `aiSpendToday` of the dashboard is always `null` (the importer accounts AI usage; core has no client for
  `GET /api/import/ai/usage`, the SPA can read it directly).
* Streams: a replacement or a cover keeps the stream of the replaced lesson; pending changes of other
  groups of the stream are exempt from the teacher check only through their original lesson.
* Recommender v2: the fairness factors (cover burden) have no real history yet; on order №35 v2 reaches RD
  hit@3 5/9 and hit@1 2/9 (v1: 2/9 and 1/9), see CHANGELOG round 7. Weights are frozen until ≥ 30 new decisions.
* «Вичит.» cannot be undone: APPLIED is final, so the cancelled later lessons are
  not restored by deleting the row; a pair comes back as an ADDITIONAL change. A republished timetable keeps the
  cancelled lessons (they hold their slots like every lesson an applied change cancelled, DOMAIN §6), so a new
  version that puts another lesson into such a slot leaves it uncreated, and the finished discipline in a slot
  that is new in that version is created again (accounting then shows it as an overrun).
* Orders always print teacher display names; `showTeacherFullNames` is not applied here.
* Reminders reach the dispatchers through SSE and letters; with the bot on (diploma), the admin Telegram chat depends on the notification
  service recognising a reminder (same change id, deadline before `occurredAt`).
