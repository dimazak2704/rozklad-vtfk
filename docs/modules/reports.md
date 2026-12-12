# Module `reports` (core, diploma)

Cross-module documents (F-05, D-05): built on demand as DOCX or XLSX through `libs/office-docs`, as PDF and page PNG
through notification's converter, kept as jobs for 7 days (DEC-42). A leaf module: nothing depends on it
(`ArchitectureRulesTest`). Web: `/admin/documents` (`docs/UI.md`).

## API for other modules (base package `ua.vtc.rozklad.core.reports`)

| Type | What |
|---|---|
| `ReportBuilder` (SPI) | one `@Component` per report: `definition()` (`ReportDefinition`: kind, title, description, scope, formats, params, channels, async), `normalize(params, context)` (defaults of optional params), `target(params, context)`, `build(params, context)` → `BuiltReport` (a `ReportDocument`, the file base name and the data revision) |
| `ReportCatalog` | the registered builders per channel |
| `ReportKind` | value type (not an enum): a new report is one new `@Component` |
| `ReportFormat`, `ReportChannel` (`ADMIN\|STAFF\|STUDENT`), `ReportScope` (`COLLEGE\|GROUP\|TEACHER\|STUDENT`), `ReportTarget`, `ReportParam(s)`, `ReportContext` | the request model |

## Schema

`V2_600__report_job`: `report_job` (kind, format, channel, status, requester, target, `params jsonb`, `data_revision`,
`file bytea`, `source_file bytea` = the DOCX/XLSX a PDF came from, error code and message, `expires_at`) and
`report_job_page` (cached PNG pages, cascade). `V2_601__report_signatory`: `report_signatory_set` (per kind, `version`)
with ordered `report_signatory` rows.

## Internals (`reports.internal`)

- `DocumentJobService`: sync kinds answer the file at once; async kinds run on a bounded pool (`app.reports.workers`
  2, `queue-capacity` 16; full → 503 `REPORT_QUEUE_FULL`) and announce SSE `documents.ready {jobId}` to the requester on
  DONE and FAILED.
- `ReportAccess`: admin everything; staff channel: the curator of the target group (`student_group.curator_teacher_id`
  of the caller's teacher) for GROUP, the teacher themselves for TEACHER, COLLEGE and STUDENT admin only; student
  channel: only the caller's own student (`StudentSelf`, implemented by `ContingentStudentSelf` over
  `ContingentQueries.studentByAccount`; an unlinked account → 403 `ACCOUNT_NOT_LINKED_TO_STUDENT`). `checkRead` repeats
  the rules on every read of a job: an admin costs no statement, a curator who lost the group loses the job (404).
  A gradebook scope is added with the first gradebook-wide builder.
- `DocumentStore`, `DocumentRenderer`; `PdfClient` calls notification `POST /api/internal/documents/convert`
  (`ServiceRestClients.forService`, SERVICE_CORE token, read timeout `app.reports.convert-timeout` 200 s): refused,
  401/403/503 → `CONVERTER_UNAVAILABLE` (PDF only), 413 → `REPORT_TOO_LARGE`, other failures → `CONVERSION_FAILED`.
- `SignatoryService` (versioned sets, ≤ 10, stale → 409 `SIGNATORIES_CHANGED`).
- `ReportRetention`: hourly delete of expired jobs; a watchdog every 5 min fails PENDING/RUNNING jobs older than 15 min
  with `REPORT_INTERRUPTED`.
- `GroupRosterBuilder` (`group-roster`): sync, DOCX/XLSX/PDF, admin and staff channels; students of the group on the
  date (`ContingentQueries.studentsOn`) in alphabetical order, subgroup when the group is split, curator, signatories.

## Endpoints

CONTRACTS §2 «Reports»: `/api/admin/reports/**`, `/api/me/reports/**`, `/api/student/me/documents/**` (catalog, build,
job, file, preview) and the admin signatories. Security rows: `security-matrix/0b-4b.csv`.

## How to test

Unit: `ReportParamsTest`, `ReportAccessTest`, `GroupRosterBuilderTest`, `PdfClientTest` (JDK HTTP server as token
endpoint and converter), `DocumentJobServiceTest`, `DocumentRendererTest`, `ReportsControllerTest`, `ReportsWiringTest`.
IT: `DocumentJobIT` (roster via admin and curator, reopened XLSX/DOCX, expiry, ownership, lost curatorship, background
run, page cache, retention, watchdog, signatories, SQL budgets: job status ≤ 1 statement, download ≤ 2, catalog 0; the
student channel resolves the linked student). ITs never call the converter: the default notification URL
`localhost:8084` is the running stand, so a future IT that exercises PDF must stub it.

## Teacher timesheet (wave 2, D-04)

`TeacherTimesheetBuilder` (kind `teacher-timesheet`, scope TEACHER, XLSX/DOCX/PDF, sync, channels ADMIN and STAFF):
a landscape grid of days with a total row, the semester plan/fact column and signature lines. It reads lessons through
`AccountingQueries.ledgerLessons(teacherId, YearMonth)`, which marks every lesson ended/hours exactly as the ledger
counts them. `GET /api/me/reports/timesheet?month=` (`MyTimesheetController`) returns the same data as JSON for the page
«Мій табель»: the own teacher by default, a colleague 403 `REPORT_FORBIDDEN`, admin any `teacherId`. Split subgroups
are separate rows; the totals equal the ledger when one teacher teaches the whole group. SQL: 16 statements for one
group (`TeacherTimesheetIT`).

## Known gaps

- PDF and preview depend on notification; with a slow queue a conversion can outlive core's 60 s read timeout and
  fail with `CONVERSION_FAILED` (notification allows 90 s per conversion and runs one at a time).
- Only `group-roster` exists; the student catalog is empty until the student documents arrive.
