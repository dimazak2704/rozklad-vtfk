# Diploma demo seed

Synthetic demo data for the diploma stand (ROADMAP F-08). It runs after the coursework seed and writes only through
core's REST API, signed in as the demo admin.

```bash
scripts/dev-stack.sh seed            # coursework data first: groups, teachers, semester, timetable
scripts/dev-stack.sh seed-diploma    # every step; safe to repeat
python scripts/seed_diploma/run.py --list
python scripts/seed_diploma/run.py w0b_7_journal     # one step
python -m unittest discover -s scripts/seed_diploma  # offline tests (no stand needed)
```

## Files

| File | What it does |
|---|---|
| `run.py` | CLI: loads the steps, signs in, runs them, exit code 1 with the reason on failure |
| `framework.py` | `Context` (admin client, demo account clients, stand date, active semester), `SeedError`, step loading and ordering |
| `client.py` | the HTTP client of `scripts/seed_demo.py` and the credentials of `infra/dev/demo-users.env` |
| `names.py` | generated Ukrainian-looking names (gender-agreed), demo e-mails `…@demo.rozklad.local` |
| `roster.py` | the deterministic plan: groups, students, funding, subgroups, at-risk habits, demo accounts |
| `steps/w0b_7_students.py` | subgroups, students, default subgroups, curators, one expelled and one on leave, `student1..3` linked |
| `steps/w0b_7_journal.py` | a semester of «н», «в» and grades 1..5 up to the stand date, reason «демо-дані» |
| `steps/w0b_5b_assist.py` | every AI purpose switched on (synthetic students only, DEC-10) |
| `steps/w1f_1_journal.py` | wave 1f: topics of the last six held pairs per demo gradebook, the last one a violet «контрольне опитування» column with its legend meaning, and the 12-point default for the first school-component discipline on the stand |
| `steps/w1_1a_control_periods.py` | lane 1-1a: one calendar period «Контрольний період 1» for the demo courses (semester start to the Friday of the eighth week, or the stand date), a sync of every demo group without КП columns, and one hand-set КП value with a reason in the first 4КІ1 gradebook |
| `steps/w1_3b_claims.py` | lane 1-3b: one open claim code for the first enrolled 4КІ1 student without a demo account (the code stays out of the log; print a fresh slip on its «Код доступу» page) |
| `steps/w1_5a_excuses.py` | two curator excuses (довідки) in 4КІ1: a medical one for `4КІ1/02` (`student2`) and a family one for `4КІ1/03`, on school days early in the semester |
| `steps/w1_7a_coefficients.py` | rating coefficients of the demo cohorts (specialty × course of 4КІ1, 4КІ2, 3КІ1) in the active semester: 0.4 for general disciplines, 0.6 for professional ones; rows an admin stored stay |
| `steps/w2_1a_topics.py` | lane 2-1a: synthetic program topics for every discipline of the demo gradebooks, plans copied from them (admin, reason «демо-дані»), topics accepted up to three weeks before the stand date with at least four suggestions left, so the «Теми пар» panel shows ghost topics |
| `steps/w2_5a_notes.py` | lane 2-5a: the college STUDENT label «Староста» (created once if missing) on `4КІ1/01` (`student1`) in every 4КІ1 gradebook, and one demo curator note each for `4КІ1/02` and `4КІ1/03` |
| `steps/w3_1a_closed_semester.py` | lane 3-1a: one closed statement of 4КІ1 (the first discipline with an exam, else a credit, that neither Кренцін nor Непийвода teaches; memberships cannot be back-dated, so it is a discipline of the active semester; a load without control forms, as on the stand, gets an exam on that gradebook's own final formula): unsatisfactory finals for `4КІ1/02..04`, satisfactory exam grades or hand-set finals with a reason for the rest, closed by the admin with «демо-дані» (three debts), and the debt of `4КІ1/03` liquidated by a retake |
| `steps/w3_2a_claims.py` | lane 3-2a: four demo achievement types when the catalogue has no active type, a pending claim of `student1` with a small PDF (the queue of `krentsin`) and an approved volunteering claim of `student2`; texts marked «демо», a repeated run writes nothing |
| `steps/w3_8a_classroom.py` | lane 3-8a: «Створити відсутні» for every 4КІ1 gradebook of `TEACHER2` and `TEACHER`, so the group has demo Google Classroom classes with codes; only when the Classroom provider is `FAKE` (never creates real Google courses) |
| `sheets_workbook.py` | not a step: writes a messy «old Google Sheets journal» CSV of one seeded gradebook for the Sheets migration walk (`--group 4КІ1 --discipline СТП --out <temp dir>/journal-4ki1.csv`); reads the stand only, the file belongs in a temp directory |
| `fake_core.py` | in-memory core for the offline tests |
| `fake_finals.py` | the finals, close and retake endpoints mixed into `fake_core.FakeCore` (lane 3-1a), and `finals_core()` with the teachers, the closed statement's lock and the final's reason for the step's own test |

## Adding a step (later lanes)

Add `steps/w<wave>_<lane>_<area>.py` with `run(ctx)` and, if it needs earlier data, `AFTER = ("w0b_7_students",)`.
Import `Context` and `SeedError` from `framework`, never from `run`. Rules:

- Idempotent: rebuild a deterministic plan (seeded from `roster.SEED`), read what the server has, write only what
  is missing. A second run writes nothing; test that on `fake_core.FakeCore` (extend it with the endpoints you call).
- Never overwrite data someone else entered: match by natural keys, send `baseVersion: null` or the row `version`.
- Synthetic data only: names from `names.py`, e-mails in `demo.rozklad.local`. Never real people, never Telegram
  bindings, never secrets in the log.
- Fail with a `SeedError` in Ukrainian that says what to do (for example «спершу scripts/dev-stack.sh seed»).

`roster.plan_all()` is the shared view of the demo students: `4КІ1/01` = `student1` (subgroup 1, steady),
`4КІ1/02` = `student2` (subgroup 2, at risk), `4КІ1/02..04` at risk, `4КІ1/29` expelled from semester start + 41
days, `4КІ1/30` on academic leave from start + 62 days, `3КІ1/01` = `student3`. Curators: `Кренцін` for 4КІ1,
`Непийвода` for 4КІ2.
