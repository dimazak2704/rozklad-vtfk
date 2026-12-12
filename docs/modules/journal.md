# Module `journal` (core, diploma)

The e-journal: gradebooks per semester × group × discipline, their LESSON columns kept in step with the dated
lessons, and the dictionaries of marks and labels. Design: `docs/diploma/PHASE-1-JOURNAL.md` §3, §4, §11 (section 11
is binding). Steps BE2 (gradebooks, column sync, dictionaries) and BE3 (cells, audit, access, the gradebook read,
own columns, history, student labels, the owner's subgroups, CSV). Phase 1b adds control periods (КП), the lesson log
and topic plan, `/me/journal/now`, the offline phone mode and SSE.

Depends on `timetable` (lessons), `substitution` (the change behind a changed lesson), `load`, `calendar`, `catalog`,
`identity` (the signed-in teacher), `settings` (the default bell profile) and `shared`. It reads `contingent` through
`ContingentQueries` and writes a discipline's subgroups through `DisciplineSubgroups`.
No coursework module may depend on it (`ArchitectureRulesTest.courseworkDoesNotDependOnDiplomaModules`).

## Read API for other modules (`JournalQueries`, 0b-1)

Other modules read the journal only through the public types of the base package (never the entities or
repositories, `ArchitectureRulesTest`). `JournalQueries` (implemented by `internal/JournalQueriesService`) answers
for any id: the caller does its own access check. Records carry ids only (`JournalQueriesShapeTest`). Each call is one
native query; the absence calls read the hours of a pair once more when a mark has no hours of its own (≤ 3
statements, `JournalQueriesIT` on 30 students × 15 gradebooks × 200 pairs).

| Method | Answer |
|---|---|
| `gradebooksOfGroup(groupId, semesterId)` | `GradebookRef {id, semesterId, groupId, disciplineId, revision}` by discipline id |
| `gradebooksVisibleTo(teacherId, semesterId)` | `VisibleGradebook {gradebook, role}`: OWNER, SUBSTITUTE (pairs within `substitute-access-days`), CURATOR; never ADMIN |
| `gradeAggregates(groupId, semesterId)` | `GradeAggregate {studentId, gradebookId, disciplineId, average, gradedCount, lastControlPeriod, twos, notCertified}` per (student, gradebook) with at least one cell |
| `absenceHours(groupId, from, to)`, `studentAbsences(studentId, from, to)` | `StudentAbsence {studentId, date, pair, disciplineId, hours, excused}`; `excused` is false until 1-9 |
| `pendingAttendance(teacherId, date)`, `pendingAttendanceOn(date)` | `PendingAttendance`: ACTIVE LESSON columns of the date without any cell (the caller decides whether the pair has started) |
| `fillStats(FillScope, from, to)` | `FillStats {gradebookId, groupId, disciplineId, pairs, filledPairs, entries}` for gradebooks with ACTIVE pairs in the range; scope college, group, teacher (pairs taught) or gradebook |
| `readersOf(gradebookId)` | account ids of the owners, fresh substitutes and the curator (ADMIN reads by role, not listed) |

**Absences.** A cell with an absence mark in an ACTIVE LESSON column (ORPHANED and HIDDEN do not count; «в» is not
an absence), inside a membership span of the student in the gradebook's group on the pair's date; hours =
`journal_mark.absence_hours` or `AccountingQueries.hoursPerPair()`. One row per (student, date, pair): a stream or a
merged pair holding the absence in several columns counts once, with the most hours.

**Averages (`GradeAverages`).** Counting columns: `counts_in_average`, not HIDDEN, not CONTROL_PERIOD (an orphaned pair
still counts). A grade counts as itself whatever mark stands next to it; a mark alone counts by its `average_mode`
(IGNORE no, ZERO 0, VALUE its value). Average = mean, 2 decimals HALF_UP, null without values. `twos` = grades ≤ 2
(the college's 5-point scale, DEC-01), `notCertified` = the builtin «на», `lastControlPeriod` = the grade of the
latest КП cell (1-1a replaces it with the computed value). The shared fixture `testdata/journal-averages.json`
(repo root) fixes these rules for `GradeAveragesTest` and the web's row summary. `GradebookDto.hoursPerPair` gives
the client the hours of a pair for its own summary.

**Events (in-process, published inside the writer's transaction; `@ApplicationModuleListener`s get them after the
commit).**
- `JournalEntriesChanged {gradebookId, groupId, revision, columnIds, studentIds, source, occurredAt, actorAccountId}`
  (the 7-argument constructor of ROADMAP §5.9 leaves the author null): one per committed cell batch that changed
  something (source GRID, PASTE, PHONE, OFFLINE_SYNC), a restore from the history (RESTORE), an own column created,
  changed or deleted with its cells (COLUMN), a student label set, changed or removed (STUDENT_LABEL). A rejected
  atomic batch, a batch of only conflicts or unchanged values publishes nothing.
- `JournalStructureChanged {gradebookIds, reason}`: COLUMN_SYNC (the sync inserted, relinked, moved, orphaned or
  deleted LESSON columns of these gradebooks), MARK_EDITED / LABEL_EDITED (an edited mark or label that the
  gradebooks' cells, columns or student labels use). Never with an empty list.

## Schema (`V2_200` – `V2_203`, `V2_210`)

- `journal_mark`: `scope` COLLEGE | TEACHER, `owner_teacher_id` (set iff TEACHER), `code` (≤ 8, no spaces),
  `meaning`, `absence`, `absence_hours` (only with `absence`; NULL = the pair's hours), `average_mode` IGNORE | ZERO |
  VALUE, `numeric_value` (iff VALUE, 0..12), `color_token` (a design palette name: neutral, accent, change, cancel,
  add, room, danger), `builtin`, `active`, `position`. Unique `(scope, owner_teacher_id, lower(code))` NULLS NOT
  DISTINCT.
- Builtin college marks with fixed ids `b1000000-0000-4000-8000-00000000000{1,2,3}`: «н» (absence, ignored in
  averages), «в» (late, not an absence), «на» (not certified, counts as 0). «з», «зк», «0» are not builtin (§9 Q1).
- `journal_label`: `scope`, `owner_teacher_id`, `target` STUDENT | CELL | COLUMN, `name` (≤ 60), `meaning` (required:
  the legend), `color_token`, `active`, `position`. Unique `(scope, owner_teacher_id, lower(name))`.
- `gradebook`: `semester_id`, `group_id`, `discipline_id` (unique together, §11.1), `revision` (grows when the sync
  changes the columns; later every write), `synced_at` (last sync that changed it). No owner column (§11.2).
- `journal_column`: `gradebook_id` (cascade), `kind` LESSON | CONTROL_PERIOD | MODULE | CONTROL | LAB |
  COURSE_PROJECT | OTHER, `subgroup_number` (0 = whole group), slot `slot_date` + `slot_pair`, `lesson_id` (FK
  `lesson` ON DELETE SET NULL), snapshot `lesson_origin`, `lesson_kind`, `teacher_id`, `online`, `change_id`, `state`
  ACTIVE | ORPHANED | HIDDEN, `moved_from_date` / `moved_from_pair`, and for own columns `title`, `short_title`,
  `anchor_date`, `position`, `label_id`, `counts_in_average`. Partial unique `(gradebook_id, slot_date, slot_pair,
  subgroup_number) WHERE kind = 'LESSON'`; index on `lesson_id`. CHECKs: a LESSON column has a slot and a snapshot,
  an own column has a title, only LESSON columns are orphaned or moved.
- `journal_entry` (`V2_202`): `gradebook_id` (the column's, so a read is one indexed query), `column_id`,
  `student_id`, `grade` (CHECK 0..12; the scale is checked by the service), `mark_id`, `comment` (≤ 500),
  `label_id` (a CELL label), `override_reason` (КП only, phase 1b), `updated_by` (the actor's display name). Unique
  `(column_id, student_id)`; at least one of grade, mark, comment, label (an empty cell is deleted, not stored). FKs
  to the column, student, mark and label **without cascade**: deleting any of them while cells exist fails (a
  dictionary entry or a student in use is 409), nothing disappears silently.
- `journal_entry_audit` (`V2_202`): append-only, no version, no FKs. `gradebook_id`, `column_id`, `student_id`,
  `entry_id`, `at`, `actor`, `actor_account_id`, `op` CREATE | UPDATE | DELETE | MOVE | DELETE_COLUMN | CONFIG,
  `source` GRID | PASTE | PHONE | OFFLINE_SYNC, `before` / `after` jsonb, `reason`, `client_op_id`. Indexes
  `(gradebook_id, at desc)` and `(column_id, student_id, at desc)`.
- `journal_client_op` (`V2_202`): PK `(account_id, op_id)` (§11.8), `gradebook_id`, `applied_at`, `result` jsonb
  (the cell after the op). `ClientOpRetention` deletes rows older than 30 days at 03:25 Kyiv.
- `idx_journal_column_lesson_date` (`V2_210`): partial index `(slot_date, slot_pair) WHERE kind = 'LESSON'` for the
  date-only reads of `JournalQueries` (pending pairs of a day, fill stats of the college or a group).
- `journal_student_label` (`V2_203`): `student_id`, `group_id`, `label_id` (a STUDENT label), `gradebook_id` (NULL =
  every gradebook of the group), `valid_from`, `valid_to`. FKs without cascade.

## Column sync (`ColumnSync`, `ColumnDiff`)

`ColumnDiff` is pure: SCHEDULED lessons of a group in a date range against the LESSON columns of the group's
gradebooks in that range. A slot is (gradebook, date, pair, subgroup); a lesson goes to the gradebook of its
discipline.

| Situation | Result |
|---|---|
| A slot with a lesson and no column | New ACTIVE column (future pairs too) |
| A column whose slot has a lesson with another id or snapshot (REPLACE_TEACHER, ROOM_CHANGE, a republication, an online flip) | Linked to that lesson, snapshot updated, data kept; ORPHANED becomes ACTIVE, HIDDEN stays HIDDEN |
| A new lesson whose change replaced the lesson a gone column of the same gradebook is linked to (`change.original_lesson_id` / `swap_lesson_id`), one to one (SWAP, a moved pair) | The column moves with its data; `moved_from_*` remembers the old slot; `ColumnEntries.moved` (audit, BE3) |
| A column whose slot has no lesson, without entries | Deleted |
| … with entries | ORPHANED (never deleted by the sync) |
| MERGE_SUBGROUPS (two subgroup pairs → one whole-group pair of the partner) | Two to one, so nothing moves: a new whole-group column taught by the partner (snapshot `change_id`); the subgroup columns are deleted or orphaned as above |
| ADDITIONAL / BLOCK over pairs 1–4 | One column per pair; the block's replaced lessons lose their columns |
| A lesson of a discipline without a gradebook | The sync creates the gradebook first, so no lesson is dropped |

Only entries make a column «has data» (§11.3). `ColumnEntries` is the seam: `JournalColumnEntries` answers from
`journal_entry` and audits a moved column as MOVE (`before` / `after` = the slot, actor «Розклад»).

`ColumnSync.sync(semester, group, from, to, extraDisciplines)` runs in one transaction: a transaction advisory lock
of the group's journal, the group's gradebooks `FOR UPDATE` in id order, missing gradebooks inserted in discipline
order (`ON CONFLICT DO NOTHING`), the lessons (one JPQL with the change joined), the columns, then the writes. A
gradebook whose columns changed gets `revision + 1` and `synced_at`. Repeating a sync changes nothing.

Triggers:
- `ScheduleChangedListener` (`@ApplicationModuleListener` on the in-process `ScheduleChanged`, so after the
  publisher's commit, in its own transaction): every named group of every semester that has gradebooks, over
  `[min(dates), max(dates)]` clipped to the semester, past dates included (back-dated orders). Groups in id order,
  each in its own transaction (`REQUIRES_NEW`), so a publication naming every group never holds all their locks at
  once and a failure leaves the groups before it done (the redelivered event finishes the rest). A semester without
  gradebooks is ignored: the admin starts the journal.
- `POST /api/admin/journal/semesters/{id}/gradebooks`: gradebooks for every group × discipline with load items or
  SCHEDULED lessons in the semester, then a full sync of every group with gradebooks. Idempotent; each group commits
  on its own. → `{semesterId, gradebooks, sync: SyncSummary}`.
- `POST /api/admin/journal/gradebooks/{id}/sync`: a full-semester sync of the gradebook's group → `SyncSummary
  {groups, gradebooksCreated, inserted, relinked, moved, orphaned, deleted}`.

## Dictionaries

| Method & path | Who | Notes |
|---|---|---|
| `GET /api/admin/journal/marks`, `/labels` | ADMIN | College entries, inactive included, by position |
| `POST`, `PUT /{id}`, `DELETE /{id}?version=` | ADMIN | College entries only (a teacher's id is 404) |
| `GET /api/me/journal/marks`, `/labels` | TEACHER, ADMIN with a linked teacher | College entries, then the teacher's own |
| `POST`, `PUT /{id}`, `DELETE /{id}?version=` | the same | Own entries only: a college entry is 403 `JOURNAL_NOT_OWNER`, another teacher's is 404; no linked teacher is 403 |

`MarkRequest {code, meaning, absence?, absenceHours?, averageMode?, numericValue?, colorToken?, active?, position?,
version?}`, `LabelRequest {target, name, meaning, colorToken?, active?, position?, version?}`; DTOs match the web's
`GradebookMarkDto` / `GradebookLabelDto`.

Rules:
- A code (a label name) is unique case-insensitively among what a teacher sees (§11.6): a teacher cannot take a
  college code or repeat their own, and the college cannot take a code a teacher already uses. 400 on `code` /
  `name` with the owner of the clash. Writers of both scopes take one advisory lock, so the check cannot race.
- `numericValue` only and always with VALUE; `absenceHours` only with `absence` (400).
- A builtin mark keeps its code (400) and is not deleted (409); everything else, `active` included, may change.
- An entry still used elsewhere is 409 on delete («…можна вимкнути»); a stale `version` is 409 `stale-data`.

## Access (`JournalAccess`, §11.2)

The role is resolved per request by one native query that also reads the gradebook, its semester, group and
discipline, the caller's teacher (`teacher.account_id`), the owners and the ETag stamp:

| Role | Who | May |
|---|---|---|
| OWNER | in `load_item_teacher` of any load item of (semester, group, discipline), any kind or subgroup; or the teacher of an ACTIVE LESSON column not made by a change | everything |
| ADMIN | the ADMIN role (when not an owner) | reads all; every write needs `reason` (400 on `reason` without it), audited; actor «Адміністратор» unless the account has a teacher |
| SUBSTITUTE | teaches a LESSON column made by a change (`change_id` set) whose pair was at most `app.journal.substitute-access-days` (14, **assumption**) ago | sees the students and only those columns, writes them, reads their history; when the last such pair is older, the role ends (403, not in the list) |
| CURATOR | `student_group.curator_teacher_id` | reads only |
| VIEWER | a teacher of the group in the gradebook's semester (a load item or a scheduled ACTIVE pair of any discipline of the group) while `journal_setting.teachers_see_group_journals` is on (default on, D-F2) | reads cells, columns, labels, topics and the scale; every write is 403 «Журнал іншої дисципліни групи відкрито лише для перегляду.»; no live pushes (not in `gradebooksVisibleTo`/`readersOf`) |

Order when several apply: OWNER, ADMIN, SUBSTITUTE, CURATOR, VIEWER.

**Subgroup write rule (D-F2).** An OWNER whose load items and scheduled pairs cover only some subgroups (no
subgroup 0) writes only students whose subgroup of the discipline on the column's date is one of theirs, in subgroup
columns and in whole-group columns: the op is `REJECTED OTHER_SUBGROUP` «Студент не у вашій підгрупі: ви ведете
підгрупу 2.»; other subgroups' columns read `readOnlyReason: OTHER_SUBGROUP`; `GradebookDto.writeSubgroups` lists the
caller's subgroups (empty = no limit). ADMIN and substitutes are not limited, and neither is an owner of one subgroup
in a pair it substitutes (a change column it teaches) while the substitute access lasts; after that the column reads
`SUBSTITUTE_EXPIRED`. Deleting a column with its entries is writing them: such an owner gets 403 `OTHER_SUBGROUP` for
another subgroup's column or a column holding grades of students outside its subgroups. The gradebook ETag includes
the caller's own subgroups, so a swap of subgroups in the load is not a 304. `GroupViewIT` reproduces the case of an
English teacher of subgroup 2 grading a student of subgroup 1.

Group list: `GET /api/me/journal/groups/{groupId}/gradebooks?semesterId` lists every gradebook of the group with the
caller's role (403 for a teacher who neither teaches nor curates the group, 404 for an unknown group). Anyone else: 403 `JOURNAL_NOT_OWNER`. Writers of one
gradebook take its row lock (`SELECT … FOR UPDATE`) first, so version checks never race; the revision grows with
`UPDATE gradebook SET revision = revision + 1 … RETURNING` (§11.4), once per change.

## API (`/api/me/journal/gradebooks`, TEACHER or ADMIN)

| Method & path | Notes |
|---|---|
| `GET ?semesterId` | `GradebookSummaryDto[]`: the caller's gradebooks (owner, substitute, curator) of the semester (empty = the active one); none without a linked teacher. Sorted by group code, then discipline. The teacher's candidates are filtered in SQL before the per-gradebook counts run; `lastEntryAt` reads `idx_journal_entry_gradebook_updated` |
| `GET /api/admin/journal/gradebooks?semesterId&groupId` | ADMIN: every gradebook, role ADMIN |
| `GET /{id}` | `GradebookDto {gradebook, students[], columns[], entries[] (sparse), log[] (empty until 1b), marks[], labels[], studentLabels[], writeNeedsReason, revision}`. `ETag`, `Cache-Control: no-cache, private`, `Vary: Authorization`; `If-None-Match` → 304 |
| `GET /{id}/export.csv` | UTF-8 with a BOM, `;`, CRLF; «№», «Студент», «19.11 п.3 пг.1» or the own column's (short) title; cells «5 в»; a value starting with `= + - @` is quoted with a leading `'` |
| `POST /{id}/entries/batch` | `{atomic, source, reason?, ops: [{opId, columnId, studentId, baseVersion?, grade?, markCode?, comment?, labelId?, overrideReason?, clear?}]}` (1..500 ops) → `{revision, results: [{opId, status, entry?, current?, problem?}]}` |
| `POST /{id}/columns`, `PUT /{id}/columns/{cid}`, `DELETE /{id}/columns/{cid}?version&withEntries&reason` | own columns (owner, ADMIN) |
| `GET /{id}/history?columnId&studentId&page&size` | `PageResponse<AuditDto>` newest first; a substitute sees its own columns only |
| `POST /{id}/history/{auditId}/restore` `{reason?}` | sets the cell back to the audit row's `before` (none = cleared) as a new audited write through the batch rules → the op result |
| `GET/POST /{id}/student-labels`, `PUT/DELETE /{id}/student-labels/{rowId}` | `{studentId, labelId, wholeGroup?, validFrom?, validTo?, version?, reason?}`; the gradebook's own labels and the group-wide ones of its group |
| `GET/PUT /{id}/subgroups` | the discipline's subgroup rows (and default rows of students without them), shape of `SubgroupAssignmentDto`; `PUT {from?, items: [{studentId, subgroupNumber?}], reason?}` (owner, ADMIN) |

**Read.** Students: every membership span in the group over the semester, one row per student in roster order
(`memberFrom` the first start, `memberTo` the last end or null, all spans in `memberships`), `status` today
(`ContingentQueries.statusesOn`), `subgroups` = the discipline's effective subgroup over the semester (only when
split). Columns sorted by date, position, subgroup; HIDDEN ones only for owner and ADMIN; each with
`startsAt`/`endsAt` from the bell profile, the lesson snapshot with the teacher and the change kind, `movedFrom`,
`entryCount`, `writable` and `readOnlyReason` (`READ_ONLY_ROLE`, `SUBSTITUTE_EXPIRED`, `COLUMN_ORPHANED`,
`COLUMN_HIDDEN`, `PAIR_NOT_STARTED`). Marks and labels: the college's and the caller's own, plus every other
teacher's mark or label the gradebook's cells, columns and student labels use, with `foreign: true` (shown, never
offered for input), so ADMIN, the curator and a co-owner read every cell and the CSV keeps every code. `split`: the load splits
the discipline or a column has a subgroup; `subgroups` = numbers in the columns ∪ the group's subgroups when the load
splits it. `lesson.origin` is the timetable's `LessonOrigin` (TEMPLATE, CHANGE, ADDITIONAL, BLOCK).

**ETag** = `"r<revision>-<hash>"`, the hash over: an md5 of ids and versions of the group's memberships and their
students, the semester's subgroup rows of the group, the marks and labels the caller sees or the gradebook uses, the
group's student labels, the group, the discipline, the owners' and the columns' teachers, and the semester row; the
caller's role and teacher; the owners; the bell times; today's date (a substitute's window); the number of today's
pairs that have started (a column opens at its pair's start).

**Batch rules**, per op, in this order; a failed op is `REJECTED` with `problem {code, detail}`:
- the column belongs to the gradebook and the caller sees it (a substitute's own expired pair goes on to
  `SUBSTITUTE_EXPIRED`), else `COLUMN_NOT_FOUND`;
- the caller may write it now (`readOnlyReason`); `READ_ONLY_ROLE` is reported as `JOURNAL_NOT_OWNER`;
- the student is in the group on the column's date and, for a subgroup column, in that subgroup of the discipline
  (discipline row over the default): `STUDENT_NOT_IN_GRADEBOOK`;
- `baseVersion` present and different from the stored version (null = no cell): `CONFLICT` with `current` and
  `ENTRY_CHANGED`;
- `grade` within the gradebook's scale (read under the gradebook lock, see «Grade scale»): `GRADE_OUT_OF_SCALE`
  «Оцінка в цьому журналі — ціле число від 1 до 5.»; `markCode` an
  active mark the caller sees, case ignored («Н» = «н»): `MARK_UNKNOWN`; `comment` ≤ 500: `COMMENT_TOO_LONG`;
  `labelId` an active CELL label the caller sees: `LABEL_UNKNOWN`; `overrideReason` only on a CONTROL_PERIOD column:
  `OVERRIDE_NOT_ALLOWED`. A `markCode` equal to the cell's current mark keeps it even when that mark is inactive or
  another owner's (an unchanged re-entry, an undo).

An absent field stays, `null` clears it, `clear: true` deletes the cell; a cell left empty is deleted. A repeated
`opId` of the same account (in the batch or applied before) is `DUPLICATE` with the first result's cell and writes
nothing. An unchanged value is `APPLIED` without an audit row. `atomic: true` (a paste) with any CONFLICT or
REJECTED: 422 `GRADEBOOK_BATCH_REJECTED` with `results`, nothing saved, no op id kept. Otherwise each APPLIED op
writes its cell, one audit row (CREATE / UPDATE / DELETE with the cell values, the mark by its code, `source`,
`reason`, `client_op_id`) and its `journal_client_op`; the revision grows once.

**Own columns.** Kinds MODULE, CONTROL, LAB, COURSE_PROJECT, OTHER; CONTROL_PERIOD is 422
`COLUMN_KIND_NOT_SUPPORTED` (phase 1b), LESSON 422 `COLUMN_NOT_CUSTOM`. `{kind, title (≤ 100), shortTitle? (≤ 20),
date (inside the semester), subgroupNumber? (0 or a subgroup of the group), labelId? (active COLUMN label),
countsInAverage?, version?, reason?, colour?, colourMeaning?}`. Position after the pairs of the day (101, 102, …). The kind does not change on
PUT (400). Writable any time. DELETE: a column with cells is 409 `COLUMN_HAS_ENTRIES` (`entries` = how many) unless
`withEntries=true`; an orphaned LESSON column may be deleted the same way, an active one is 422. Audit: CONFIG for
create and update (`before`/`after` = the column), DELETE_COLUMN with every cell in `before.entries`.

**Student labels.** A STUDENT label, active and visible to the caller, on a student who is in the group in
`[validFrom (default the semester start), validTo or the semester end]`, in this gradebook or group-wide
(`wholeGroup`): owner or ADMIN; the curator reads only (§11.2). Audit CONFIG with `student_id`.

**Subgroups.** 422 `GRADEBOOK_NOT_SPLIT` unless the load splits the discipline or a column has a subgroup. The rules,
history and errors are the admin's `/student-subgroups` for this discipline (`DisciplineSubgroups`). Audit CONFIG.

**Column colour (owner point 4).** Any column may be tinted with a palette token `red, orange, yellow, green, teal,
blue, violet, pink` (`ColumnColours`; the DB checks only the token's form, `V2_212`) and carry `colourMeaning`
(≤ 100, `V2_215`; kept only with a colour) for the legend. A PUT with `kind`, `version` and none of the descriptive
fields changes only the colour, for any kind; a LESSON column accepts nothing else (400). `colour` absent keeps,
`""` removes it with its meaning; `colourMeaning` absent keeps, `""` removes. Audit CONFIG.

**Pair topic (D-F3).** `lesson_log` (`V2_213`, one row per LESSON column, `topic` ≤ 500, row `version`).
`PUT /api/me/journal/columns/{cid}/log {topic, version|null, reason?}` (null version = no row yet; a blank topic
clears it and keeps the row). Writers are the column's cell writers (owner, ADMIN with reason, substitute on its own
pair while access lasts, a subgroup owner only for its subgroups); allowed before the pair starts and in a hidden
column, 422 in an orphaned (`COLUMN_ORPHANED`) or non-LESSON (`COLUMN_NOT_LESSON`) column. Audited CONFIG, bumps the
revision, `JournalEntriesChanged` with source `LESSON_LOG`. The read's `log` is `[{columnId, topic, version,
updatedAt, updatedBy}]`. Lane 2-1a extends this table (topic plan) with an ALTER.

## Grade scale (D-F1, `V2_211`)

`GradeScale` FIVE 1–5 (unsatisfactory 2), TWELVE 1–12 (3), HUNDRED 0–100 (59). Effective scale =
`gradebook.grade_scale` → `discipline_grade_scale` → `journal_setting.default_grade_scale` (seeded FIVE).
`GradebookDto.scale {scale, min, max, source, hasGrades, changeable, version}`. The owner changes the scale with
`PUT /api/me/journal/gradebooks/{id}/grade-scale` only while the gradebook holds no grades (else 422
`GRADE_SCALE_LOCKED`); ADMIN any time with a reason if every grade fits the new scale (else 422
`GRADES_OUT_OF_NEW_SCALE` with `outside`); a scale above `app.journal.grade-max` is 422 `GRADE_SCALE_NOT_ALLOWED`.
When an admin changes the college or a discipline default (`/api/admin/journal/settings`,
`/api/admin/journal/discipline-grade-scales`, both with `version`), gradebooks that follow that default and hold
grades are pinned to their former scale (locked in id order; a cell batch reads the scale in a statement after it
holds the gradebook lock, so it never validates against a default that changed while it waited). `V2_216` pins
gradebooks graded before `V2_211` under the old code default 1..12: no own scale and a grade above the inherited
scale → TWELVE (HUNDRED above 12); grades within 1..5 cannot tell their scale and keep inheriting. Averages are in the gradebook's own scale; `twos`
follow it. The rating reads `JournalGradeScales.ratingConversion()`: default 1–3 → 2, 4–6 → 3, 7–9 → 4, 10–12 → 5
and 0–59 → 2, 60–74 → 3, 75–89 → 4, 90–100 → 5 (an open question for the college, ROADMAP §11 Q1).

## Settings (`app.journal.*`, `JournalProperties`)

`grade-max` 100 (the system's upper bound of a grade, 5..100; `grade-min` is gone), `substitute-access-days` 14,
`client-op-retention` 30d. These are assumptions (§9), not college rules. College settings with a `version` live in
`journal_setting` (default scale, `teachers_see_group_journals`, rating conversion table).

**Speed (1f-1).** The teacher's gradebook list is one set-based statement (candidate ids first, columns and load
aggregated once): plan cost ~2 100 on the stand data instead of > 100 000, so it stays under PostgreSQL's
`jit_above_cost`; core sessions also run with `jit=off`. `GradebookListBudgetIT` asserts statements and plan cost
(601 gradebooks); the gradebook read loads cells as projections.

## How to test

`ColumnDiffTest` (every change kind of §4 and §11.3, each with a second diff that must be empty), `JournalColumnTest`,
`JournalSyncIT` (journal started before and after a real publication; an order with REPLACE_TEACHER, CANCEL,
MERGE_SUBGROUPS and ADDITIONAL; an order with a SWAP; a republication relinking by slot; two parallel creations and
two parallel syncs of one group; an unchanged sync reads 4 statements; 404 and 403 of the admin endpoints),
`JournalDictionaryIT` (builtins, scopes, shadowing both ways, versions, ownership, builtin rules, validation
messages), `CellRulesTest` (who writes what when, membership and subgroup of a cell, effective subgroup periods, role
order), `GradebookCsvTest`, `GradebookEtagTest`, `JournalColumnEntriesTest` (has data, MOVE audit),
`GradeAveragesTest` (the shared fixture), `JournalQueriesShapeTest`, `JournalQueriesIT` (absence rules, averages,
visibility, readers, pending, fill stats, budgets, the date index), `JournalEventsScenarioIT` (Modulith `Scenario`:
one batch → one event after commit; sources; structure events), `MyGradebookControllerTest` (`@WebMvcTest`: validation messages, 403 / 409 / 422 codes, ETag and 304, CSV, 401),
`EntryBatchIT` (audit row per op, atomic rollback, duplicate `opId`, conflicts, every rule's code, clear and restore,
a gone pair keeps a column with cells), `JournalAccessIT` (the role matrix over HTTP with tokens), `GradebookReadIT`
(25 × 80 read in ≤ 12 statements, 10 today; ETag after a cell, a mark and a membership change; own columns;
student labels; subgroups; CSV), `ModularityTests`, `ArchitectureRulesTest`.

## Known gaps

- A same-discipline MERGE_SUBGROUPS does not carry the subgroups' entries into the whole-group column (two to one,
  §11.3 moves only one to one); with entries they stay as orphans for the owner to move.
- A BLOCK has no single original lesson, so a block of the same discipline does not move columns either.
- An orphaned column cannot be moved to another pair yet («Перенести на іншу пару»): only deleted.
- No hide / unhide of columns; HIDDEN exists in the schema only.
- `pendingAttendance` treats a pair without any cell as not marked: a pair where everybody was present and nothing
  was written looks pending until the roll call records presence (1-2a/1-2b).
- The batch has no statement budget test (the design's «≤ 8 + inserts»); it reads a fixed number of queries.
- The ETag ignores catalog renames and bell profile edits (a reload shows them).
- The fact-parity check against `AccountingQueries` (§4) is not asserted yet.
- The sync reads 4 statements before writing, one more than the design's «≤ 3»: the advisory lock that keeps
  gradebook creation and sync of one group from deadlocking.

## Wave 1: control periods, now/today, live relay, visibility

Contract shapes and codes: `docs/CHANGELOG-CONTRACTS.md` «Diploma wave 1».

**Control periods (КП, `internal/controlperiod/`, `V2_205`).** A period of the builtin calendar kind «КП»
(`PeriodKind.CONTROL_PERIOD_ID`) gets one whole-group `CONTROL_PERIOD` column per gradebook of the group at the period's
last day (position 900 + number, outside the row average). `ControlPeriodSync` runs inside `ColumnSync.sync` for the
whole semester of the group on every `ScheduleChanged` (one statement when nothing changed): it renumbers and re-anchors
on a move (settings and overrides stay), detaches (ORPHANED, read only, last bounds kept) when the period is deleted or
no longer covers the group, and re-attaches when it covers it again. A teacher cannot create a КП column, may only
recolour it, and may delete it only once detached. Values are computed on read by the pure `ControlPeriodCalculator`
(shared cases: `testdata/control-periods.json`): the mean of the included grades with HALF_UP|FLOOR|CEIL to 0 or 1
decimals, a mark counts by its `average_mode` («н» ignored, «на» 0), fewer than `minGrades` → «н/а». A hand-set value
is the КП column's own cell with `override_reason`; the batch rejects a КП grade without a reason
(`OVERRIDE_REASON_REQUIRED`) just like the computation PUT. `?range=kp<N>` cuts columns, cells, log and derived values to
the КП bounds; the range is part of the ETag. Facade `ControlPeriods.valuesOf(gradebookIds)` (three statements).
`GradeAverages.lastControlPeriod` still reads the stored КП cell (an override); moving it onto `ControlPeriods` is
deferred until a consumer needs it, because it adds statements to budgeted reads.

**Now and today (`internal/now/`).** `GET /api/me/journal/now[?columnId]` picks the caller's current pair, else the
next one today (state CURRENT|NEXT|NONE), with the students of every group of a stream and the subgroups, their gradebook
positions, the cells in the grid's `GradebookEntryDto` shape and the marks; `/today` lists the day's pairs. The web
roll call (`/me/journal/now`) writes through the ordinary batch and queues offline.

**Live relay.** After a committed write `JournalSseRelay` sends `journal.changed {gradebookId, revision, reason?}` to
every account of `JournalQueries.readersOf`: owners, substitutes while their access lasts, the curator, and VIEWERs (the
group's teachers in the semester while `teachers_see_group_journals` is on). The author's own tabs get it too; the
saving tab ignores a revision it already holds.

**Visibility to students (`V2_207`, DEC-16).** `journal_entry.comment_public` (only with a comment), `journal_mark.excused`
(absence marks only), `journal_label.visible_to_student`; all default to hidden. The batch op takes `commentPublic`,
`GradebookEntryDto` returns it, and the audit keeps it so a restore brings it back. `JournalQueries.absenceHours` /
`studentAbsences` mark a pair excused when any of its columns carries an excused mark (curator excuses are applied in
`curator`). `StudentJournalQueries` (`studentGradebooks`, `studentEntries`, `studentAbsences`) is the student read: own
cells only, columns dated up to today inside the student's membership and subgroup, comments and labels only when
visible, no names and no `updatedBy` (`StudentJournalQueriesShapeTest`).

## Wave 2: topic plan, exports, group labels, contract event

**Topic plan and lesson log (J-02, `internal/topics/`, `V2_217`).** `topic_plan_item` belongs to a gradebook (the
teacher's plan) or a discipline (program topics the importer applied); `gradebook.topic_plan_version` versions the
whole list; `lesson_log` gained `plan_item_id`. `TopicPlanService` (whole-list PUT, paste and program import with a dry
run first), the pure `TopicSuggester` (kind match, a 4-hour item covers two pairs as «ч. 1/2», cancelled pairs re-flow)
and `LessonLogService` (audited CONFIG). Plan edits do not bump the gradebook revision; accepting suggestions bumps it
once and publishes one `JournalEntriesChanged` (source LESSON_LOG). Public `JournalTopicQueries.topicProgress` for
later lanes. Endpoints and codes: `docs/CHANGELOG-CONTRACTS.md` «Diploma wave 2». The importer reads topic rows from the
program table (`program/TopicPlan`) or, without one, through the AI purpose `PROGRAM_TOPICS`.

**Exports (J-07, `internal/export/`).** `GradebookSheet` is one table model for XLSX and DOCX (hidden columns left out,
a grade as a number, «5 в» as text, КП decimals, hand-set КП filled with the reason as a note, average in the
gradebook's scale, absence hours). `GradebookXlsx` writes SXSSF with frozen panes (3 rows × 2 columns), real dates, an
autofilter, A4 landscape and a «Умовні позначення» sheet; `GradebookPrintDocument` builds the archival DOCX through
`libs/office-docs` (18 columns per page, the names repeated); `GradebookPdfConverter` calls notification's converter
through `ServiceRestClients` (journal must not depend on reports). Data is read in one read-only transaction, rendering
happens after it. SQL: 13 statements per gradebook, a group file 7 + 12 per gradebook (a bulk read is deferred).

**Group labels.** `JournalStudentLabels` (public facade) lets the curator module write a student label into every
gradebook of the group (audited); it appears in each gradebook's legend.

**Contract event.** `internal/JournalContractPublisher` turns `JournalEntriesChanged` from the grid, phone, offline
queue, paste, AI-assisted values, a restore and own columns into `journal.entries.changed` v1 (ids only) inside the
writer's transaction; core's outbox sends it to notification for student digests.

## Wave 3: finals, the closing lock, debts, Sheets migration, reminder feed

**Finals (J-04, J-05, `internal/finals/`, `V2_208`, `V2_209`).** Every gradebook has a system «Підсумкова» column
(`SEMESTER_FINAL`) and, when the load has an exam, an «Іспит» column (`EXAM`); `FinalsSync` creates, moves and drops them
inside the column sync. `WeightedAverageCalculator` normalises weights and rounds once («на» counts as 0 and keeps its
weight); `FinalCalculator` applies the preset (college, КП average, КП with weights, running average), the exam weight
and credit («зар» / «нз»), with the precedence retake > hand-set grade > «на» > incomplete > computed. The college
formula lives in `journal_final_setting` (one row, ADMIN); a gradebook's own one in `final_formula`. `FinalsService`
closes a statement after a checklist (missing finals block it; empty pairs, pairs ahead, overrides and new debts are
warnings to confirm) and an admin reopens it with a reason. While `gradebook.closed_at` is set, every grade write answers
409 `FINALS_LOCKED`; topics, lesson logs and student labels stay writable, and the column sync skips the gradebook.
A close opens a `journal_debt` for every unsatisfactory, «нз» or «на» final; a retake liquidates it (audit op
`RETAKE`). Public API: `JournalFinals` (`finalsOf`, `closedState`), `JournalDebts`, event `JournalSemesterClosed`.
Batch warnings `REPEATED_DIGIT`, `PAIR_CANCELLED`, `STUDENT_ON_LEAVE` ride on `EntryBatchResponse.warnings[]`.
Exports show the statement's value in «Підс.» and the formula in the note. Endpoints and codes:
`docs/CHANGELOG-CONTRACTS.md` «Diploma wave 3».

**Sheets migration (J-08, `internal/sheets/`, `V2_218__journal_sheet_import`).** A teacher brings the old Google Sheets
journal as `.xlsx`, `.xls` or `.csv` (`/migration/preview`, `/apply`, `/imports`, `/imports/{id}/undo`). The reader is
bounded (20 MB; zip 16 MB per entry, 48 MB in all, 1000 entries, an inflate-ratio floor; 30 sheets, 400 rows, 250
columns); hidden sheets are skipped and merged month bands in the top 12 rows are spread over their columns. Columns are
placed in three steps: rules (a sheet date on a day with lessons), a Hungarian assignment of the rest to nearby free
lessons (each column may stay unassigned, so a cancelled pair does not steal a swapped one), then, for unresolved
columns only, the SPI `journal.SheetsColumnAdvisor` (implemented in `assist`; it sees masked headers and whitelisted
sample values, no student row). Students are matched exactly, normalised (initials, Latin «i», apostrophes) or fuzzily
(the teacher confirms); repeated rows merge. КП columns are skipped by default, since the journal computes КП. Apply is
one non-atomic batch with source IMPORT (one revision bump, one `JournalEntriesChanged`); `journal_sheet_import` keeps
each cell's value before and its version after, so undo is one atomic batch that refuses when any imported cell has
changed since. Previews live in memory (30 min, ≤ 3 per account, 30 in all), so a core restart drops them.

**Reminder feed and day activity (`internal/notify/`).** `PendingPairsService` lists ACTIVE lesson columns with no
entry at all whose bell has ended (for notification's journal reminders); `JournalDayActivity` gives absences and grades
of all groups on one date in one statement (the curator's daily summary).

**Lesson columns read.** `JournalLessonColumns` returns every gradebook of the groups in a semester with its LESSON
columns (state, teacher, change flag, entry count) in one native statement; «Стан журналів» compares it with the ledger.
