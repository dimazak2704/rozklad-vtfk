# Module `contingent` (core, diploma)

Контингент: students, the history of their studies in groups (зарахування, переведення, академвідпустка,
відрахування, поновлення), dated funding, subgroup assignments per semester and discipline, and a bulk paste of a
group's list from Google Sheets with a dry run. The e-journal reads it through `ContingentQueries`. Design:
`docs/diploma/PHASE-1-JOURNAL.md` §3, §11.1, §11.10, §11.12 (section 11 is binding).

Depends on `catalog` (groups, subgroups, disciplines), `calendar` (semester dates) and `shared`. No coursework module
may depend on it (`ArchitectureRulesTest.courseworkDoesNotDependOnDiplomaModules`, which covers `journal` too).

## API for other modules (base package `ua.vtc.rozklad.core.contingent`)

| Type | What |
|---|---|
| `ContingentQueries` | `studentRefs(ids)`; `studentsOn(group, date)`; `members(group, from, to)` (one `GroupMember` per membership span sharing a day with the range, not clipped; one query with the names); `memberCounts(groups, from, to)` (distinct students per group, one query); `statusOn(student, date)`; `statusesOn(students, date)` (one query); `subgroupOf(student, group, discipline, date)`; `subgroupAssignments(semester, group)` (history included, for in-memory resolution); `cohort(group, discipline, k, date)` (k = 0 the whole group) |
| `DisciplineSubgroups` | the journal owner's subgroups of one discipline: `rows(semester, group, discipline)` (the discipline's rows, plus default rows of students without any), `assign(semester, group, discipline, from, items)` with the rules and errors of `/student-subgroups`; implemented by `SubgroupAssignmentService` |
| `Subgroups.resolve` | pure resolution of a student's subgroup on a date: the assignment for the discipline wins over the default one |
| `StudentRef` | id and name parts, `fullName()`, `shortName()` («Прізвище І. П.»), `ROSTER_ORDER` (Ukrainian alphabet, `UkrainianOrder.NATURAL`) |
| `MembershipSpan`, `SubgroupSpan`, `GroupMember` | read models; dates inclusive, `validTo`/`to` `null` = open |
| `StudentStatus` | `STUDYING`, `ACADEMIC_LEAVE`, `EXPELLED`, `GRADUATED`, `NOT_ENROLLED` (derived, never stored) |
| `Funding` | `REGIONAL_ORDER` (бюджет), `CONTRACT`, `OTHER` |
| `ContingentQueries.studentByAccount(accountId)` | the student linked to an account (`student.account_id`), wave 0b |
| `CurrentStudent` | the caller's student: `current()` (empty for guests, non-students, unlinked accounts), `requireStudentId()` (401 without a caller, 403 `ACCOUNT_NOT_LINKED_TO_STUDENT` otherwise; the code is `CurrentStudent.NOT_LINKED`) |
| Entities, repositories | `Student`, `StudentMembership`, `StudentFunding`, `StudentSubgroup` (foundation rule: base package) |

`ContingentSubgroupUsage` implements the catalog SPI: a subgroup with student assignments (history too) cannot be
deleted or renumbered (409 «… студенти в підгрупі, записів: N»).

## Schema (`V2_100`, `V2_101`)

- `student`: names, `record_book_no` (unique), `email` (unique on `lower(email)`), `account_id` (unique, phase 2),
  `needs_review`, `note`. **No status column** (§11.10).
- `student_membership`: `student_id` (cascade), `group_id`, `valid_from`, `valid_to` (NULL = open), `reason`
  (ENROLL, TRANSFER, PROMOTION, RETURN), `end_reason` (TRANSFER, PROMOTION, LEAVE, EXPEL, GRADUATE; set iff
  `valid_to` is), `order_ref`, `end_order_ref`. Index `(group_id, valid_from)`.
- `student_funding`: `funding`, `valid_from`, unique per student and date. In effect until the next record.
- `student_subgroup`: `student_id`, `semester_id`, `group_id`, `discipline_id` (NULL = default for every split
  discipline), `subgroup_number ≥ 1`, `valid_from`, `valid_to` (NULL = to the end of the semester). A number, not a
  FK, like load and timetable.

Overlaps of memberships and of subgroup rows are checked in code under the student's row lock
(`StudentRepository.lockById` / `lockAllById` in id order), following `LessonRepository.lockGroupDay`: there is no
btree_gist in the repo for an exclusion constraint.

## Endpoints (ADMIN)

| Method & path | Notes |
|---|---|
| `GET /api/admin/students?q=&on=&page&size&sort` | `PageResponse<StudentDto>`; `q` matches surname, first name, record book, e-mail; sort `lastName`, `firstName`, `recordBookNo`, `createdAt` |
| `GET /api/admin/students/{id}?on=` | `StudentDetailDto {student, memberships[], funding[], subgroups[]}` |
| `POST /api/admin/students`, `PUT /{id}` (+ `version`), `DELETE /{id}` | `StudentRequest {lastName, firstName, middleName?, recordBookNo?, email?, needsReview?, note?, version?}`; 201 + `Location`; a taken record book or e-mail is 400 on that field; `DELETE` takes history, funding and subgroups along, a reference from another module is 409 |
| `POST /api/admin/students/{id}/memberships` | `{action: ENROLL\|TRANSFER\|LEAVE\|EXPEL\|RETURN, groupId?, date, orderRef?}` → `StudentDetailDto`; `groupId` required (400) for ENROLL, TRANSFER, RETURN |
| `POST /api/admin/students/{id}/funding`, `DELETE /{id}/funding/{fundingId}` | `{funding, validFrom}`; a record on the same date is replaced |
| `POST /api/admin/students/bulk?dryRun=` | `{groupId, enrolledOn, semesterId?, orderRef?, text}` → `BulkResult {dryRun, canApply, group, enrolledOn, created, updated, unchanged, errors, rows:[{line, action: CREATE\|UPDATE\|UNCHANGED\|ERROR, studentId?, lastName, firstName, middleName, recordBookNo, email, funding, subgroup, changes[], errors:[{column, message}]}]}`; the real run with any row error is 422 `STUDENT_PASTE_INVALID` with the same `rows`, nothing saved |
| `POST /api/admin/students/import/preview` | multipart `file` (xlsx, xls, csv; ≤ 20 MB) or `text` (pasted rows), `enrolledOn`, `groupId?`, `semesterId?`, `orderRef?` → `ImportPreview {suggestionId, version: 1, dryRun, mapping {sheet, sheets, headerRow, firstDataRow, lastDataRow, nameOrder, columns:[{index, header, samples, role, confidence}]}, mappingSource RULES\|AI\|DEMO, confidence, missingRoles, warnings, bulk:[{groupCode, group, rows, result: BulkResult, problem}], canApply, format, ai {mode, asked, failure {code, message, retryable}}, issues:[{row, message, blocking}]}`. See «Group-list import» below |
| `POST /api/admin/students/import/apply?dryRun=` | `{suggestionId, version, overrides:[{index, role}], groupId?, enrolledOn, orderRef?, semesterId?, sheet?, headerRow?, firstDataRow?, lastDataRow?, nameOrder?, askAi?}` → `ImportPreview`; a dry run answers with `version + 1`, a save needs the latest. 404 `ROSTER_IMPORT_EXPIRED`, 409 `ROSTER_IMPORT_CHANGED`, 422 `ROSTER_MAPPING_INVALID` (`errors[{field: overrides}]`) or `ROSTER_IMPORT_INVALID`, 400 `overrides[i].index` |
| `GET /api/admin/students/import/template.xlsx` | the empty list template (`no-store`) |
| `GET /api/admin/groups/{id}/students?on=` | roster on the date (today by default): `[{student, membership}]` in roster order |
| `POST /api/admin/groups/{id}/students` | `{…StudentRequest fields, enrolledOn, funding?, orderRef?}` → 201, `Location: /api/admin/students/{id}` |
| `GET/PUT /api/admin/groups/{id}/student-subgroups?semesterId=` | `PUT {from?, items:[{studentId, disciplineId?, subgroupNumber?}]}` (≤ 500); `from` defaults to the semester start; `subgroupNumber` null removes the student from the split from then. Errors per item: `items[i].studentId` (unknown, not in the group in the semester, repeated), `items[i].disciplineId`, `items[i].subgroupNumber` (no such subgroup); `from` outside the semester |

`/student-subgroups` is not `/subgroups`: that path is the catalog's list of the group's subgroups.

### Group-list import (S-10, lane 1-6a)

`internal.roster`: any Excel/CSV list of a group (or rows pasted from a table) becomes one `StudentBulkService` dry
run per group, then one save.

- `RosterWorkbookReader`: xlsx/xls (POI; very hidden sheets skipped, formulas read as cached values, at most
  20 sheets × 2 000 rows × 40 columns) and csv (UTF-8 or windows-1251, delimiter guessed). Limits: 20 MB file, a
  pre-check unzip (entry ≤ 8 MB, total ≤ 32 MB, ≤ 500 entries) before POI, POI's inflate ratio 0.01, 60 000 cells, 2 000 000 characters, 500 characters a cell.
  ODS and other packages are 422 `ROSTER_FORMAT_UNSUPPORTED` with «save as .xlsx» (DEC-38); password-protected,
  damaged or zip-bomb files are 422 `ROSTER_FILE_UNREADABLE`; empty is 422 `ROSTER_EMPTY`; too large 413.
- `LayoutDetector`: header synonyms first (confidence 0.95 a column), cell shapes otherwise (0.8; split name parts
  0.7), the header row, the first and last data rows, the name order, and «Ім'я по батькові» in one cell is left
  unmarked (`missingRoles: [FIRST_NAME]`). Several sheets: the one with the most students; a sheet named after a
  group (`4КІ2`) names its rows. Title rows with a group code (`Група 4КІ2`) and a `GROUP` column split one sheet into
  groups; a code that is not in the catalog is a `bulk[i].problem`.
- Below confidence 0.75 the AI is asked through the SPI `contingent.RosterLayoutAdvisor` (implemented by
  `assist.internal.roster.AssistRosterLayoutAdvisor`, purpose `STUDENT_LIST_LAYOUT`). `ShapeMasker` sends at most 30
  rows × 20 columns × 6 sheets of shapes: `[S1]` for a full name, `[NAME]`, `[RECORD_BOOK]`, `[EMAIL]`, `[PHONE]`,
  `[DATE]`, `[NUMBER]`, `[TEXT]`, no file name, sheet names only when they are plain words; a header row goes verbatim
  only when no cell looks like a name and no word is in the target groups' rosters. The facade masks and checks it
  again. An answer that does not fit the file (unknown sheet, column or row outside it, a column twice, no student)
  is dropped for the rules (`ai.failure.code = AI_LAYOUT_UNUSABLE`). AI off, failing or not needed: `RULES`.
- Imports live in memory 30 minutes after their last use (3 per admin, 20 in all) and only for the admin who started
  them. Every dry run increments `version` and records a fingerprint of the layout, group, date, semester and the
  matched students' versions; the save re-checks inside one transaction and answers 409 when anything changed.

### Student accounts (wave 0b)

`PUT /api/admin/students/{id}/account {accountId, version}` links an existing STUDENT account of `auth`
(`AdminStudentAccountController`; the roles come from `identity.AccountDirectory`) → `StudentDetailDto`. 400 missing
field or unknown account (`errors[accountId]`), 404 unknown student, 409 `ACCOUNT_IS_STAFF` (ADMIN or TEACHER, even
next to STUDENT) or `ACCOUNT_LINKED_ELSEWHERE` (also when a race hits the unique index) or a stale `version`, 422
`ACCOUNT_NOT_STUDENT`, 503 when `auth` cannot be asked. The same account again changes nothing; a different account
replaces the link. Unlinking (`DELETE`) and bulk provisioning arrive with 1-3a. `StudentDto.accountId` is nullable.

`internal.StudentProfileContributor` adds `extensions.student = {id, groupId, groupCode, subgroups:[{disciplineId,
number}]}` to `GET /api/me` of a linked STUDENT for today, in one native statement (it joins `student_group` and
`semester` to stay at one statement; a schema change there must update it). `groupId`/`groupCode` are `null` outside
a group; subgroups are today's assignments in the semester containing today, the default one first. Staff and
services trigger no query.

## Decisions

- **Status is derived** from the membership history: a span covering the date → STUDYING; otherwise the end
  reason of the latest earlier span (LEAVE → ACADEMIC_LEAVE, EXPEL → EXPELLED, GRADUATE → GRADUATED); nothing
  earlier → NOT_ENROLLED (§11.10).
- **A change dated D means «from D»** (`MembershipRules`): the closed span ends on D − 1, the new one starts on D.
  - ENROLL / RETURN: no span may cover D or start after it (422 `STUDENT_ALREADY_STUDYING` naming the group,
    `MEMBERSHIP_LATER_EXISTS`); RETURN needs the latest span to have ended with LEAVE or EXPEL
    (`RETURN_WITHOUT_BREAK`).
  - TRANSFER / LEAVE / EXPEL: a span must cover D (`STUDENT_NOT_STUDYING`), start before D (`MEMBERSHIP_TOO_EARLY`),
    with nothing recorded after D; TRANSFER to the same group is `TRANSFER_SAME_GROUP`. A transfer carries an end
    already recorded on the old span over to the new one.
  - The resulting history is checked for overlaps once more (`MEMBERSHIP_OVERLAP`).
- **Subgroups keep their history** (§11.1): a change from F deletes rows starting on or after F, ends the row covering
  F on F − 1 and opens a new row from F (`SubgroupTimeline`). Setting the subgroup already in effect to the end of the
  semester is a no-op, so a repeated request or paste changes nothing. A discipline row beats the default row.
- **Paste** (`StudentTsv`): columns ПІБ, № залікової книжки, e-mail, фінансування, підгрупа. A header row maps the
  columns by title in any order; without one the columns are positional, and a paste whose second column holds
  e-mails has no record book column. A leading row-number column is dropped, Sheets quotes are removed. ПІБ =
  surname, first name, the rest is the middle name. Funding words: «бюджет», «б», «регіональне замовлення», «рз»,
  «державне замовлення», «дз» → REGIONAL_ORDER; «контракт», «к» → CONTRACT; «інше» → OTHER (parsing convenience, not
  a college rule). At most 200 rows. Duplicates inside the paste (record book, e-mail, the same name without either)
  are errors on the later row.
- **Matching** a row to a stored student: record book, then e-mail, then the same normalized name among the group's
  students on `enrolledOn` (a namesake with a different record book or e-mail is another person; two namesakes are an
  error). A matched student studying in another group on that date is an error (the transfer is a separate, explicit
  action). One who does not study then is enrolled (RETURN after a leave or expulsion, otherwise ENROLL). Pasted record
  book (only when none is stored), e-mail, funding (from `enrolledOn`) and the default subgroup (from
  `max(enrolledOn, semester start)`) are applied; the name is updated to the pasted spelling. Empty cells never clear
  stored values.
- The real paste takes a transaction advisory lock per group and the matched students' row locks; it writes all rows or
  none. The dry run only reads.
- A subgroup column needs a semester: `semesterId`, or the one containing `enrolledOn` (400 `semesterId` otherwise).
- `PROMOTION` and `GRADUATE` exist in the schema for the year rollover but are not offered by the API: the college's
  rollover (does a group keep its id and change its code?) is not designed yet.
- Real student lists never go into the repository; tests use generated names (§11.10).

## How to test

`MembershipRulesTest` (each action, refusals, overlap, derived status), `SubgroupTimelineTest`, `SubgroupsTest`
(resolution, roster order), `StudentTsvTest` (layouts, header, row numbers, quotes, errors, duplicates, funding
words), `AdminStudentControllerTest` (`@WebMvcTest`: validation messages, 422 codes, 404, 401/403, dry run routing),
`ContingentApiIT` (paste dry run / apply / repeat / update, all-or-nothing on errors, a student of another group,
membership history and rosters, subgroup history with the catalog guard, CRUD, funding, uniqueness).

## Web (admin)

`/admin/students` (`pages/admin/StudentsPage.tsx`, `components/contingent/`): with a group chosen, its roster today
(search on the page, funding, default subgroup); without one, a server search over all students with the derived
status, so those on leave or expelled are found too. The student card (`?student=`) shows the membership history with
the actions the status allows (`labels.actionsFor`), dated funding (add, remove, undo) and subgroup history. The
«Підгрупи» view assigns the default split or a split discipline's split from a date, one radio group per student.
`/admin/students/paste` checks a paste with `dryRun` first and offers saving only while the checked input is unchanged.
Membership changes, subgroup changes and a paste go to the undo journal as final (history is only appended).

## Known gaps

- No endpoint to correct or delete a recorded membership span; a wrong history is fixed by deleting the student
  (cascade) until a correction flow is designed.
- Year rollover (PROMOTION) and graduation are not implemented.
- The teacher endpoint for subgroups (`/api/me/journal/gradebooks/{id}/subgroups`, §11.12) lives in the journal and
  writes through `DisciplineSubgroups`.
- Cells and student labels of the journal reference students without cascade: deleting a student who has them is
  409 (the journal's data never disappears silently).

## Wave 1: student accounts, claim codes, roster import

Contract shapes and codes: `docs/CHANGELOG-CONTRACTS.md` «Diploma wave 1».

**Accounts (DEC-15, DEC-20, `V2_104`).** `GET|POST /api/admin/groups/{groupId}/student-accounts[?dryRun]` gives the
access state of today's roster (`NONE|GRANTED|SIGNED_IN|DISABLED`) and plans or runs «Надати доступ групі» with one
`action` per student (`CREATE`, `LINK`, `ENABLE`, `KEEP`, `KEEP_DISABLED`, `DISABLE`, `NO_EMAIL`, `STAFF_EMAIL`,
`EMAIL_IN_USE`, `FAILED`); one refusal never stops the group. `POST|DELETE /api/admin/students/{id}/account` grants or
disables one account (the link is kept; `account_disabled_by = ADMIN`). The account id is
`UUID.nameUUIDFromBytes("rozklad:student-account:" + studentId)`, so a retry or two admins at once make one account.
Accounts are created through `identity.AccountProvisioning` (auth `POST /internal/accounts/batch`, chunks of 200).
`AccountLifecycleJob` (nightly `0 55 3 * * *` Kyiv) disables an account 30 days (`app.contingent.account-grace`) after
the last membership ended and re-enables only the accounts it disabled itself.

**Claim codes (DEC-21, DEC-34, `V2_102`).** `GET|POST|DELETE /api/admin/students/{id}/claim-code`: a one-time code of 10
Crockford base32 characters (printed `XXXXX-XXXXX`; O→0, I/L→1) valid 72 h (`app.contingent.claims.lifetime`), stored as
SHA-256 only and handed to auth as a ticket; a new code revokes the previous one. The POST answer is the only place the
code appears. Facade `StudentClaims` (`issue`, `revoke`, `current`) does not check the caller: a later curator lane must.
The sign-in side is in `docs/modules/auth.md`.

**Roster import (S-10).** `POST /api/admin/students/import/preview` reads xlsx/xls/csv (≤ 20 MB) or pasted text, finds the
header, the data rows and the groups on the sheet by rules, asks AI help only when the rules are unsure (purpose
`STUDENT_LIST_LAYOUT`, masked table shape only: no names, record-book numbers or e-mails), and returns the mapping with a
dry run of the bulk enrolment per group. `POST …/import/apply?dryRun` writes all groups or nothing (409
`ROSTER_IMPORT_CHANGED` when the mapping changed, 404 `ROSTER_IMPORT_EXPIRED`). `GET …/import/template.xlsx` is the
blank list. The web page `/admin/students/import` replaced the old paste page.
