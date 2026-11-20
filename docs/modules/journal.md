# Module `journal` (core, diploma)

The e-journal: gradebooks per semester × group × discipline, their LESSON columns kept in step with the dated
lessons, and the dictionaries of marks and labels. Design: `docs/diploma/PHASE-1-JOURNAL.md` §3, §4, §11 (section 11
is binding). This page covers step BE2; cells, the audit, the gradebook read and custom columns come next.

Depends on `timetable` (lessons), `substitution` (the change behind a changed lesson), `load`, `calendar`, `catalog`,
`identity` (the signed-in teacher) and `shared`. It reads `contingent` only through `ContingentQueries` (later steps).
No coursework module may depend on it (`ArchitectureRulesTest.courseworkDoesNotDependOnDiplomaModules`).

## Schema (`V2_200`, `V2_201`)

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

Only entries make a column «has data» (§11.3). The entries do not exist yet: `ColumnEntries` is the seam, and
`NoEntriesYet` (no column has entries, a move audits nothing) is the bean until BE3 replaces it with the real
`journal_entry` count and the MOVE audit.

`ColumnSync.sync(semester, group, from, to, extraDisciplines)` runs in one transaction: a transaction advisory lock
of the group's journal, the group's gradebooks `FOR UPDATE` in id order, missing gradebooks inserted in discipline
order (`ON CONFLICT DO NOTHING`), the lessons (one JPQL with the change joined), the columns, then the writes. A
gradebook whose columns changed gets `revision + 1` and `synced_at`. Repeating a sync changes nothing.

Triggers:
- `ScheduleChangedListener` (`@ApplicationModuleListener` on the in-process `ScheduleChanged`, so after the
  publisher's commit, in its own transaction): every named group of every semester that has gradebooks, over
  `[min(dates), max(dates)]` clipped to the semester, past dates included (back-dated orders). Groups in id order. A
  semester without gradebooks is ignored: the admin starts the journal.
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

## How to test

`ColumnDiffTest` (every change kind of §4 and §11.3, each with a second diff that must be empty), `JournalColumnTest`,
`JournalSyncIT` (journal started before and after a real publication; an order with REPLACE_TEACHER, CANCEL,
MERGE_SUBGROUPS and ADDITIONAL; an order with a SWAP; a republication relinking by slot; two parallel creations and
two parallel syncs of one group; an unchanged sync reads 4 statements; 404 and 403 of the admin endpoints),
`JournalDictionaryIT` (builtins, scopes, shadowing both ways, versions, ownership, builtin rules, validation
messages), `ModularityTests`, `ArchitectureRulesTest`.

## Known gaps

- No cells yet: nothing is ever ORPHANED in practice until BE3 replaces `NoEntriesYet`.
- A same-discipline MERGE_SUBGROUPS does not carry the subgroups' entries into the whole-group column (two to one,
  §11.3 moves only one to one); with entries they stay as orphans for the owner to move.
- A BLOCK has no single original lesson, so a block of the same discipline does not move columns either.
- No gradebook list or read endpoint yet (`GET /api/admin/journal/gradebooks`, `/api/me/journal/gradebooks/**`).
- The fact-parity check against `AccountingQueries` (§4) is not asserted yet.
- The sync reads 4 statements before writing, one more than the design's «≤ 3»: the advisory lock that keeps
  gradebook creation and sync of one group from deadlocking.
