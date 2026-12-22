# core · timetable — versions, conflicts, publication, schedules, generation

Package `ua.vtc.rozklad.core.timetable` (Spring Modulith module `timetable`). Specs: DOMAIN §2, §4–§6,
CONTRACTS §1, §2 (timetable, generation, import apply), §7 (events). Deviations and clarifications are in
`docs/CHANGELOG-CONTRACTS.md` («Timetable»).

## 1. What the module does

- **Weekly template** (`TimetableVersion` + `TemplateLesson`): versions DRAFT → PUBLISHED → ARCHIVED, editor
  CRUD on drafts, drag & drop move with `?dryRun=true`, copy, delete drafts, diff of two versions.
- **One conflict engine** (`internal.conflict.ConflictEngine`) for the template (weekday × pair × parity) and for
  dated lessons (date × pair). Hard: teacher, cohort (whole group vs subgroup), room (`maxParallel`, streams
  count once), capacity, room type, shift window (weekly template only — dated lessons of changes and orders may be
  on any pair 1–8, DOMAIN §2), teacher UNAVAILABLE. Soft: windows of groups (per subgroup) and
  teachers, «рваний день», more than 4 pairs a day, a discipline 3+ times a day, UNWANTED slots. Every conflict is a
  `ConflictDto` with a Ukrainian message; template conflicts carry `weekday`, dated ones `date`.
- **Metrics** of a template (`MetricsDto`) and **diff** by (group, subgroup, weekday, pair, parity, discipline,
  teacher, room).
- **Publication** (DOMAIN §6): hard conflicts → 409; previous published version → ARCHIVED; dated lessons from
  `effectiveFrom` to the end of the semester are replaced in bulk (JDBC batches); lessons of applied changes are
  kept and their conflicts with the new version reported; events `timetable.version.published` and
  `schedule.changed` (outbox) and SSE `schedule.changed`.
- **Public schedules** for a group, teacher or room (one SQL query per range, ETag), `LessonView` kinds with the
  original taken from the change row, and **ICS** subscriptions for groups and teachers. Both carry substitutions,
  so visitors get whole weeks from the Monday of the public history window (`settings.PublicHistory`, owner
  decision 14.11.2026); staff tokens get everything.
- **Free rooms** («Вільні аудиторії», 15.12.2026): `internal.freerooms.FreeRoomQueryService` lists the active
  rooms free at `(date, pair)` with one aggregate SQL over `room`, `building` and `lesson` (`FreeRoomReadRepository`),
  plus the bell slots and the study day of the date from `CalendarQueries`. Dated lessons are the truth: SCHEDULED and
  not online occupy (a published change has already cancelled or moved its lessons), a stream counts once, and a
  room stays free while the groups there are fewer than `maxParallel`.
- **Import apply** of a recognized timetable → DRAFT (source IMPORT), names resolved through catalog names and
  aliases with the normalization of DOMAIN §10.
- **Generation orchestration**: builds the `ProblemSnapshot`, sends `generation.requested` (outbox), consumes
  `generation.progress` / `generation.completed` from `core.q.scheduler-results` idempotently, stores progress points,
  turns a SOLVED result (and the best timetable of a stopped job) into a DRAFT (source GENERATED) with metrics «було /
  стало», pushes SSE; «Зупинити» and a watchdog for silent schedulers. Requests without a time limit run in the
  scheduler's auto mode (stop when the timetable stops getting better; scheduler.md §4).
- **Usual rooms of teachers** (round 7, DOMAIN §5): public `TeacherRoomQueries.published(semesterId, teacherIds)` →
  `TeacherRooms` (`forTeacher`, `forDiscipline`, `forGroup`), implemented by `internal.support.TeacherRoomReader`
  (one aggregate SQL over `template_lesson` per call; `ofVersion(versionId)` for the generator). Used by the
  snapshot builder (`units[].teacherRoomId`) and by substitution (`SubstituteRooms`).

## 2. Endpoints

| Method & path | Answer |
|---|---|
| `GET /api/public/schedule/{group\|teacher\|room}/{id}?from&to` | `ScheduleDto`; default range = current week; ≤ 31 days else 400; a visitor's `from` before the Monday of the week of `publicHistoryFrom` → 404 `history-not-public`; `Cache-Control: no-cache, public` (staff: `private`) + `Vary: Authorization` + ETag (304) |
| `GET /api/public/ics/{group\|teacher}/{id}.ics` | `text/calendar` of the current semester (scheduled lessons, UTC times); visitors from the Monday of the week of `publicHistoryFrom`, staff the whole semester; `?subgroup=` of a group keeps the lessons of the whole group and of this subgroup; reasons in words (`ReasonCode.inWords`); `Vary: Authorization` |
| `GET /api/public/rooms/free?date&pair` | `FreeRoomsDto` (`PublicFreeRoomsController`, `internal.freerooms`): active rooms free at the pair with `freePlaces`; defaults today and the current or next pair; pair outside 1..8 or a malformed date → 400; a visitor's date before the Monday of the week of `publicHistoryFrom` → 404 `history-not-public`; `Vary: Authorization` |
| `GET /api/admin/timetable/versions?semesterId` | versions with `lessonCount`, `hardConflicts`, `softWarnings`, `metrics` (active semester by default) |
| `POST /api/admin/timetable/versions` | 201 draft (`copyFromVersionId` copies lessons) |
| `GET` / `DELETE /api/admin/timetable/versions/{id}` | one version / delete a draft (204, 409 otherwise) |
| `GET /api/admin/timetable/versions/{id}/lessons?groupId&teacherId&roomId` | `[TemplateLessonDto]` |
| `POST/PUT/DELETE /api/admin/timetable/versions/{id}/lessons[/{lessonId}]` | `{lesson, conflicts}`: hard conflicts of the touched slots, soft ones the edit caused (DELETE: all of the touched slot) |
| `POST …/lessons/{lessonId}/move[?dryRun=true]` | 200 `{lesson, conflicts}` / 409 `conflicts[]` |
| `GET …/versions/{id}/conflicts` · `/metrics` · `GET …/versions/{a}/diff/{b}` | `{hard, soft}` · `MetricsDto` · `{added, removed, moved}` |
| `POST …/versions/{id}/publish` `{effectiveFrom}` | 200 `{materializedLessons, keptLessons, coveredByChanges, conflicts}` / 409 / 422 |
| `GET /api/me/schedule?from&to` (TEACHER, ADMIN) | the teacher's own `ScheduleDto` (`MyScheduleController`, same defaults and 31-day limit as the public one); 403 without a linked teacher |
| `GET /api/me/template?semesterId` | `[TemplateLessonDto]` of the teacher's lessons in the published version (`MyTemplateController`) |
| `POST /api/admin/import/timetable` (ADMIN, SERVICE) | 201 `{versionId, name, lessonCount, hardConflicts, softWarnings}` / 422 `errors[]` |
| `POST /api/admin/generation/jobs` · `GET …/jobs?semesterId` · `GET …/jobs/{id}` · `POST …/jobs/{id}/cancel` | 202 `{jobId}` · jobs · job · 202 job |

Public API for other modules (base package): `ScheduleQueries` (schedules and `LessonView`s — e.g. for
`GET /api/me/schedule` and substitution screens), `LessonConflictChecker` (dated conflicts and previews for
substitutions, swaps, extra pairs), the view records (`ScheduleView`, `LessonView`, refs) and the entities/repositories.

## 3. Decisions

- **No Java dependency on `load` and `substitution`.** Both depend on timetable (derive load from a version; lessons
  of changes), so a dependency back would be a module cycle that `ApplicationModules.verify()` rejects. Timetable reads
  `load_item(_teacher)`, `teacher_preference` and `change` with SQL read models (`LoadReadRepository`,
  `PreferenceReadRepository`, `ScheduleReadRepository`, `DatedLessonReadRepository`). Catalog, calendar and settings
  are read through their repositories (they are upstream and must not depend on timetable).
- **Calendar through `CalendarQueries`** (integration): week parity (DOMAIN §2, overrides win), study days, periods
  by effect (DAY_OFF closes the day for its scope, SUSPEND takes the group off its pairs, ONLINE marks lessons
  online, INFO only adds a note), bell times and shift windows come from the calendar module's batch API
  (`studyCalendar`, `bellTimes`, `shiftWindowTable`). The former private `internal.calendar` package was moved
  there. The bell profile rule is the calendar's one: the semester's profile, else `calendar.activeBellProfileId`.
- **Reason text** of a `LessonView` is `shared.domain.ReasonCode.printed(...)`, the same rule as the order column
  (ADDITIONAL, BLOCK and room-only changes print none). Import name matching uses `catalog.CatalogText.key` and
  `GroupCodes.canonical`; unit expansion uses `load.LoadPattern`; `accounting.hoursPerPair` comes from `SettingsService`.
- **Shift windows**: table `shift_window`; when it is empty the DOMAIN §2 windows are used (logged once). A weekday
  without a row is not restricted. `ShiftWindowRule` skips dated lessons (round 7): a republication no longer
  reports a SHIFT conflict for a lesson a published order put on a 5th pair of a 1st-shift group.
- **Calendar edits**: `CalendarChangeListener` (on `CalendarEdited`, `@Order` first) re-materializes the affected
  dates from today via `LessonRefresher`; an edit that would hit lessons of live changes is refused with 409
  `conflicts[]` and rolls back.
- **Cohorts**: a split group is evaluated per subgroup (whole-group lessons + its own); a window every cohort has is
  reported once for the group. Capacity uses the subgroup size when it is known; unknown sizes/capacities skip the check.
- **Streams**: lessons with the same `streamId` share teacher and room (one occupancy, sizes summed for capacity).
- **Move** refuses only hard conflicts of the moved lesson itself (pre-existing conflicts elsewhere do not block);
  create/update/delete allow conflicts in a draft and report the hard ones of the touched slots.
- **Warnings of an edit**: create, update, move and its preview return only the soft warnings that were not there before
  the edit (same kind, owner, weekday and text = the same warning), wherever they appear
  (`VersionAnalysis.conflictsOfEdit`: both states are checked in memory with one facts load, no extra query). Pinning a
  lesson returns none. All warnings of the version stay in `GET …/conflicts` and `softWarnings`.
- **Publication**:
  - serialized per semester (advisory lock) and per version (row lock; edits take the same lock);
  - `effectiveFrom` must be inside the semester; when a version is already published it must not be in the past
    (past lessons happened and count in accounting); the first publication may start in the past (seed);
    a republication effective **today** keeps today's pairs that already began by the bell (Kyiv clock): their
    lessons stay from the old version and the new one starts with the next pair (`LessonMaterializer`), the same
    pair-level rule accounting uses for «already held»; a later refresh of today (a cancelled or declined change, a
    calendar edit; `LessonRefresher`) keeps the template lessons at the pairs that began by then as they are, so
    those old-version lessons are not replaced afterwards either;
  - deleted: TEMPLATE lessons from `effectiveFrom` without `change_id` and not referenced by `change.original_lesson_id`;
    everything else is kept;
  - a template occurrence whose cohort slot holds a kept lesson (scheduled or cancelled) is left to the change
    (`coveredByChanges`); one whose teacher or exclusive room is taken by a kept scheduled lesson is not created and
    returned as a HARD conflict, so the dispatcher can fix that date with a change; hard conflicts of kept lessons with
    the new lessons are reported too;
  - metrics of the published template are stored in `timetable_version.metrics`.
- **LessonView**: kind from origin and change kind (REPLACE_* / DISCIPLINE_FINISHED → SUBSTITUTED, SWAP → MOVED,
  ROOM_CHANGE → ROOM_CHANGED, ADDITIONAL, BLOCK; cancelled → CANCELLED). `original` = discipline/teacher/room of
  the change row plus the original pair when moved. `mergedSubgroups` = true marks the one lesson of MERGE_SUBGROUPS
  (SUBSTITUTED like the others, but for both subgroups), also when another teacher took it. A cancelled original is hidden when its replacement (same change)
  is in the same view (group view shows the substitution once; the absent teacher still sees the cancelled pair).
  A lesson corrected several times is compared with the lesson its chain of changes began with: a second query of
  `ScheduleReadRepository`, run only when the range has such lessons, follows the chain back and also brings the last
  change that was about more than the room, so a new room keeps the kind, the reason and the pair it was moved from.
  Several cancelled lessons of one group, pair, discipline and subgroup are one row, the newest (ids are time-ordered).
  A cancelled lesson of the whole group is hidden next to the later ones of both subgroups; the rows of a teacher or a
  room hold only one of them, so the main query counts them (`later_in_subgroups`).
  `reasonText` is the public order text («Відп.», «Зв.зам.», «Вичит.», «Відр.», or the free text of OTHER).
  `startsAt`/`endsAt` are the bells of the row's own pair, for every kind: a BLOCK «1-4» is four lessons that do not
  overlap (schedule, calendar grid and ICS).
- **Metrics**: per group, weekday and kind of week: windows of the worst cohort, late pair = a «4-та пара зміни»
  (`contracts.LatePairs`: 1st shift the 4th pair, 2nd shift the 8th, none on Friday shift 2), max pairs of a cohort
  per day, broken days per group-day, one-pair days, lone subgroup pairs (a subgroup studies and another cohort of
  the group has nothing); per teacher, weekday and kind of week: windows, waits between shifts (`DayShape.isShiftWait`,
  not windows), teaching days, one-pair days and days above the setting `teacherMaxPairsPerDay`. Cohorts are the same
  all week (stored subgroups ∪ those used on any day; also in the window, overload and repeat warnings). The hard
  conflict count of the same check is added by `VersionAnalysis` (`hardConflicts`). The soft warning «Вікно у
  викладача» skips waits between shifts too.
- **Import**: exact name first, then a normalized key (NFC, lower case, apostrophes, Latin look-alikes → Cyrillic in
  Cyrillic names incl. short initials, dots/spaces removed; group codes canonical «ІКІ1» → «1КІ1», «4КИ1» → «4КІ1»)
  over names and aliases (also the stored `normalized`). A key shared by two entities is ambiguous and never guessed.
  Any unresolved name → 422 with one entry per field and spelling; nothing is saved.
- **Generation**:
  - units per DOMAIN §4 with `accounting.hoursPerPair` (default 2); split items give units per subgroup (subgroup
    teachers, otherwise the catalog subgroups with the whole-group teacher; neither → 422);
  - scope = listed groups ∪ active groups of listed courses (all active groups when empty); base version = given one
    (same semester) or the published one; base lessons of groups outside the scope are pinned units, pinned (or
    stream) lessons of in-scope groups pin the matching unit or stay as their own unit, the other lessons of the scope
    give their unit a warm start (`initial`, also the baseline of stability). Matching
    (`ProblemSnapshotBuilder.match`): by load item, else by discipline and teacher, for pinned and then free lessons;
    only then the rest by discipline alone. A matched unit takes the base lesson's teacher (B3; a lesson without a
    teacher keeps the load's), because load derivation keeps one teacher per group × discipline × subgroup;
  - no room type is derived from the base (B11 withdrawn by the genfix repair: a derived type was hard, no weight
    switched it off, and the B9 pre-check blamed the load for it); the base rooms reach the scheduler in
    `initial`/`pinned`, and keeping PE in the hall is its soft rule `specialRooms`;
  - free units of a split item with 2+ subgroups carry `siblingKey = loadItemId:w1|…|h`; every teacher carries
    `maxPairsPerDay` = the setting `teacherMaxPairsPerDay`, every group `fridayMaxPairs` = the setting `fridayMaxPairs`
    (hard in the scheduler, owner's rule of 15.11.2026);
  - pre-check before the job is stored (`LoadFitCheck`, B9): per group cohort, per teacher and per required room
    type, week occurrences (BOTH 2, a half 1) against 2 × slots of the shift windows (teachers minus UNAVAILABLE,
    room types × Σ maxParallel); a group with a free unit counts Friday at most `fridayMaxPairs` (or its pinned Friday
    pairs, when more; «(у пʼятницю не більше 3 пар)» in the message); any excess → 422
    `GENERATION_LOAD_EXCEEDS_SLOTS` with `problems[]`. A day without windows needs no extra slot, so it is not counted
    (no real group is near the limit: at most 17 pairs in the first shift, 18,5 in the second);
  - unknown group size → 0, unknown room capacity → `Integer.MAX_VALUE` in the snapshot (no invented violations);
    timeslots = union of the shift windows;
  - every free unit carries `teacherRoomId` = `TeacherRooms.forDiscipline(teacher, discipline)` over the published
    version of the semester (the base version when nothing is published; null for a teacher without lessons and for
    pinned units); `homeRoomId` is sent as null since round 7 (rooms belong to teachers, DOMAIN §5);
  - one active job per semester (check + partial unique index); results are idempotent (`processed_event`), events
    of finished/unknown jobs are ignored; the payload type is chosen by routing key; malformed messages go to the DLQ;
  - SOLVED → DRAFT «Згенеровано dd.MM.yyyy HH:mm» (WHOLE → BOTH, HALF → returned parity; a pinned unit left out stays
    at its pin; unplaced units are noted in the version notes); an invalid answer (unknown/duplicate unit, off-grid
    slot, HALF without week) fails the job instead of being repaired;
  - a draft lesson is pinned only when its base lesson was pinned (`PlanUnit.pinnedInBase`, B1): out-of-scope and
    stream lessons are sent pinned so the solver works around them, but they stay free in the draft; plans stored
    before the flag keep the old rule;
  - the job's `outcome` (`generation_job.outcome`, `GenerationOutcome`): free units with a base lesson (`total`), those
    on another weekday, pair or week or unplaced (`moved`), those in their slot with another room than the base's
    (`roomChanged`), those in their slot that got a room where the base had none (`roomAssigned`), placed free units
    without a base lesson (`added`) and lessons the solver did not move (`kept`: pinned, streams, outside the scope),
    per group of the scope; the job DTO also shows its scope, resolved groups (one batch query per
    list), normalised weights and the parsed score;
  - the load and the catalog may change during a run: a room, teacher or load item deleted meanwhile is left out of its
    lessons (null) and counted in the version notes; load items are read `FOR SHARE`, so a delete that starts while the
    result is applied waits for it; a deleted group or discipline fails the job with «Під час генерації з каталогу
    видалили групу або дисципліну…» (the result is never dead-lettered for a broken foreign key);
  - `timeLimitSeconds` is optional (auto mode since 15.11.2026, owner's decision): absent in the request, it is absent
    in `params` and in `generation.requested` too; a request with a value (10..600) keeps the old fixed limit;
  - «Зупинити» (`POST …/cancel`) sends `generation.cancel`. A QUEUED job (no progress yet, so no timetable) is
    CANCELLED at once and the scheduler's later answer is ignored. A RUNNING job only gets `stop_requested_at` and
    stays active: the scheduler stops and returns CANCELLED with its best timetable, which becomes the draft
    (SOLVED, `stop_reason` STOPPED); without assignments the job ends CANCELLED. Stopping again returns the job;
  - `stop_reason` keeps the scheduler's `generation.completed.stopReason` (NO_IMPROVEMENT, TIME_LIMIT, SAFETY_CAP;
    STOPPED for a stopped job's draft); older jobs have none;
  - the watchdog fails a job and tells the scheduler to stop: a QUEUED job after its time limit + grace (auto mode:
    `auto-time-cap` + grace), a RUNNING one after grace without progress (the scheduler stops an auto job after its
    `stuck-limit` without a better score, which is shorter, so a long healthy run is never failed), a stopped one
    `stop-grace` after the stop with «Планувальник не повернув найкращий варіант після зупинки…».
    The scheduler has one solver and says nothing about the jobs that wait for it, so the time of a QUEUED job is
    counted from the moment the solver is free (`SolverQueue`): while an older job (or one that already reports
    progress) is active, it is not failed; when that one ends, it gets its full limit + grace. The job in front always
    has its own deadline, so a dead scheduler still fails them all, one after another. Another job
    whose last news is later than now (a stand whose clock was moved back) is not counted. Known limit: a run that has
    no complete timetable yet sends no progress, so for core it stays QUEUED.
- **SSE** is pushed after commit (`shared.sse.SseAfterCommit`), not through the outbox: `generation.progress`
  `{jobId, elapsedMs, hardScore, softScore}` and `generation.completed` (job DTO) to ADMIN, `schedule.changed`
  `{dates, groupIds, teacherIds, reason}` to everybody.
- **Subgroups in use** (`internal.version.TimetableSubgroupUsage`, catalog SPI): a subgroup taught in a template
  lesson of any version (an archived one still governs its dates) or in a dated lesson from today on cannot be
  deleted or renumbered in the catalog (409 «Підгрупу N групи … використано: розклад …»).

## 4. Configuration

`application.yml` → `app.timetable.generation.timeout-grace` (`GENERATION_TIMEOUT_GRACE`, default `10m`; longer than
the scheduler's `auto.stuck-limit`), `auto-time-cap` (`GENERATION_AUTO_TIME_CAP`, default `30m`, the scheduler's
`auto.time-cap`), `stop-grace` (`GENERATION_STOP_GRACE`, default `2m`), `watchdog-interval`
(`GENERATION_WATCHDOG_INTERVAL`, default `PT1M`). Migration `V1_401__generation_results.sql`
(job plan, analysis, metrics before/after, base version, last progress; one active job per semester),
`V1_808__generation_job_outcome.sql` (`outcome jsonb`), `V1_809__generation_job_stop.sql` (`stop_requested_at`,
`stop_reason`). Settings `generation.teacherMaxPairsPerDay` and `generation.fridayMaxPairs` (settings.md).

## 5. How to test

```bash
source scripts/env.sh
mvn -q -pl services/core -am test -Dtest='ua.vtc.rozklad.core.timetable.**.*Test' -Dsurefire.failIfNoSpecifiedTests=false
mvn -q -pl services/core -am verify -Dit.test='TimetablePublicationIT,GenerationFlowIT' -Dtest='None*' \
    -Dsurefire.failIfNoSpecifiedTests=false -Dfailsafe.failIfNoSpecifiedTests=false
```

- Unit: `ConflictEngineTest` (every rule, template and dated),
  `MaterializationPlannerTest` (parity, overrides, holidays, practice, online, kept changes), `TimetableMetricsCalculatorTest`
  (4КІ1-like week: two halves in one slot remove both broken days), `VersionDiffCalculatorTest`, `LoadUnitExpanderTest`,
  `GeneratedLessonsBuilderTest`, `GenerationJobMapperTest`, `GenerationWatchdogTest` (deadlines: fixed limit, auto
  mode's cap, progress, stop grace, a job behind another one; the queue on PostgreSQL: `GenerationWatchdogIT`), `IcsCalendarWriterTest`, `LessonViewAssemblerTest`,
  `NameKeysTest`, `CatalogNameIndexTest`; genfix: `BaseVersionMatchingTest` (B1, B3, no derived room type, sibling keys),
  `LoadFitCheckTest` (B9), `GenerationOutcomeTest`, `TimetableMetricsCalculatorTest` (late pairs, shift waits,
  week-wide cohorts, daily balance). Opt-in `RealSnapshotLoadFitTest`: `-Dgenfix.snapshots=<dir>` with the real
  `generation.requested` snapshots (not committed); the four of 15.11.2026 pass the pre-check.
- Web slices: version, lesson (409 payloads, dryRun), public schedule (ETag/304, ranges, ICS), generation, import (SERVICE, 422).
- Integration (Testcontainers): `TimetablePublicationIT` (import → publish → materialization, REST schedule and ICS,
  applied substitution kept on republication with a reported conflict, events on RabbitMQ, 409/422 rules),
  `GenerationFlowIT` (snapshot on RabbitMQ, teacher rooms in the units, progress/completed consumption, generated
  draft, redelivery ignored, cancel of a queued job, «Зупинити» of a running job keeps the best timetable as a draft and
  without one ends CANCELLED, a request without a limit (auto mode) and its stop reason, invalid and failed results;
  base teacher kept and the outcome, the 422 pre-check,
  draft pins only where the base pinned, no derived room type, teachers' daily limit, job DTO fields). `TeacherRoomsTest` (weights, ties by room number,
  fallbacks).

## 6. Known gaps

- Streams are not in the `ProblemSnapshot` contract (no field), so the solver plans stream units separately.
  A stream survives generation only as pinned base lessons (one leader unit with teacher and room, followers
  without). Generating from an empty base therefore loses every stream (genRun B12): no load item has `stream_id` on
  the stand, load derivation sets none, and free units that share a load-item stream would be placed
  independently. Keeping streams without a base needs a follower unit in the solver; until then generate from a
  base that has the stream lessons (pinned or not).
- Version list analyzes every version of the semester on each call (fine for tens of versions; cache if it grows).
