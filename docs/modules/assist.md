# Module `assist` (core, diploma)

AI help for other modules (F-06). Every request is masked against the real roster of the caller's scope before it
leaves core, the importer checks it again, and names are put back only in core. Calls go to the importer's assist API
(`docs/modules/importer.md` §11); without a key the diploma stand answers with labelled demo samples.

## API (base package `ua.vtc.rozklad.core.assist`)

```java
AssistAnswer a = assist.ask(AssistRequest.of(AssistPurpose.STUDENT_LIST_LAYOUT,
        MaskingScope.group(groupId, date).with(entriesWithRecordBooks), inputJson)
        .keep(currentUser.id(), null));          // optional: stores the masked answer for 7 days
a.output();        // names put back as «Прізвище Ім'я»
a.maskedOutput();  // [S1] tokens; a.pseudonyms() = token → student id
```

- Never call `ask` inside a database transaction (up to 30 s). The facade does not check access: the caller picks the
  scope after its own check; a wider scope only masks more.
- No ids, UUIDs or timestamps in the input: digit runs of 6+ are masked (and the importer rejects them).
- Rules paths catch `AssistException` (or check `mode(purpose) != OFF`) and carry on without AI.
- Errors (ProblemDetail with `code`, Ukrainian detail): `AI_DISABLED` 503 (purpose off or no provider),
  `AI_UNAVAILABLE` 503 (importer down, timeout, token refused, contract errors; a timeout adds `Retry-After: 30`),
  `AI_BUDGET_EXCEEDED` 429,
  `AI_PAYLOAD_REJECTED` 422 (core's own leak check, the importer guard, or input over 100 000 chars),
  `AI_ANSWER_INVALID` 502.
- `SmallCountSuppressor.count(n)` → `n` or `"<3"`; `categories(map)` merges 1–2-student categories into «інші». Use it
  for every aggregate sent to AI.

## Masking (`internal.masking`)

`RosterMasker` removes the roster's names from text and JSON keys and values: surnames in every case (-енко,
-ський/-ська, -ь, -ець, consonant endings, -ов/-ова, і→е/о alternation, г/к/х→з/ц/с), first names, patronymics,
diminutives (`names-diminutives.txt`), double surnames, every apostrophe form, Latin look-alikes and the official
transliteration; initials next to a name are absorbed, and initials choose between namesakes. Outside the roster a full
name or a surname with initials becomes `[PERSON]`, bare initials `[INITIALS]`. E-mails, phones, record books and 6+
digit runs become `[EMAIL]`, `[PHONE]`, `[RECORD_BOOK]`, `[NUMBER]`. `PseudonymMap` gives each student `[S1]`… for one
request, in memory only. A request that still contains personal data after masking is refused before any call.
`RosterHashes` sends the importer the salted hashes of every name form plus the placeholder allowlist.

Known limits: rule-based; vowel insertion («Швець → Шевця») is caught only by the stem fallback; ordinary words equal to
a roster name (Роман, Віра, Мороз) are over-masked by design.

## Schema and settings

`V2_700__assist_suggestion` (masked output + pseudonym → student id, `expires_at`; purged daily at 03:35 Kyiv) and
`V2_701__assist_purpose_setting` (one row per purpose with `version`; DEC-10 defaults: on = `STUDENT_LIST_LAYOUT`,
`PROGRAM_TOPICS`, `SHEETS_COLUMN_ALIGN`, `REPORT_INTENT`; off = the purposes with student data). The diploma stand turns
all of them on (`scripts/seed_diploma/steps/w0b_5b_assist.py`, synthetic students only). `app.assist.*` keys have code
defaults (`suggestion-ttl` 7d, `timeout` 30s, `status-ttl` 60s, `status-failure-ttl` 15s, `max-input-chars` 100000,
`status-timeout` 5s, `warm-up` true).

First call after a deploy (wave 1f measured over 40 s, core then waited 10 s): the AI call waits 30 s, the mode
request has its own 5 s client, and `AssistWarmUp` asks the importer for its mode once after start-up in the
background (no AI call). The importer gives up at 25 s (`AI_ASSIST_TIMEOUT`) and warms its provider client itself.
Every `AssistException` ProblemDetail carries `retryable`: `true` for `AI_UNAVAILABLE` and `AI_ANSWER_INVALID`,
so a page can offer «Спробувати ще раз».

## Endpoints

`GET /api/capabilities` (TEACHER, ADMIN, STUDENT) and `GET/PUT /api/admin/assist/purposes` (ADMIN): CONTRACTS §2–3.
Security rows: `security-matrix/0b-5b.csv`.

## How to test

`RosterMaskerTest` (generated rosters: case endings, apostrophes inside and outside the roster, double surnames,
diminutives, initials, contacts, JSON), `SmallCountSuppressorTest`, `DiminutivesTest`, `ImporterAssistClientTest`
(real HTTP server, every status mapping), `AssistServiceTest`, `ProviderStatusTest`, `AssistControllersTest`;
`AssistFacadeIT` with a stub importer and `support/PiiCanary` (seeded marker students never leave core). Every AI lane
seeds `PiiCanary`, captures the outgoing bodies with a stub importer and calls `PiiCanary.assertClean(bodies)`.

## Wave 3: questions, drafts, Sheets columns

**Questions (A-03, `internal/ask/`).** `GET /api/assist/query?q` reads a question into a whitelisted `QueryDsl`
(metric, group, discipline, student, period, comparator, threshold, grouping, order, limit). The rules read it first;
only when they cannot, the masked question goes to `NL_QUERY` through `AssistFacade`. The question is masked against the
roster of the named group (or of the caller's readable groups); an admin question without a group, or one spanning more
than `llm-groups-max` groups, skips AI (`AI_SKIPPED`). `POST /api/assist/query/run` checks the caller's scope before any
read (admin everything; a teacher the curated groups whole and the owned gradebooks' disciplines) and computes the table
from public queries only (≤ 5 statements). AI failures become `notices`, never an error.

**Drafts (A-04).** `POST /api/assist/draft` writes up to three variants of a grade comment, a message to parents, a
group announcement or a message to a student through `TEXT_DRAFT`; the context is masked against every group the
teacher relates to, and names come back only in core. There is no rules path: with the purpose off the web hides the
button. Per-account limit `app.assist.ask.ai-calls-per-hour` (60, in memory); also `max-question-chars` 500,
`max-draft-chars` 2000, `llm-groups-max` 20 (`AskProperties`).

**Sheets columns (`internal/sheets/AssistSheetsColumnAdvisor`).** Implements the journal SPI `SheetsColumnAdvisor` for
the Sheets migration: input `{columns:[{index, header, filled, values}], lessons:[{date, pair}]}`, headers masked against
the group's roster, `values` passed through the journal's whitelist (digits and known mark spellings), placements only
onto free lessons.

