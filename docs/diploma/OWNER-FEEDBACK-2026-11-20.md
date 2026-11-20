# Owner feedback, 2026-11-20 evening, and wave 1f

The owner tried the journal on the diploma stand (4КІ3, `krentsin`). This file records what he asked for, turns
it into a short wave **1f** that runs after 0b and before wave 1, and changes a few roadmap decisions. It binds like
the ROADMAP; where they disagree, this file wins.

## 1. What the owner said (paraphrased)

1. **Grade scale.** Grades must not be fixed to 1–5. Some disciplines (the school component) use 12 points.
2. **Active cell.** After a click it must be obvious which cell is selected and that typing goes there. While
   editing, show a blinking caret. Double-click should open the editor, as in Google Sheets.
3. **Comments.** The envelope icon is unclear. Hovering or focusing a commented cell should show the comment, like a
   Sheets note.
4. **Column colour.** A teacher wants to colour a whole column, as in Sheets, not only put labels on cells.
5. **Pair topic.** He could not find where the topic of a pair goes. It has to be visible and editable from the
   grid.
6. **Other disciplines.** A teacher may want to *see* (read only) the journals of the other disciplines of the
   groups they teach. A real case: an English teacher of subgroup 2 graded a student of subgroup 1 by mistake.
   The system must keep preventing that, while still letting teachers look at the group's other journals.
7. **Speed.** Pages load very slowly. Measure where the time goes and really optimise it, not cosmetically.
8. **AI.** A real Anthropic key is in the diploma `.env`; budget is not tight (about $300 on the account). Pick
   models deliberately and write proper system prompts, so the features work as they would in production.
9. Labels and the legend under the grid are fine; pair number in the header is fine.

## 2. Decisions

- **D-F1 Grade scale per gradebook.** A college default scale (5) plus a per-discipline default (admin) and a
  per-gradebook override (owner, only while the gradebook has no grades or with a reason as admin). Scales: `FIVE`
  (1–5), `TWELVE` (1–12), `HUNDRED` (0–100). `APP_JOURNAL_GRADE_MAX` stays only as the upper bound of the system.
  Averages, КП and finals are computed in the gradebook's own scale. For the rating, a 12-point grade is converted
  to the 5-point scale through a configurable table (default: 1–3 → 2, 4–6 → 3, 7–9 → 4, 10–12 → 5). This is an
  open question for the college (§11 of the ROADMAP gets it); the table is a setting, not code.
- **D-F2 Read-only view of the group's other journals.** College setting `journal.teachersSeeGroupJournals`, on by
  default. A teacher who teaches a group (any discipline, current semester) can open every gradebook of that group
  read-only. Writing stays exactly as now (owner, substitute on the own pair, admin with reason). Subgroup
  ownership is enforced on write: a teacher who owns only subgroup N cannot write cells of students outside
  subgroup N. A test reproduces the English case.
- **D-F3 Pair topic.** Lanes 2-1a and 2-1c (topic plan) become **MVP**. In 1f the grid already gets a free-text
  topic per pair column (`lesson_log.topic`, same table 2-1a will extend). The topic shows in the column header
  tooltip and in column details, and is editable there. 2-1a later adds the plan and suggestions on top.
- **D-F4 AI models.** The college will run this on its own key and budget, so the choice is what the college
  would pay for, not the most capable model (owner, 2026-11-20). Per purpose, configurable in `application.yml`:
  - default `claude-sonnet-5-5` for NL ask over masked data and drafting texts; `claude-haiku-5-5` for extraction
    (roster parsing of messy tables, program topic extraction) **if** the eval shows it holds quality, else Sonnet;
    `claude-opus-5-5` only as the ceiling in the eval, never the default;
  - the choice is made by the eval: run each purpose's eval set on Haiku 5.5 and Sonnet 5.5 with two or three
    system-prompt variants and effort levels on the real key (money for testing is available), record accuracy,
    latency and cost per call in `docs/diploma/AI-EVAL.md`, pick the cheapest model and prompt that meets the bar;
  - adaptive thinking (default), effort `low` for extraction and `low`/`medium` for ask and drafting as the eval
    shows, structured outputs through `output_config.format` where the answer is data;
  - the coursework purposes keep their current models;
  - server-side refusal fallbacks on (`server-side-fallback-2026-07-01`, `fallbacks: "default"`);
  - stable system prompts first and cached (`cache_control` on the system block), the volatile masked payload last;
  - no prefill and no forced `tool_choice`; check `stop_reason` (`refusal`, `max_tokens`) before reading content;
  - daily budget on the stand `AI_DAILY_BUDGET_USD=5`; usage per purpose stays logged.
  Every payload still goes through the PII masking gateway; real names never leave the stand.

## 3. Wave 1f lanes

Base: `diploma` after Integration 0b. Ports 5251–5254. Merge order 1f-1, 1f-4, 1f-3, 1f-2.

**1f-1 «Journal backend: scale, colour, topic, group view, speed»**. Owns `journal/**`, migrations `V2_211`–`V2_215`.
- `V2_211__journal_grade_scale` (college default in settings, `discipline_grade_scale`, `gradebook.grade_scale`),
  validation in `EntryBatchService` by the gradebook scale, scale in `GradebookDto`, conversion table setting for
  the rating (read API for 1-7a).
- `V2_212__journal_column_colour` (`journal_column.colour`, one of the design palette tokens, nullable), set through
  the existing column update with optimistic locking and audit.
- `V2_213__journal_lesson_topic` (`lesson_log` with `topic` text ≤ 500, row `version`),
  `PUT /api/me/journal/columns/{cid}/log`, topic in the read DTO. 2-1a later extends this table, not a new one.
- D-F2 access: group view for teachers (setting, read only, `GET /api/me/journal/groups/{groupId}/gradebooks`),
  subgroup write rule with the English-case regression test, security matrix rows.
- Speed: the teacher gradebook list currently takes ~0.75 s inside core for 3 rows (correlated subqueries for every
  gradebook of the semester, role filter in Java). Rewrite as one query filtered in SQL; bound the read of one
  gradebook (target: list < 80 ms, read of a 30-student × 60-column gradebook < 150 ms warm on the stand), with SQL
  budget ITs.

**1f-2 «Grid feel: Sheets parity II»** (grid owner for 1f). Owns `GradebookGrid`, `CellEditor`, `GradebookPage`,
`GradebookToolbar`, `ColumnDetails`, `grid-model.ts`, `api/gradebook.ts` additions, `SHEETS-PARITY.md`.
- Active cell: strong selection frame on click and keyboard (not only `focus-visible`), row and column header
  highlight, blinking caret in the editor, double-click opens the editor, Enter/F2 as now.
- Comments: corner triangle indicator; hover or focus shows a popover with the comment, author and time;
  Shift+F2 edits; works on touch by long press.
- Column colour: «Колір стовпця» in the column menu, palette of 8 tokens with good contrast in both themes, tints
  header and cells, legend shows it if the teacher gives it a meaning.
- Topic: header tooltip and column details show and edit the topic.
- Grade scale: editor suggestions and validation follow the gradebook scale; the header shows the scale.
- Group view: from a journal, «Інші журнали групи» opens a read-only list; read-only grids look read-only.
- Verify in the browser at 360/390/768/1440 with real stand data.

**1f-3 «Performance pass»**. Owns everything performance-related outside `journal/**` and the grid files:
gateway, auth token validation, core non-journal endpoints, web app shell, routing, query client, nginx, compose
JVM flags.
- Measure first, on the stand with no lane builds running: cold and warm load of `/`, `/me`, `/me/journal`, a
  gradebook, `/admin`, `/admin/students`; per request: gateway time, core time, SQL count; web: bundle sizes,
  waterfall, time to first useful paint. Write the numbers to `docs/diploma/PERFORMANCE.md`.
- Fix the biggest causes with evidence: request waterfalls (parallel or prefetched queries), JWT/JWKS and user
  lookups per request, N+1 and missing indexes, oversized chunks (the 418 KB `GenerationPage` and 394 KB `index`
  chunks), cold JVM start (CDS/AppCDS or class data sharing, sensible heap), HTTP caching of static assets.
- Re-measure and record before/after. No budget raised to make a test pass.

**1f-4 «AI setup»**. Owns importer `ai/**` configuration and prompts, core `assist/**` prompts, `.env.example`.
- Apply D-F4 to every diploma AI purpose built in 0b (and to the coursework purposes only the fallbacks and
  `stop_reason` checks). Use the SDK version the importer already has; check the builder names against the SDK
  rather than guessing.
- System prompts in Ukrainian-aware English, stable, versioned in resources, with a short eval set per purpose
  (masked fixtures, expected structured output) that runs against the fake provider in CI and, with
  `-Dai.live=true`, against the real API on demand. Run the live eval once on the stand and record cost and results
  in the handoff.

**Integration 1f.** Reseed, walk the owner's nine points on the stand at 360/390/768/1440, record the performance
numbers before and after, and update `CHANGELOG-DIPLOMA.md` in Ukrainian.
