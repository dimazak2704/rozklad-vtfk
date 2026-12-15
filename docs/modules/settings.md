# Module `settings` (core)

Typed system settings stored as JSON under dotted keys; a leaf module (others depend on it, it
depends on nothing but `shared`).

## API (base package `ua.vtc.rozklad.core.settings`)

- `SettingsService`: `current()` → `SystemSettings`, `update(settings, actor)`, convenience accessors
  (`approvalMode()`, `requiresConfirmation()`, `confirmTimeoutMinutes()`, `signatoryPosition()`,
  `signatoryName()`, `collegeName()`, `hoursPerPair()`, `showTeacherFullNames()`, `changesHistoryDays()`,
  `activeBellProfileId()`, `teacherMaxPairsPerDay()`, `fridayMaxPairs()`). Inside a transaction the table is read once: `current()` is kept as a
  transaction resource until the transaction ends, and `update` in the same transaction drops it. Outside a
  transaction each call reads the table.
- `ChangeApprovalMode {AUTO, CONFIRM, NOTIFY}` — own enum so settings does not depend on substitution; the
  substitution module maps it to its `ApprovalMode` (DOMAIN §7). `requiresConfirmation()` is true for CONFIRM
  only.
- `SettingsConstraint` (SPI): rules that need another module's data, e.g. calendar checks that the
  default bell profile exists and is active.
- `PublicHistory` (owner decision 14.11.2026): the public history window. `from()` = today of core's `Clock` −
  `changesHistoryDays` (meta's `publicHistoryFrom`), `weekFrom()` its Monday; `fullArchive()` is true for a token
  with ADMIN, DISPATCHER, TEACHER or SERVICE_NOTIFICATION (the bot limits its other chats itself); `requireDate(date)` (public
  changes) and `requireScheduleFrom(from)` (public schedules) throw `HistoryNotPublicException` (shared, 404
  `history-not-public` with `code` and `publicHistoryFrom`) for a visitor before the window; `scheduleLimit()` is the
  ICS start. Today and the current week are open without reading the settings, so the hot public requests cost no
  extra query. Implementation `internal.PublicHistoryWindow`; slices import `PublicHistoryTestConfiguration`.

## Keys and defaults

| Key | DTO field | Default |
|---|---|---|
| `substitution.approvalMode` | `approvalMode` (NOTIFY, CONFIRM, AUTO) | `NOTIFY` (`V1_805` moves an untouched stored CONFIRM to NOTIFY) |
| `substitution.confirmTimeoutMinutes` | `confirmTimeoutMinutes` (5..1440) | `120` |
| `order.signatoryPosition` | `signatoryPosition` | «Заступник директора з НР» |
| `order.signatoryName` | `signatoryName` | «Микола ПОЛІЩУК» |
| `general.collegeName` | `collegeName` | «Вінницький технічний фаховий коледж» |
| `accounting.hoursPerPair` | `hoursPerPair` (1..4) | `2` |
| `public.showTeacherFullNames` | `showTeacherFullNames` | `false` |
| `public.changesHistoryDays` | `changesHistoryDays` (0..365) | `7` (no migration row) |
| `calendar.activeBellProfileId` | `activeBellProfileId` | profile «2 зміни, 60 хв» (migration) |
| `generation.teacherMaxPairsPerDay` | `teacherMaxPairsPerDay` (1..8) | `4` (no migration row). The generator's soft limit «Забагато пар на день у викладача» (sent as `ProblemSnapshot.Teacher.maxPairsPerDay`) and the metric `teacherOverloadDays`. Not a college rule: 35 of 781 real teacher-days have 5–6 pairs (DOMAIN §13, Q2) |
| `generation.fridayMaxPairs` | `fridayMaxPairs` (1..8) | `3` (no migration row). «Максимум пар у пʼятницю»: the most pairs a group has on Friday, a hard rule of the generator (owner, 15.11.2026: Friday is an unloading day; DOMAIN §5), sent as `ProblemSnapshot.Group.fridayMaxPairs`, and counted by the B9 load pre-check |

Migration `V1_802__setting_defaults.sql` inserts the rows (only missing keys); `SystemSettings.DEFAULTS`
holds the same values for keys without a row (`activeBellProfileId` → `null`). A stored value of the
wrong type is an error (500 + log), never silently replaced by the default.

## Endpoints

`GET /api/admin/settings` (ADMIN, DISPATCHER), `PUT` (ADMIN only: settings are the system area, a dispatcher
gets 403) — the `SettingsDto` of CONTRACTS §2; PUT replaces all values
(`activeBellProfileId` may be `null`; a PUT without `changesHistoryDays`, `teacherMaxPairsPerDay` or `fridayMaxPairs`,
from an older client, keeps the stored value); only changed keys get a new `updated_by`/`updated_at`. A `SystemSettings`
built with the 9-argument constructor (callers that do not deal with generation) has the default daily limit and Friday
limit, one built with the 10-argument constructor the default Friday limit.

## How to test

`PersistentSettingsServiceTest`, `AdminSettingsControllerTest`, `PublicHistoryWindowTest` (bounds, staff, the
bot, other tokens, no settings read for today); defaults in the database are checked by
`CalendarApiIT.referenceDataIsSeededByMigrations`, the meta's `publicHistoryFrom` by
`CalendarApiIT.publicMetaAndBellsUseTheProfileInEffect`.
