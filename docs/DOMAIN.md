# Domain — rules, schema, source formats

Language: identifiers English, all user-facing text Ukrainian. Time zone `Europe/Kyiv`.
Evidence: real college files in `seed/` (Excel schedule 2025/26, order photos №35/№96/№105,
discipline programs) and the college site (bells, curriculum).

## 1. Glossary

| UA | Code | Meaning |
|---|---|---|
| група | `StudentGroup` | e.g. `4КІ1` = course 4 + specialty letters `КІ` + number 1. Has `shift`, `size`, curator, home room (reference only: rooms belong to teachers, §5) |
| підгрупа | `Subgroup` | split of a group for labs / foreign language. `subgroupNumber` 1..n; **0 = whole group** |
| потік | `Stream` | one lesson for several groups (optional, same teacher/room/slot) |
| викладач | `Teacher` | short form `Кренцін М.Д.`, display `Кренцін`; cycle commission; STAFF or PART_TIME |
| дисципліна | `Discipline` | full name + short name (`СТП`) + aliases |
| аудиторія | `Room` | number/name, type, capacity, `maxParallel` (sports hall «с.з.» hosts several groups at once) |
| навантаження | `LoadItem` | group × discipline × semester: hours/week, planned hours, teacher(s), subgroup split |
| пара | pair | numbered slot of a day (1..8); times come from the active bell profile |
| чисельник / знаменник | parity `NUMERATOR`/`DENOMINATOR` | alternating weeks; lessons can be `BOTH`, NUM-only or DEN-only |
| базовий розклад | `TimetableVersion` + `TemplateLesson` | weekly template (weekday × pair × parity) |
| заняття на дату | `Lesson` | materialized occurrence for a concrete date — the single source for schedule, changes, accounting |
| відсутність | `Absence` | teacher absence (dates, pairs, reason category) |
| заміна / зміна | `Change` | a modification of the schedule on a date (replacement, cancellation, extra pair, …) |
| розпорядження | `OrderDocument` | official daily order listing changes for a date, numbered per semester |
| виправлення | correction | a published order corrected under the same number and date (owner, 15.12.2026); the default for changes after publication |
| доповнення | amendment | a separate order with its own number after the main one (only new rows); kept for old and imported paper orders, not issued any more |
| вичитано | finished | discipline's planned hours are reached |
| зміна (shift) | `shift` 1/2 | first shift pairs 1–4; second shift pairs 5–8 Mon–Thu and 4–6 Fri |

## 2. Calendar & parity

- Study days Mon–Fri. Week = Monday-based. Week 1 = week containing `semester.startsOn`.
- `parity(week n)` = `firstWeekParity` (default NUMERATOR) for odd n, the other for even n;
  `week_parity_override` wins. **Verified**: semester start 01.09.2026 (Tue) ⇒ week of 19.10.2026 is week 8 ⇒ ЗНАМЕННИК (matches order №35).
- **Period kinds are data** (owner's decision 15.11.2026): a calendar period has a kind (`period_kind`: code as in the
  college's academic calendar — К, НП, НС, ЗУ…, name, colour, aliases, note template) and every kind has exactly one
  **effect** from a closed list in code. Behaviour comes from the effect only; on overlap DAY_OFF > SUSPEND > ONLINE > INFO:
  | Effect | Lessons | Site and bot | College codes (builtin defaults) |
  |---|---|---|---|
  | `DAY_OFF` | removed for everybody in scope; with scope ALL the date is not a study day of the college | «навчання немає» + title | К (канікули), С (святкові дні), БЗ (без занять) |
  | `SUSPEND` | the groups in scope are not at their pairs; teachers work | a block «{вид}: {назва}», supervisors, room | НП, ВП, ПП, Т (practices), ЗУ (збори), НС (національний спротив), І (сесія), Д (ДПА), А (атестація) |
  | `ONLINE` | kept, online/mixed (`studyMode`), the room is free | «дистанційно» mark | ФН (форма навчання, internal) |
  | `INFO` | not touched | note of the day | Р (резерв), ВКР |
  Defaults by the owner's answers of 15.11.2026: І, Д, А suspend the regular pairs (the effect is a switch, no code);
  НС is SUSPEND with room 401 in its title and note and no ОНС lessons yet (a later `BLOCK` effect will give a block its own
  pairs, teacher and room). A new kind (a new law, a new practice) is added by the dispatcher in «Види періодів»; a new
  effect needs code. Builtin kinds keep their code and are switched off instead of deleted; an inactive kind keeps its
  periods working. Changing the effect of a kind with periods is a calendar edit of all of them (§6: lessons follow from
  today on, the same 409 for live changes, tried first with a dry run).
- A date has lessons if inside the semester and not inside a DAY_OFF period for everybody (scope ALL). DAY_OFF and
  SUSPEND periods whose scope includes a group remove that group's lessons. A SUSPEND period may have supervisors
  (керівники, teachers assigned by the dispatcher) and a room (display only, it does not occupy the room); the group's
  schedule shows the block with them on its days, a supervisor's schedule shows «Керівництво практикою» (other kinds:
  «Керівництво: {вид}»). How practice hours are counted is an open question. ONLINE periods keep lessons but mark them
  online (ONLINE/MIXED; the most specific decides: group > course > all, then the later start) and produce notes for
  orders (e.g. «Групи 4КІ з 01.09.26р. по 31.10.26 навчаються – дистанційно.»).
- **Academic calendar (графік освітнього процесу).** The college's XLSX is imported whole (importer
  `ACADEMIC_CALENDAR_XLSX` → core `POST /api/admin/import/calendar-periods`): runs of equal codes become periods (Monday
  to the Friday of the last week), cut to the semesters of the system; days outside every semester (January–February of
  4th-course groups) are listed, not stored — one timetable per semester, no separate January–February timetable, and
  semester bounds are not per group. The import touches only its own rows (`source = IMPORT`, by `source_key`); a row the
  dispatcher edited becomes MANUAL and is only reported. Theory weeks and exams per group and semester (columns E–H) go to
  `group_semester`; the plan does not use them (the graph's semester can be longer than the system's: 4th course to
  14.02), accounting shows them as a cross-check next to the theory weeks counted from the calendar (§9).
- Bell profiles (from Excel sheets «дзвінки (2 зм)», «дзвінки» and the college site). Active default = **«2 зміни, 60 хв»**:
  - Mon–Thu: 1 08:30–09:30, 2 09:40–10:40, 3 11:00–12:00, 4 12:10–13:10, 5 13:30–14:30, 6 14:40–15:40, 7 16:00–17:00, 8 17:10–18:10
  - Fri: 1 08:30–09:30, 2 09:40–10:40, 3 11:00–12:00, 4 12:20–13:20, 5 13:30–14:30, 6 14:50–15:50
  - «2 зміни, 50 хв» Mon–Thu: 08:30-09:20, 09:30-10:20, 10:40-11:30, 11:40-12:30, 12:50-13:40, 13:50-14:40, 15:00-15:50, 16:00-16:50; Fri: 08:30-09:20, 09:30-10:20, 10:40-11:30, 11:50-12:40, 12:50-13:40, 14:00-14:50
  - «1 зміна, 80 хв»: 08:30-09:50, 10:00-11:20, 12:00-13:20, 13:30-14:50
- Shift windows (table `shift_window`): shift 1 → pairs 1–4 Mon–Fri; shift 2 → pairs 5–8 Mon–Thu, 4–6 Fri.
  In the real schedule the 2nd course is shift 2, other courses shift 1. The windows bind the **regular weekly
  timetable** only (editor, generator, version publication). A change or an order may put a pair on any pair
  1–8 whatever the group's shift (owner's rule, round 7); its times come from the same bell profile of the date.
- Hours per pair: setting `accounting.hoursPerPair` (default 2 academic hours, even though pairs are 60 min now).

## 3. Core schema (PostgreSQL, Flyway, module ranges in ARCHITECTURE §8)

All tables: `id uuid pk`; mutable aggregates also `created_at`, `updated_at timestamptz`, `version bigint`.

**catalog**
- `department(name, short_name)`
- `specialty(code '123', letters 'КІ', name, department_id)`
- `cycle_commission(name)`
- `teacher(last_name, first_name, middle_name, short_name, display_name, cycle_commission_id, employment 'STAFF'|'PART_TIME', email, active, account_id uuid unique null, needs_review bool)`
- `teacher_alias(teacher_id, alias, normalized unique)`
- `discipline(name, short_name, color, active, needs_review bool)`; `discipline_alias(discipline_id, alias, normalized unique)`
- `teacher_discipline(teacher_id, discipline_id)` — competence (not used by the substitute ranking since round 7)
- `building(name)`; `room(building_id, name, type, capacity, max_parallel int default 1, active)`;
  room types: `CLASSROOM, COMPUTER_LAB, LAB, GYM, SPORTS_GROUND, OTHER`
- `student_group(code unique, course, specialty_id, number, size, shift, curator_teacher_id, home_room_id, active)`
- `subgroup(group_id, number, name, size)` — created when a group is split; number 0 is implicit (not stored)

**calendar**
- `academic_year(name, starts_on, ends_on)`
- `semester(academic_year_id, number, name, starts_on, ends_on, first_week_parity, weeks_count, bell_profile_id, active)`
- `week_parity_override(semester_id, week_start, parity)`
- `bell_profile(name, active)`; `bell_slot(profile_id, weekday 1..5, pair_number, starts_at time, ends_at time)`
- `shift_window(shift, weekday, first_pair, last_pair)`
- `period_kind(code unique case-insensitive, name, effect DAY_OFF|SUSPEND|ONLINE|INFO, color '#RRGGBB' null, aliases text[], note_template null, builtin, active, position)` — 15 builtin rows with fixed ids (`V1_203`)
- `calendar_period(semester_id, kind_id → period_kind, title, starts_on, ends_on, study_mode OFFLINE|ONLINE|MIXED null (ONLINE effect only), order_note text null, scope ALL|COURSES|GROUPS, courses smallint[] null, room_id → room null (SUSPEND only, on delete set null), source MANUAL|IMPORT, source_key unique null)` + `calendar_period_group(period_id, group_id)` + `calendar_period_supervisor(period_id, teacher_id)` (SUSPEND only); the old column `kind` (HOLIDAY|NO_CLASSES|PRACTICE|STUDY_MODE|EXAM_SESSION) stays one release, nullable, written from the kind and never read (a trigger fills `kind_id` for SQL that writes only `kind`)
- `group_semester(semester_id, group_id, theory_weeks 1..53 null, exams 0..20 null, source, updated_at)`, pk `(semester_id, group_id)`

**load**
- `load_item(semester_id, group_id, discipline_id, lesson_kind LECTURE|PRACTICE|LAB|SEMINAR|MIXED, hours_per_week numeric(4,1), planned_hours int, split_subgroups bool, required_room_type null, preferred_room_id null, control_form EXAM|CREDIT|NONE, stream_id null, source MANUAL|CURRICULUM|PROGRAM|TIMETABLE_DERIVED, plan_source AUTO|FIXED, note)`
- `load_item_teacher(load_item_id, subgroup_number, teacher_id)` — subgroup 0 when not split

**timetable**
- `timetable_version(semester_id, name, status DRAFT|PUBLISHED|ARCHIVED, source MANUAL|IMPORT|GENERATED|COPY, effective_from, published_at, published_by, generation_job_id, metrics jsonb, notes)`
- `template_lesson(version_id, weekday, pair_number, parity BOTH|NUMERATOR|DENOMINATOR, group_id, subgroup_number, discipline_id, teacher_id null, room_id null, load_item_id null, lesson_kind, stream_id null, pinned bool, online bool)`
- `lesson(semester_id, version_id null, template_lesson_id null, date, pair_number, group_id, subgroup_number, discipline_id, teacher_id null, room_id null, room_exclusive bool, status SCHEDULED|CANCELLED, origin TEMPLATE|CHANGE|ADDITIONAL|BLOCK, change_id null, stream_id null, lesson_kind, online bool)`
  - partial unique indexes (status='SCHEDULED'): `(teacher_id,date,pair_number)` where teacher_id not null and stream_id null;
    `(room_id,date,pair_number)` where room_exclusive and room_id not null and stream_id null;
    `(group_id,subgroup_number,date,pair_number)`.
  - cohort overlap (whole group vs subgroup) is checked in code under a pessimistic lock on the group's lessons of that date.
- `generation_job(semester_id, status QUEUED|RUNNING|SOLVED|FAILED|CANCELLED, params jsonb, started_at, finished_at, best_score, progress jsonb, result_version_id, error, requested_by)`

**substitution**
- `absence(teacher_id, date_from, date_to, pairs smallint[] null (null=all day), reason_category SICK_LEAVE|VACATION|BUSINESS_TRIP|PERSONAL|OTHER, comment, source WEB|BOT|ADMIN, status ACTIVE|CANCELLED, created_by)`
- `change(date, pair_from, pair_to, group_id, subgroup_number, kind REPLACE_TEACHER|REPLACE_DISCIPLINE|SWAP|CANCEL|ADDITIONAL|ROOM_CHANGE|BLOCK|DISCIPLINE_FINISHED|MERGE_SUBGROUPS, swap_lesson_id null (SWAP: moved lesson, MERGE_SUBGROUPS: the other subgroup's lesson, REPLACE_DISCIPLINE: the other subgroup's lesson joined into one whole-group pair), original_lesson_id null, orig_discipline_id, orig_teacher_id, orig_room_id, new_discipline_id, new_teacher_id, new_room_id, second_teacher_id null, second_room_id null (a split into subgroups: subgroup 2's teacher and room), reason_code, reason_text, absence_id null, status DRAFT|PENDING_CONFIRMATION|CONFIRMED|DECLINED|CANCELLED|APPLIED, approval_mode AUTO|CONFIRM|NOTIFY, confirm_deadline, responded_at, response_comment, teacher_answer CONFIRM|DECLINE null, order_id null, reminded_at null, created_by)`
- `change_replaced_lesson(change_id, lesson_id)` — the lessons a BLOCK replaces (§7)
- `change_history(change_id, at, actor, from_status, to_status, comment)`
- `teacher_preference(teacher_id, semester_id, weekday, pair_number, kind UNWANTED|UNAVAILABLE, note)`

**order** (`order` is reserved → `order_document`)
- `order_document(semester_id, number int null, date, kind ORDER|AMENDMENT|CORRECTION, parent_id null, status DRAFT|PUBLISHED, title, weekday_label, parity_label, signatory_position, signatory_name, notes jsonb, published_at, published_by, notes_edited, imported, revision, corrected_at, corrected_by)`;
  unique `(semester_id, number)` where number not null; `imported` = a paper order of record (text only);
  a CORRECTION is only ever a DRAFT without a number, one per published order (`parent_id`); `revision` starts at 1
  and grows with each published correction
- `order_revision(order_id, revision, title, signatory_position, signatory_name, notes jsonb, items jsonb, room_changes jsonb, published_at, published_by, replaced_at, replaced_by)` —
  earlier versions of a corrected order, unique `(order_id, revision)`
- `order_numbering(semester_id pk, first_number 1..9999, updated_at, updated_by)` — the semester's first number
- `order_item(order_id, section CHANGES|ROOM_CHANGES, position, group_code, pair_label, from_discipline, from_teacher, reason_text, to_discipline, to_teacher, room_text, row_type REPLACEMENT|CANCELLATION|ADDITIONAL|BLOCK|FINISHED|AS_SCHEDULED|ROOM_CHANGE|MERGE_SUBGROUPS, change_id null)` — denormalized text snapshot (document of record)

**identity/settings/shared**
- `invite(teacher_id null, account_id null — exactly one, token_hash, expires_at, used_at, revoked_at, created_by)`
- `setting(key pk, value jsonb, updated_at, updated_by)`
- `processed_event(event_id pk, processed_at)`; Spring Modulith `event_publication` table (DDL from Modulith docs for PostgreSQL)

## 4. Load → weekly units

`pairsPerWeek = hoursPerWeek / hoursPerPair`; `whole = floor(p)`, remainder ≥ 0.25 and < 0.75 → one HALF
unit (NUM or DEN, chosen by the solver), ≥ 0.75 → one more whole. Examples: 3 h → 1 + ½; 4 h → 2; 2 h → 1; 1 h → ½.
Split subgroups ⇒ units per subgroup with that subgroup's teacher. Planned hours: §9 «Plan» (hours per week over the
days the group is on theory; a set number stays). Generator does **not** chase exact semester totals — the college
stops with «Вичит.» when hours are done; accounting forecasts that (§8).
Real example (curriculum КІ 2023 ред. 2025, semester 7, 22 weeks, 31 h/week): Комп. мережі 4 h,
Економіка та управління ІТ-проєктами 3 h, НДЕКСМ 2 h (24 lect + 20 lab = 44 h; the discipline program says 40),
Системне програмування 2, Охорона праці та ЦЗ 2, Соціологія 2, Іноземна мова 2, Укр. мова (проф.) 2, Фізвиховання 2.

## 5. Conflicts (template and dated)

Two lessons on the same weekday/date and pair conflict when parities overlap (BOTH overlaps all; NUM≠DEN) and:
- same teacher (unless same `stream_id`);
- same group and cohorts overlap (subgroup 0 overlaps all subgroups of the group; k overlaps 0 and k);
- same room with `max_parallel = 1` (unless same stream); rooms with `max_parallel = n` allow n lessons.

An **online** lesson (template flag, or a dated lesson on a day an ONLINE-effect period makes online for its group, §2) keeps its room for
reference but does not occupy it: room occupancy, capacity and room type are not checked for it, and its
dated lesson is not room-exclusive (order №35 gives room 403 to 1ОП2 while 3ОБ studies online there).
Hard violations (block publication, 409 with `conflicts[]`): the above, capacity < group size (whole-group
lesson), required room type mismatch, lesson outside the group's shift window (weekly template only; dated
lessons — copies of the template or made by changes — may be on any pair 1–8, §2), teacher UNAVAILABLE slot.
For the lessons a **change** creates, capacity and room type are soft warnings the dispatcher confirms (§7,
«Pairs and rooms of changes»); a busy room, teacher or group and UNAVAILABLE stay hard.

**Rooms belong to teachers** (owner's rule, round 7): a teacher teaches his discipline in his room and the
groups come to it (real data: Кучинська 22 of 22 pairs in 303, Вітюк 12 of 12 in 406; only 62 of the 1011
lessons with a room are in the group's home room). The **usual room** of a teacher = the room with the most week occurrences of
his lessons in the published weekly timetable (BOTH counts 2, NUM/DEN 1; online lessons and lessons without a
room do not count); a tie goes to the lowest room number (numbered rooms before named ones). It is looked up
from the most specific key: teacher + discipline + group, teacher + discipline, teacher; a teacher without
lessons has none (`TeacherRooms`, `TeacherRoomQueries`). The generator prefers the load item's preferred room,
then the teacher's usual room for the discipline (soft «Заняття не в аудиторії викладача», weight `homeRoom`);
a cover of another discipline goes to the substitute's usual room when it is free (§7). The group's home room
is reference data only.
Soft warnings (shown, not blocking): cohort/teacher **windows** (gap inside a day for a given parity),
**«рваний день»** (for a group-day the NUM and DEN lesson counts or first pair differ), > 4 pairs/day,
same discipline ≥ 3 times/day, UNWANTED preference.
Key insight for «рівний день»: two HALF units of different disciplines in the same slot (A NUM, B DEN)
keep both weeks equal. The real 4КІ1 schedule has a NUM-only pair on Wednesday and no NUM first pair on
Thursday — two halves in different slots; putting them into one slot removes both broken days.

**Cohorts all week.** A group's cohorts are its stored subgroups plus every subgroup it uses on any day of the
checked lessons: a subgroup without a lesson today still sits through today's whole-group pairs, so its windows
count. The timetable import adds the subgroups a group has in the file to the catalog; catalogs filled before that
store none until the file is imported again.

**Teacher waits between shifts** are not windows: a teacher's gap is a wait when every lesson before it is of a
group of one shift and every lesson after it of a group of the other shift (186 of the 309 teacher gap pairs of
the real timetable; 154 of 781 teacher-days use both shifts). Warnings and metrics count them apart; whether they
are acceptable is open (§13).

**Generator rules (owner's answers, 15.11.2026; §13 Q1, Q4–Q7 and the Friday rule).**
- **Groups have no windows** (hard; Q7: «Вікна групам не варто лишати, краще викладачам вікна»): per kind of week the
  worst subgroup's free pairs between its lessons, the same count as the core metric «Вікна груп», with one exemption: a
  free pair where another subgroup studies, between the pairs at which every subgroup is at a lesson and the subgroup's
  own nearest lesson on that side of them, is not a window (a lone subgroup pair at the edge of the day, e.g. one
  teacher's two subgroups one after the other at the end of the day). A subgroup that waits between two whole-group
  pairs, or between two of its own lessons (sub 1, sub 2, sub 1, with or without a whole-group pair that day), has a
  window. Only group-days with a lesson the run may move count, so lessons pinned outside the scope never make a run
  infeasible. Teacher windows stay a soft trade-off (`teacherWindows`); the request weight `windows` weighs nothing now.
  The core conflict check keeps group windows as warnings: a manual edit may leave one, and publication is not blocked.
  The published timetable has none (560 group-day-weeks). Its replay snapshot shows 1, 2КІ1 Thursday pair 6 in the
  numerator week: the published «Матем.» there names Овчар Ін.М., the load unit Овчар Ів.М. (different people, §10),
  so core sends that unit without a base lesson and the snapshot's base has a free pair where the timetable has none.
- **Friday is an unloading day: at most 3 pairs for every group** (hard): the setting «Максимум пар у пʼятницю»
  (`generation.fridayMaxPairs`, 1..8, default 3) counts the pairs of the group's row (any subgroup at a lesson) in each kind
  of week, on group-days the run may change. The published 2025/26 timetable has 4 Friday pairs in 1КІ1, 1М, 4РТ1 and
  4РТ2 (both weeks), so a whole-college run moves those pairs to other days; a scope run without them leaves them as
  pinned. The B9 pre-check counts a first-shift group with 19 slots instead of 20. The owner's «the usual day is 3–4
  pairs» is kept by the day-balance rules below; no hard minimum is added.
- **Subgroups of a split discipline study at the same time** (hard): the subgroup copies of one weekly occurrence of
  a split load item (`siblingKey`) with different teachers stand in one slot and the same weeks. When one teacher
  teaches both, parallel is impossible, so they should stand on neighbouring pairs of one day in the same weeks: a soft
  rule with the strongest default (`subgroupsTogether` 30), because a hard one made a full second shift with such labs
  infeasible (the published timetable has no such case). Pinned lessons carry no sibling key and a pair of two pinned
  copies is never scored, so lessons pinned outside the scope cannot make a run infeasible. A subgroup lesson without a counterpart
  in the load (the three lone subgroup slots of the published timetable: 2ТК English on Tuesday pair 8 and Wednesday
  pair 5, imported as subgroup 1 with no sibling; 1ОП1 English on Wednesday pair 1, no subgroup-2 counterpart in the
  load; open question §13 Q4) is not covered: it stays the soft
  «Subgroup alone» (`subgroupsTogether`). In the published timetable 70 of the 72 sibling keys have a base placement and
  all 70 are parallel; the other 2 have none, so a run from it reaches 0 hard within seconds, not from the start. A key
  whose copies cannot all be parallel by the data (one teacher for two of three or more copies, or teachers without a
  common free slot in the shift) is soft as a whole, so data alone cannot make a run infeasible; the real data has none.
- **A group's one-pair day is to be avoided** and **PE stands in the sports hall or on the sports ground**: confirmed,
  soft (`studentOnePairDay` 10, `specialRooms` 30, the strongest default), not offered to the dispatcher as a choice
  (replay: one-pair days 0–3 at 10, 30 did not help the rest of the week, scheduler.md §11). PE stays
  soft because the hall has 5 places and the published timetable fills all 5 in 4 slot-weeks: a full or closed hall
  must cost points, not make the run infeasible. The PE items are found from the data, never by discipline name: a load
  item whose base lessons with a room all stood in the hall or on the ground, or, without a base (from scratch), whose
  teacher's usual room is the hall and the discipline is nowhere in an ordinary room (all 100 PE units of the real
  request from scratch, no other unit). Generation derives no hard room type.
- **The 4th pair of the shift is normal** (shift 1 the 4th pair 12:10–13:10, shift 2 the 8th; `contracts.LatePairs`;
  the college uses it on 321 of 560 group-day-weeks, 57 %): the preference «4-та пара зміни» defaults to weight 0 and
  stays switchable. The days stay balanced through the one-pair day, a discipline twice a day, broken days and the
  teacher's daily limit (replay, scheduler.md §11 «Owner's rules»: scope runs as even as the published timetable; the
  whole college a little less even, not equal: spread 186 vs 178, two-pair days 86 vs 75 group day-weeks, the 4th pair
  337 vs 289, while one-pair days 2 vs 5 and broken days 28 vs 36 are better). Whether a two-pair day next to
  four-pair days is acceptable is open (§13 Q1).

**Generator preferences (genfix) are trade-offs, not college rules.** They are soft, each has a request weight
(0 = off), and the defaults come from the real timetable (`seed/schedule-2025-26.xlsx`, 560 group-day-weeks, 781
teacher-days): teacher windows, broken days, a discipline twice a day (12 of 560; 3 or more times stays
the warning above), stability against the base version (a moved pair, a changed room), a teacher's one-pair day and
extra teaching day, more than `teacherMaxPairsPerDay` pairs a day for a teacher (setting, default 4: 35 of 781 real
teacher-days have 5–6), unwanted slots and the teacher's room.

## 6. Publication & materialization

Publishing version V (effective from F): validate hard conflicts → archive the previously published
version of the semester → for every study date d in [F, semester end]: parity(d), take template lessons
with weekday(d) and parity ∈ {BOTH, parity(d)}, skip groups a DAY_OFF or SUSPEND period closes on d (practice, НС,
сесія…), set `online` from the deciding ONLINE period,
insert `lesson` rows (origin TEMPLATE). Future TEMPLATE lessons of the old version (date ≥ F) not referenced
by a live change are deleted first (a DECLINED or CANCELLED change pins nothing); lessons created/modified by
applied changes are kept and reported if they now conflict; old-version lessons kept for an open decision are
reported as `pendingDecisions` and replaced by the new version once that decision is cancelled or declined.
Emits `timetable.version.published` and `schedule.changed`.

Dated lessons keep following the calendar after publication: a calendar edit (holiday, practice, study mode,
parity override, semester dates) re-materializes the affected dates and groups from today on with the version
that governs each date (the one published last among those effective by then); lessons that still match keep
their rows (an ONLINE period only flips `online` and frees the room), lessons of live changes keep their rows but
follow the study mode of their day too (online when the template lesson they stand for is online or the group studies
online that day), past days stay as history. Within one version a kept lesson speaks only for its own template
lesson: after a parity override a lesson an order cancelled in the other week does not hold the slot, and the lesson
of this week takes place. Because of that, an edit that would leave a lesson of a live change on a day its group has
no classes (holiday, practice, outside the semester) or in a week its template lesson does not fall on, could not put
a template lesson back because a changed lesson holds its teacher or room, or would make a changed lesson occupy a
room that is taken, is refused (409 with `conflicts[]`): the dispatcher cancels the decision or publishes a correction
first. Only what the edit changes counts: a lesson that was already missing or out of place before the edit (with
the calendar as it was) does not block it. Publication refuses a change that would put a lesson on such a day.

## 7. Absences, options, changes

A teacher (cabinet, bot) reports absences from today on; earlier days are entered by the dispatcher.

**Affected lessons** = SCHEDULED lessons of the teacher with date in range and pair in `pairs` (or all), plus
lessons the teacher was to take over by a not yet published change (`asSubstitute`). A substitute must not be
absent at (date, pair): checked when the change is created, confirmed and published (409 UNAVAILABLE).
A change that keeps the absent teacher in his own lesson (a new room, another discipline he teaches himself) does
not answer his absence: the lesson stays uncovered.

**How a missed pair is covered** (college practice, confirmed by the owner 08.11.2026). Each discipline of a
group has exactly one teacher (one per subgroup for a split discipline). A missed pair is covered by **another
discipline of the same group and cohort taught by that discipline's own teacher** (`REPLACE_DISCIPLINE`, printed
with «Зв.зам.» in most real orders), by a **swap** of the group's pairs, by **merging subgroups**, or it is
**cancelled**. Handing the pair to another teacher (`REPLACE_TEACHER`: one of the same discipline, a
cycle-commission colleague or anyone free) is a manual exception (dialog «Інший викладач…»,
`GET /lessons/{id}/teacher-availability`), never recommended. A make-up pair is a manual action («Додати пару» =
`ADDITIONAL`), never proposed. One dispatcher picks every decision; the substitute is assigned first and informed
afterwards. A substitution may go to any pair 1–8 whatever the group's shift (shift windows only shape the regular
timetable); there is no daily pair cap.

**Options per affected lesson** (`GET /api/admin/lessons/{id}/options`, `OptionsGatherer` reads, `OptionRanker`
ranks — a pure deterministic function). Hard constraints for a cover by teacher T with discipline d′ of lesson L
(discipline d):

| # | Rule |
|---|---|
| H1 | L is SCHEDULED (else 422). A lesson before today still gets options (to record what happened) but nothing is «recommended» and the day plan proposes nothing (`past: true`). |
| H2 | Cohort: a whole-group L takes only unsplit load items of the group; a subgroup-k L only split items, with the teacher of k. d′ ≠ d. |
| H3 | d′ is not FINISHED and `plan − fact ≥ hoursPerPair` (setting `accounting.hoursPerPair`). |
| H4 | T is not L's teacher, not absent at (date, pair), not UNAVAILABLE at that weekday × pair. |
| H5 | T is free at the pair: no SCHEDULED lesson and no open (DRAFT/PENDING/CONFIRMED) change assigning T there. Except (a) T's lesson is the original or the moved/merged lesson of an open change other than a room change, or a lesson an open BLOCK of its group and cohort covers (the change takes it away — also when the new change is created), (b) the lesson or assignment is in L's own stream (one class for several groups gets one substitute; a cover keeps the stream). |
| H6 | T has not declined a request for L (`change_history.to_status = DECLINED`); such teachers are listed in `declined`. |
| H8 | One option per teacher: if T qualifies with several disciplines, the cheapest one stays (ties: larger `plan − forecast`, then name); the others go to the chip «Також веде: …». |

Other kinds: **MERGE_SUBGROUPS** — L is for subgroup k, the same discipline runs for another subgroup at the same
pair (and no third cohort) with a present teacher P who has not declined: P takes both subgroups in his room
(«Об'єднати підгрупи: Ін.мова — Можаровська»). **SWAP** — another undecided lesson of exactly the same cohort moves
into the slot: a later pair, or for a future day also an earlier one; its teacher passes H4–H6 at L's pair.
**CANCEL** — one option.

**Bands** (compared first): `CLEAN` — a cover, merge or swap without ⚠ (a swap is clean when the moved pair is the
cohort's last one, or its first one on a future day); `EASY_CANCEL` — cancelling the cohort's first, last or only
pair when L is online, or the group has a block that day, or `hoursBehind(d) < hoursPerPair` («Годин з {d}
вистачає»); `CAUTION` — a cover or swap with ⚠; `LAST` — any other cancel (⚠ «У групи з'явиться вікно»). The texts
of a cancel and a swap say «підгрупа» instead of «група» for a lesson of one subgroup. Inside a
band: kind (REPLACE_DISCIPLINE → MERGE_SUBGROUPS → SWAP → CANCEL), then cost, then the teacher whose last cover is
the oldest (none in six weeks counts as oldest), then the title (Ukrainian collation).

**Cost of a cover** (integer, lower is better; the UI shows no numbers, only the chips):

| Factor | Rule | Range | Chip |
|---|---|---|---|
| Behind plan (owner's rule) | rank of the relative lag `(plan − forecast) / plan` of d′ inside the pool, ascending, ties averaged, scaled to 0..1; cost `−round(10·r)` for a lagging d′ (a single candidate gets 0) | 0..−10 | «{d′} відстає від плану» |
| Closes a window | T has pairs before and after L: −6 when both neighbours are T's pairs, −4 otherwise | −6/−4/0 | «Закриває вікно в розкладі викладача» / «Зменшує вікно …» |
| Load | ascending rank of T's weekly hours (Σ `hours_per_week` of his load items) inside the pool, ties averaged, ÷ (n−1); `round(10·r)` | 0..10 | «Менше навантаження серед викладачів групи ({w} год/тиж)» (least loaded of ≥ 3) |
| Cover burden | B = Σ over T's cover pairs (confirmed/applied takeovers that no later change undid and no block took over) 1.0 if 0–14 days old, 0.5 if 15–42, plus 1.0 per pending request on the date; cost `min(12, round(3·B·18 / max(6, w)))` | 0..12 | «{n} замін за 6 тижнів» |
| Waiting | g = empty pairs between L and T's nearest pair; g ≥ 2 costs `2·(g−1)` up to 8; 0 online | 0..8 | «Чекатиме {g} пари між заняттями» |
| Long run | L makes a run of ≥ 4 pairs in a row | +4 | «{N} пари поспіль» |
| Bundle | T could also take the absent teacher's undecided adjacent pair of the same group and cohort | −4 | «Може взяти й {N} пару» |
| Declined today | T declined another request that day (no penalty for declining as such) | +6 | «Сьогодні вже є відмова від іншої пари» («Цього дня …» for another date) |
| Overrun | `forecast(d′) + hoursPerPair > plan(d′)` or WILL_OVERRUN | +10, ⚠ | ⚠ «{d′} піде понад план» |
| Unwanted slot | T marked the weekday × pair UNWANTED | +8, ⚠ | ⚠ «Небажаний час (побажання викладача)» |
| Room type | d′ needs another room type, L is not online and T has no own free room | +3, ⚠ | ⚠ «Потрібна аудиторія «{тип}»» |
| With the group today | T already has a pair with this group that day | ⚠ only | ⚠ «Вже має пару з цією групою ({N} пара) — краще перестановка» |

Info chips without cost: «Сьогодні пар немає», «Сьогодні має 2-гу пару», «Сьогодні має 1 і 3 пари», «Буде 5-та пара
за день»; «Сьогодні» only when the lesson is today, otherwise «Цього дня …». The manual list gives a free teacher the
same words about his day, from the same lessons: one an open change takes away, or an open BLOCK covers, is not
his. A swap costs the
moved teacher's waiting/long-run cost and an unwanted slot; a merge and a cancel cost 0. **Room**: a cover suggests
the substitute's own room — the room he has d′ with this group most often in the timetable — when it is free at the
pair, else L's room (`suggestedRoom`); groups come to the teacher. A merge suggests P's room.

**«Рекомендовано»** only on #1, only when #1 is CLEAN, #2 is in a worse band or costs at least 5 more, and L is not in
the past. `score = max(0, 100 − 10·index)` reflects the position only (deprecated).

**Choosing is not sending** (web): the dispatcher sees one list in server order (three rows, the rest behind
«Ще варіанти»), no numbers. A click or `1–9` only selects a row; the change is created by the button in the selected
row or `Enter` — «Надіслати прохання» in CONFIRM mode (the request goes to the teacher at once: his cabinet and a letter, and
Telegram when the bot is on), «Призначити» otherwise.
Until the dispatcher changes it, the reason follows the kind: another discipline of the group → «Зв.зам.»,
«Пари не буде» → «Відп.». The suggested room is sent with the change.

**«Інший викладач…»** (manual exception, never ranked; `TeacherAvailability`) lists every active teacher except
the lesson's own, with his state at the pair (precedence ABSENT > DECLINED > BUSY > UNAVAILABLE > FREE; only FREE
can be picked). It does not filter by discipline; it groups by the teacher's relation to the lesson, read from the
load of the lesson's semester, so the college rule stays visible: **GROUP** — he teaches the lesson's group (a
whole-group lesson: any of its load items; a subgroup-k lesson: an unsplit item or subgroup k of a split one), with
the disciplines he teaches it (`groupDisciplines`); **SAME_DISCIPLINE** — not GROUP, but teaches the lesson's
discipline to another group or subgroup; **OTHER** — the rest. Order: relation (GROUP → SAME_DISCIPLINE → OTHER),
then FREE first, then the short name (Ukrainian collation). A FREE GROUP teacher whom H2 keeps out of the options
gets `notOfferedReason`: `ONLY_THIS_DISCIPLINE` (he teaches the cohort only the lesson's discipline),
`SUBGROUPS_ONLY` (a whole-group lesson, his other disciplines of the group are split), `WHOLE_GROUP_ONLY` (a
subgroup lesson, his other disciplines are taught to the whole group). Hours (H3) are not read here, so a FREE GROUP
teacher without a reason may still be missing from the options because his discipline has no hours left.
`cohortDisciplineIds` names which of his group disciplines keep H2 for this lesson: the dialog pre-selects only one of
them (REPLACE_DISCIPLINE, «Зв.зам.»), otherwise the lesson's own discipline (REPLACE_TEACHER); a cohort-breaking one
(a split discipline for a whole-group pair, an unsplit one for a subgroup pair) is the dispatcher's explicit choice.

**Day plan** (`GET /api/admin/absences/{id}/plan?date=`, button «Запропонувати план дня»): every undecided lesson of
the absent teacher that day, lessons with the fewest CLEAN options first (then by pair); each takes its #1; its
teacher becomes busy at that pair and has it in his day; for a later lesson he gets the bundle bonus when the pair
is next to his proposed one in the same group and cohort, otherwise +6 and one more cover pair. Deterministic,
nothing is created or sent; the dispatcher sends what he accepts with `POST /api/admin/changes/batch` (one
transaction).

**Recommendation log** (no table): every `POST /api/admin/changes` (and every item of a batch) logs
`substitution.recommendation lesson=… change=… chosenKind=… chosenTeacher=… shownRank=… band=… options=…`, the
rank computed just before the change exists. Offline evaluation on the real order №35:
`OptionRankerReplayTest` (`@Tag("eval")`, cases from `scripts/eval/export_replay_cases.py`). Weights change only
after ≥ 30 new real decisions and only if a factor's sign holds on old and new data.

**Merging subgroups** (`MERGE_SUBGROUPS`): `original_lesson_id` = the absent teacher's subgroup lesson,
`swap_lesson_id` = the other subgroup's lesson, new teacher and discipline = that lesson's, new room = its room
unless given. On publication both lessons are cancelled and one whole-group lesson of P is created: both
subgroups keep the discipline's hours, P teaches one pair (his own, no substitution), the absent teacher misses one.
The order prints one row «Об'єднання підгруп: {дисц.} ({викладач}) — обидві підгрупи» (`row_type
MERGE_SUBGROUPS`), the left side «{дисц.} | {відсутній} (п.)».

**Splitting a pair into subgroups** (`REPLACE_DISCIPLINE` with `second_teacher_id`, real case 15.12.2026: 4КІ1,
pair 2, ЕУ for the whole group became Ін.мова, subgroup 1 Гарболінська, subgroup 2 Прокопчук, «Зв.зам.»): only a
whole-group lesson, only for a group that has subgroups 1 and 2, two different teachers. Subgroup 1 gets
`new_teacher_id` and `new_room_id` (none = the lesson's own room, which the cancelled lesson frees), subgroup 2 gets
`second_teacher_id` and `second_room_id` (none = no room assigned yet). Both rooms are checked as usual: one room
holds both subgroups only if its `max_parallel` allows. On publication the whole-group lesson is cancelled and two
subgroup lessons are created. Both teachers are assigned: busy for other decisions of the slot (H5 and the conflict
check), checked against absences, listed in «Мої заміни», counted as one substitution each (the original teacher
misses one pair), and both receive the published order. The dispatcher agrees the split with both teachers, so it is
**confirmed at once (`approval_mode` AUTO) whatever `substitution.approvalMode` says**: a request or notice names one
teacher, and half of a split cannot be confirmed or declined (a repeated request is 422 `CHANGE_SPLIT_SUBGROUPS`, an
answer of either teacher 409). `PUT` edits subgroup 1's room and the reason; subgroup 2 stays as created (another
teacher or room = cancel and create again). The order prints one row «Гарболінська/Прокопчук», «6/12».

**Joining subgroups into one whole-group pair** — the reverse (`REPLACE_DISCIPLINE` of a subgroup's lesson with
`swap_lesson_id` = the other subgroup's lesson; real cases, order №49 of 05.11.2026: «3КІ2 | 1 | Ін.мова | Крисак
Л./Харченко О. | Зв.зам. | ТМС | Довгань», «2ОП1 | 5 | ІГС | Шидловська/Ткач | Зв.зам. | Укр.літ. | Єлісєєва»). The
joined lesson is another subgroup's SCHEDULED lesson of the same group, date and pair, of any discipline and teacher
(400 on `joinLessonId` for a whole-group original, another group, date or pair, or the same subgroup; 409 when it was
already changed by a published order or another open decision is about it). The change is for the whole group
(`subgroup_number` 0); it cannot also split the pair. On publication both subgroup lessons are cancelled and one
whole-group lesson of the new discipline and teacher is created, in `new_room_id` or else the original's room (a
too small room is the usual capacity conflict). Both subgroup teachers are freed and each misses one pair; the new
teacher takes one substitution (none when he is one of the two). The joined lesson counts as decided by the change
(an absence of its teacher shows this decision). Approval follows `substitution.approvalMode` as for any one-teacher
change. The order prints one REPLACEMENT row for the whole group, the left side joined like merged subgroup rows
(«Ін.мова | Крисак Л./Харченко О.», subgroup 1 first). Before this, the case could not be entered: a replacement keeps
the original's cohort, MERGE_SUBGROUPS keeps the other subgroup's discipline and teacher, and «пари не буде» plus an
additional pair conflicted because the pending cancel still holds the slot.

**Approval** (`substitution.approvalMode`, college workflow 08.11.2026): one dispatcher (навчальна частина)
picks every substitution; the substitute is **assigned first and informed afterwards**.
- **NOTIFY** (default): a change with a new teacher is CONFIRMED at once (no deadline, no reminders) and the
  teacher gets «Вам поставили заміну» (an additional pair: «додаткову пару», a block: «блок пар») with [👍 Добре] [❌ Не можу] (the cabinet, a letter, and Telegram when the bot is on). «Добре» is recorded
  (`change.teacher_answer = CONFIRM`, history entry CONFIRMED → CONFIRMED «Викладач побачив заміну»). «Не можу»
  before the change is in a published order: CONFIRMED → DECLINED (the only way into DECLINED from CONFIRMED,
  taken only by the informed teacher), the lessons are refreshed, the lesson needs a decision again, the dispatchers
  are told (a letter `SUBSTITUTION_DECLINED`, and admin chats when the bot is on) «… Оберіть інший варіант на сторінці «Заміни».». «Не можу» after the order is published never undoes it:
  the objection is recorded (`teacher_answer = DECLINE`, history APPLIED → APPLIED, event
  `substitution.teacher-replied`), the dispatchers are told (a letter `SUBSTITUTION_OBJECTION`, and admin
  chats when the bot is on) that the order needs a correction and the web shows the lesson
  as «Потрібне виправлення» — the dispatcher changes the decision from its card («Змінити рішення»: another teacher,
  another room, or no lesson), and the new decision goes into the correction (§8). Once a published decision replaces
  the objected one, the lesson needs nothing more. A repeated answer changes nothing; another answer once declined or
  objected → 409.
  «Не можу» is refused once the change's pairs are over, in every mode (422 `CHANGE_LESSON_OVER`, «Пара вже
  минула — відмовитися вже не можна.»; the cabinet hides the button then): the lesson has taken place. «Добре»
  stays allowed.
  A teacher nobody can reach must be told by phone: with the bot on, admin chats get one «{викладач} не підключив
  Telegram — повідомте про заміну самі» per teacher and date (never for past lessons); in the coursework (no bot)
  the dispatchers get one letter «Викладач не отримає листа» per teacher and date when no letter reaches him (no
  account, no verified address, or such letters switched off), with the reason; also never for lessons that are over.
  If the address appears before that check, the teacher gets the missed letter instead.
- **Who learns about a changed lesson.** The new teacher of a change hears about it at once (above). Everyone whose
  lesson the order changes (the absent teacher, a cancelled, moved or swapped pair, a new room) gets his rows when
  the order or its correction is published: in Telegram with the bot, by letter otherwise (`ORDER_TEACHER`, on by default
  without the bot). The morning schedule is a bot feature; without it the teacher sees «Мої пари» in the cabinet.
- **CONFIRM**: DRAFT → PENDING_CONFIRMATION → CONFIRMED | DECLINED (declined returns the lesson to «needs
  decision»); pending longer than `substitution.confirmTimeoutMinutes` ⇒ reminder (SSE, letters
  `REQUEST_OVERDUE` to the dispatchers and `SUBSTITUTION_REMINDER` to the teacher; admin chat with the bot).
  The answer is due before the lesson: `confirm_deadline` = now + `confirmTimeoutMinutes`, but not later than the
  start of the change's first pair (a pair already going on: not later than the end of its last pair). Nobody is
  asked about a pair that is already over: a new change for it is confirmed at once like AUTO (history «пара вже
  минула, викладача не питали»), «ask again» is refused (422 `CHANGE_LESSON_OVER`), and a request still pending
  when the pair ends gets no reminder from core or the bot — the dispatcher confirms or cancels it. The bot sends
  no request, notice or reminder about a lesson that is over (an earlier day, or today after the pair's end).
- **AUTO**: DRAFT → CONFIRMED, the teacher learns from the published order.
Kinds without a new teacher are confirmed at once in every mode.

**Pairs and rooms of changes.** A change may be on any pair 1–8 (§2): shift windows are never checked for
changes, orders or the lessons they create (creation, publication, a later timetable republication).
`REPLACE_DISCIPLINE` without `newRoomId` takes the group to the substitute's usual room for the new discipline
in the group (§5) when that room is free at the date and pair (no lesson or open change there beyond its
`max_parallel`, fits the group, has the required room type); otherwise `newRoomId` stays empty and the lesson
keeps its room. There is no warning field on `ChangeDto`: the dispatcher sees the chosen room in `new.room`
(empty = the lesson's room) and may change it with `PUT`. A room given by the dispatcher is kept as given.
**Manual edits may do anything except truly hard conflicts** (owner's rule, 15.12.2026): a room too small for the
group (both sizes known; an unknown capacity or group size is not checked) or of another type than the discipline's
load item requires is a **warning** (`severity: SOFT`), not a refusal. Without the dispatcher's consent the change is
refused with 409 listing the warnings; he confirms («Зберегти все одно», `acceptWarnings: true`) and it is saved.
Accepted warnings are not asked again: neither when a declined change is asked again, nor at publication, nor when
an edit keeps the room (a new room asks again). A busy room, teacher or group, an absent substitute and an
UNAVAILABLE slot stay hard and refuse the change even with the consent. The automatic room choice above still takes
only a room that fits.
A pair an open decision takes off with nothing in its place (`CANCEL`, «Вичит.» without a replacement) leaves its room
free for the other decisions of the day, as it does its teacher; a pair that only gets another teacher or discipline
keeps its room busy until publication.

**Change lifecycle**: DRAFT → PENDING_CONFIRMATION (CONFIRM) or CONFIRMED (NOTIFY, AUTO, no teacher) →
APPLIED; DECLINED from PENDING (CONFIRM) or from CONFIRMED (NOTIFY, the informed teacher only); a declined change
can be asked again (→ PENDING) or cancelled. On order publication CONFIRMED changes of that date become APPLIED: original lesson →
CANCELLED, new lesson (origin CHANGE/ADDITIONAL/BLOCK) created, conflicts re-checked; the lessons a BLOCK replaces
are recorded with it (`change_replaced_lesson`), because a block has no single original. Every status change is
written to `change_history` and pushed via SSE (`change.updated`).

**«Вичит.» lasts until the end of the semester** (the college's workflow: 58 of 149 rows of real orders are
«Вичит.», and a finished pair does not come back the next week). When an order with a DISCIPLINE_FINISHED change
is published, its own pair is cancelled (or replaced, with a replacement) and so is every later pair of the base
timetable of the same group and discipline until the end of the semester (from the next day on): a subgroup's
lesson finishes only that subgroup's pairs, a whole-group lesson the pairs of every cohort. An order for a
particular day goes before «Вичит.»: pairs created by changes and pairs another decision is about (open or declined)
are left to it, and an ADDITIONAL pair of the discipline added later takes place. The cancelled pairs show the
change and «Вичит.» as their reason; republications keep them cancelled. «Вичит.» cannot be withdrawn: an applied
change is final, so a pair comes back as an ADDITIONAL change.

**Reason codes** (short text in the order): `ABSENT` «Відп.», `MUTUAL` «Зв.зам.», `FINISHED` «Вичит.»,
`BUSINESS_TRIP` «Відр.», `OTHER` (free short text). Absence category is private: sick leave is printed as «Відп.»
by default; comments never leave the admin UI.

## 8. Orders (розпорядження)

Draft for date D = all CONFIRMED (not APPLIED) changes with date D + notes from calendar periods active on D
(`order_note`) + room-only changes in the separate section. Header (exact college wording):
```
РОЗПОРЯДЖЕННЯ №{n}
По коледжу про деякі зміни в розкладі занять
На {d} {місяця} {yyyy} р.            e.g. «На 19 жовтня 2026 р.»
{ДЕНЬ ТИЖНЯ} - {ЧИСЕЛЬНИК|ЗНАМЕННИК}  e.g. «ПОНЕДІЛОК - ЗНАМЕННИК»
```
Table: `Група | Пара | За розкладом (дисципліна | викладач) | Причина заміни | По заміні (дисципліна | викладач) | Ауд`,
rows sorted by course, group code, pair. Row types: REPLACEMENT (all filled); CANCELLATION (right side =
merged «Пари не буде»); ADDITIONAL (left = merged «ДОДАТКОВО»); BLOCK (pair «1-4», left side + room, e.g.
ЗУ training day); FINISHED (reason «Вичит.», right side optional); AS_SCHEDULED (left = «За розкладом»);
subgroups → two names / two rooms («304/309»; a whole-group pair split into subgroups prints the same way,
«Гарболінська/Прокопчук», a subgroup without a room leaves its side empty, «6/»; a pair joined from both subgroups
into one whole-group pair joins its left side, «Ін.мова | Крисак Л./Харченко О.»), «(п.)» marks a one-subgroup lesson; MERGE_SUBGROUPS (right side
merged «Об'єднання підгруп: Ін.мова (Можаровська) — обидві підгрупи»). Then the section
«ЗАМІНА АУДИТОРІЙ» (group, pair, room), then notes (bold), then signature
`{signatory_position}        {signatory_name}` (settings; e.g. «Заступник директора з НР» / «Микола ПОЛІЩУК»).
Numbering: per semester, sequential from the semester's first number (`order_numbering.first_number`, default 1),
assigned on publication (evidence: №35 on 19.10.2026 is the 35th
school day since 01.09). Changes after publication (new, edited or reverting changes of the date) ⇒ the order is
**corrected under the same number and date** and sent again (owner, 15.12.2026: a published order with a mistake or
with more lines is corrected, an addendum with its own number is not issued in practice). The correction is a draft
of all rows of the order plus the new ones; publishing it applies the new changes, keeps the previous version in the
history, regenerates the document and tells only the groups and teachers of the rows that were added, changed or
removed («Виправлено розпорядження №N»). Changes the order already applied stay applied; an APPLIED change still
cannot be cancelled: a new change on the lesson it created reverts it and goes into the correction (both rows print).
The site and the bot show the result only, against the timetable: the schedule says instead of which lesson the pair
stands, the public list of changes has one row per pair, and a pair that is as in the timetable again has none. A pair
that differs only in its room is a room change; a new room of a substitution or a moved pair keeps its reason and where
it came from. A merge of subgroups whose pair was cancelled or given to another teacher later has no row (unless the
pair came back to the merge's teacher). A cancellation has a row while anybody it was about is still without that
discipline in the pair: once an order put it back for the whole group or for each subgroup, only the additional pairs
are listed, and an additional pair nobody has any more gives way to its cancellation. The page asks the lessons that
take place, not the printed rows, so it cannot disagree with the schedule.
Exceptions, where the list shows the correction as a row of its own: merged, joined or split subgroups, a
row about both subgroups (one that names two disciplines, «КМ/СП», also stays when one of them came back), and a change
over several pairs (a block). A pair a later block took over is listed only
with the block.
The dispatcher does that from the card of the published decision: «Змінити рішення», or «Повернути пару» when the order
cancelled the lesson (it comes back as an ADDITIONAL pair with the same group, pair and discipline).
AMENDMENT («ДОПОВНЕННЯ до розпорядження №N», next number, only new rows) stays only for imported paper orders and
for published amendments already in the archive, which keep rendering.

Public history (owner decision 14.11.2026): visitors of the site (and, with the bot on, its non-staff chats) see substitutions and
orders from today − N days on (setting `public.changesHistoryDays`, default 7) and every future date; schedules, which
carry substitutions, by whole weeks from the Monday of that week. Signed-in staff (ADMIN, DISPATCHER, TEACHER) and staff chats in the
bot keep the whole archive. Full teacher names and absence reasons stay as public as before. Bot only: bound group chats count as
visitors: an order (or its correction, or an amendment) dated before the window (back-filled later) goes to the teachers and admin chats only.

Delivery to group chats (bot only, `TELEGRAM_ENABLED=true`, the diploma; round 7, owner's decision): a bound group chat always receives its group's rows when an
order or amendment is PUBLISHED — there is no switch for that (only a date before the public history window, above,
skips them). The morning schedule at 07:30 is extra and opt-in for
group chats: a new GROUP_CHAT binding starts without it; chat administrators switch it with `/rozklad_on` /
`/rozklad_off` (the dispatcher can do it on the Telegram page). A private SUBSCRIBER keeps it on by default.

## 9. Accounting

**Plan (owner's decision 15.11.2026, a college rule).** Weeks when a group is not on theory — every period whose effect
takes it off its pairs (DAY_OFF: holidays; SUSPEND: НС/ОНС, practice, session, ДПА, training camp…) — simply do not
count, and their hours are not caught up later. The plan of a load item is therefore its hours per week over the days
the group really studies in the system's semester (`StudyCalendar.theory`: Mon–Fri dates of the semester no such period
of the group closes, kept per weekday and per week parity with overrides):
- with the item's lessons in the PUBLISHED version, every weekly lesson counts the group's study days on its weekday in
  the weeks of its parity (`T` pairs; a numerator-only pair misses only numerator weeks off theory), the template has
  `C` pairs per two-week cycle, and `plan = 2 × hoursPerWeek × T / C` (rounded half up) — exactly the timetable's pairs
  on theory days when it gives the load's hours, scaled when the load says more or less; a split item takes its busiest
  subgroup. Lessons are the item's by `load_item_id`, else (imported versions) by group × discipline × split, and by
  lesson kind when two items share that key. `T` comes from the version published now, over the whole semester: after a
  mid-semester republication the weeks before its `effectiveFrom` ran on the earlier version, so «exactly the
  timetable's pairs» holds for one version only and the plan follows the new one (usually close);
- without lessons (nothing published, or the discipline is not in it): `plan = hoursPerWeek × studyDays / 5`.
Example (the live stand, 15.11.2026): 4КІ2 ДК 3 h/week (Monday every week + Wednesday numerator), НС 30.11–11.12 and
holidays 28.12–30.12: 15 Mondays + 8 numerator Wednesdays = 23 pairs = 46 h (the old `3 × 18 = 54` was never reachable,
«Додати 4 пари»). The theory-week count of the college's academic calendar (`group_semester.theory_weeks`) is only a
cross-check shown when it differs. A plan set as a number (the dispatcher in the form, a program in the import) is
FIXED and never recounted; a curriculum row's total (its own weeks × hours) does not fix the plan, neither in the
import nor in the migration that marked the plans stored before this rule. AUTO plans are recounted on every calendar
edit (`CalendarEdited`), on version publication and at start-up. So «Не вистачить» means a real shortfall: cancelled
pairs, pairs given to another discipline, a discipline finished early, a fixed plan above what the timetable gives.

For semester S, group G, discipline D: `plan = Σ planned_hours(load items)`, `fact = (#SCHEDULED lessons that
already ended) × hoursPerPair`, `remaining = #future SCHEDULED × hoursPerPair`, `forecast = fact + remaining`,
status FINISHED (fact ≥ plan) | WILL_OVERRUN (forecast > plan + 2) | WILL_UNDERRUN (forecast < plan − 2) | ON_TRACK,
`forecastFinishDate` = date where the cumulative reaches plan. Suggested actions: overrun → DISCIPLINE_FINISHED
for the lessons after the finish date (one «Вичит.» on the first of them takes the rest off when published, §7); underrun → ADDITIONAL lessons. Teacher stats per month: substitutions
done (count, hours) and lessons missed. Merged subgroups: the absent teacher misses one pair, the teacher who takes
both subgroups is not counted as substituting (he teaches his own pair once); both subgroups keep the hours.

## 10. Normalization (import, search, bot)

Normalize: NFC, lowercase, Latin look-alikes → Cyrillic (a→а c→с e→е i→і o→о p→р x→х y→у k→к m→м t→т h→н b→в)
when the token is mostly Cyrillic, apostrophes (ʼ ' ` ’) unified, dots/spaces removed for abbreviation keys,
whitespace collapsed. Group code canonical form `^\d[А-ЯІЇЄҐ]{1,3}\d?$`: «ІКІ1» (Cyrillic І typed instead of 1) → «1КІ1»,
«1ТК 1» → «1ТК1», «4КИ1» → «4КІ1». Teacher matching: alias table → exact surname+initials → Jaro-Winkler ≥ 0.92
on surname with compatible initials → suggestions. Real typos in the Excel: «Гарболінська»/«Граболінська»,
«Герасменко»/«Герасименко», «Хорченко О.»/«Харченко О.», «ХарченкоГ.», «Поліщук Л.» vs «Поліщук М.» (different
people!), «Овчар Ін.» vs «Овчар Ів.» (different people). Disciplines: «Укр.мова.»=«Укр.мова», «Фк»=«ФК»,
«Вс.Іст.»=«Вс.іст.», «Вс.»(truncated), «Інфом.»=«Інф.», «Вст.спц»=«Вст.спц.», «Вс.спц.» (likely the same).

Known abbreviations (full names only where certain; otherwise keep the abbreviation as name and set
`needs_review=true` — never invent): Матем.=Математика; Укр.мова=Українська мова; Укр.літ.=Українська
література; Зар.літ.=Зарубіжна література; Ін.мова=Іноземна мова; Вс.іст.=Всесвітня історія; Іст.Укр.=Історія
України; Геогр.=Географія; БіЕ=Біологія і екологія; ФіА=Фізика і астрономія; Хімія; Інф.=Інформатика;
ФК=Фізична культура; ФВ=Фізичне виховання; ГО=Громадянська освіта; Культ.=Культурологія; ЗУ=Захист України;
БЖ=Безпека життєдіяльності; Вст.спц.=Вступ до спеціальності; СТП=Сучасні технології проєктування;
НДЕКСМ (also НДКС)=Надійність, діагностика та експлуатація комп'ютерних систем і мереж; ОПЦЗ=Охорона праці та
цивільний захист; ТПМР=Технології проєктування мережевих ресурсів; ТОЕ=Теоретичні основи електротехніки;
ПДР=Правила дорожнього руху; ІКТ=Інформаційно-комунікаційні технології.

## 11. Source formats

**Excel `seed/schedule-2025-26.xlsx`** — sheets «Розклад друк» (print layout, primary), «пари» (another
version of the same layout, wider), «дзвінки (2 зм)», «дзвінки».
- R2: approvals (director Світлана ВАСИЛЮК, deputy Микола ПОЛІЩУК), title «РОЗКЛАД ЗАНЯТЬ 2025- 2026 н.р.», R4 «І семестр».
- Course blocks: «1 курс» R6, «2 курс» R54, «3 курс» R102, «4 курс» R150. In each block: curators row
  (fill `FF66FFFF`), group header row (fill `FF00FFFF`): group code in the group's 1st column, home room in its
  3rd column; then 5 day blocks (col A merged: ПОНЕДІЛОК…П'ЯТНИЦЯ), pair numbers in col B («1.», «3», «5.» …),
  **two rows per pair**, then a blank separator row.
- Each group = 3 consecutive columns from C: [discipline, teacher, room]. Course 1: 16 groups (C..AX),
  courses 2–3: 15, course 4: 10 (4ЕА1 4ЕА2 4ВЕ 4РТ1 4РТ2 4КІ1 4КІ2 4КІ3 4ОП1 4ОП2).
- Two-row semantics: value merged over both rows → BOTH; only top row → NUMERATOR; only bottom → DENOMINATOR;
  discipline merged but teacher/room differ per row → **subgroups 1/2** of the same discipline; different
  disciplines top/bottom → NUM/DEN alternation; «Крисак Л./Можаровська» + «110/12» in one row → subgroups;
  «Харченко О.(п)» → one-subgroup lesson. Use merged ranges (openpyxl/POI) — not cell colors (yellow = cosmetic).
- Rooms: numbers or «с.з.»/«С.З.» (sports hall, max_parallel at least 3, raised to the most groups seen there at once: 5 in the 2025/26 file), «с.п.» (sports ground).
- 2nd course rows use pairs 5–8 (Mon–Thu) and 4–6 (Fri) — shift 2.

**Order photos** `seed/orders/*.jpg`: №35 (19.10.2026 ПОНЕДІЛОК - ЗНАМЕННИК), №96 (22.05.2026 П'ЯТНИЦЯ - ЗНАМЕННИК),
№105 (04.06.2026 ЧЕТВЕР - ЗНАМЕННИК). Layout §8. Example rows (№35): `1ТК1 | 1-4 | ЗУ Ємельяненко | | | 204`;
`1КІ2 | 2 | Ін. мова Крисак Л. | Відп. | Ін.мова Прокопчук | 110`; `4КІ1 | 2 | СТП Кренцін | Зв.зам. | НДКС Непийвода | 6`;
`1ТК1 | 1 | Ін. мова Крисак Л. (п.) | Відп. | Пари не буде`. Notes: «2КІ3 – Електрорадіомонтажна практика з 19.10.26р. по 30.10.26 р.»,
«Групи 4КІ з 01.09.26р. по 31.10.26 навчаються – дистанційно.». Signature «Заступник директора з НР  Микола ПОЛІЩУК».

**Discipline programs** `seed/programs/*` (DOCX, DOC): all contain the table «Структура навчальної дисципліни
загальна й за семестрами» with header rows `Кількість годин | Розподіл по семестрах та форми контролю` /
`Всього | На заняттях | СРС | Семестр N денна форма навчання` / `… Лекції | Практ. | Лабор. | Семінар. | Іспит | Залік | Конс.`
and one data row (e.g. `120 | 40 | 80 | 20 |  | 20 |  |  | х |`). Data is dirty: «відведено 180 годин» in text vs
150 in the table; per-topic labs sum 18 vs 20; semester missing or outdated («Семестр 5» for a 4th-course
discipline) ⇒ the importer validates sums, never trusts the semester, and the admin binds program → group/semester.

**Curriculum** (Google Drive scan, 5 pages): «План освітнього процесу» with columns per semester:
`годин на тиждень | годин на семестр` and «N тиж.» headers (sem 1: 17 тиж., 2: 23, 3: 16, 4: 16, 5: 15, 6: 17, 7: 22).
Vision extraction target: rows {discipline, semester, hoursPerWeek, hoursPerSemester, lectures, practice, labs, controlForm}.

## 12. Demo seed

- Semester «I семестр 2026/2027»: 2026-09-01 … 2026-12-30, first week NUMERATOR, bell profile «2 зміни, 60 хв»;
  semester II 2027-01-19 … 2027-06-30 (empty).
- Catalog + base timetable imported from the Excel (`seed/schedule-2025-26.xlsx`, sheet «Розклад друк») as the
  published version effective 2026-09-01 (README notes the data is from 2025/26). Load items derived from the
  timetable (`TIMETABLE_DERIVED`: BOTH = 1 pair/week, NUM/DEN = ½) — feeds generation and accounting.
- Departments: Комп'ютерне (КІ), Фінансово-економічне (Ф, ОБ, М, ЕП, ОД), Радіотехнічне (РТ, ТК),
  Електроенергетики та електромеханіки (ЕА, ВЕ), Транспортних технологій (ОП).
- Specialty names are the college's programme names («ОПП <letters>» on sites.google.com/vtc.vn.ua/yakist-osvitu and
  vtc.vn.ua/article/show/?id=3371, checked 02.12.2026), e.g. ВЕ «Обслуговування та ремонт установок відновлюваної
  енергетики», ОП «Організація перевезень і управління на автомобільному транспорті». `seed_demo.py` names a specialty
  that still has only its letters and leaves a name edited by hand alone.
- Calendar periods from order notes (3rd course online 01.09–31.10.2026 and 4КІ online 01.09–31.10.2026, kind ФН),
  autumn holidays 2026-10-26…2026-10-30 are NOT assumed (unknown) — leave none. Step 1в of the period kinds imports
  the real academic calendar 2026/27 on top and rebuilds the stand; the practice of 2КІ3 19.10–30.10.2026 (НП) comes
  from that calendar only (`seed_demo.py` no longer creates it by hand, which gave two practice blocks).
- Known gap of `V1_203`: the migration does not re-materialize lessons, so on a database that already had an EXAM_SESSION
  period (now SUSPEND) its dated lessons stay until those dates are edited or the version is republished.
- Demo accounts linked to teachers «Кренцін» and «Непийвода». A few demo absences/changes reproducing order №35.

## 13. Open questions

Asked in the owner's notes («Питання до навчальної частини», not in the repo); until answered the system keeps the current
behaviour. Each could become a setting once the college confirms a rule:
- How far ahead a teacher may report an absence. Now: from today up to a year (`ValidDateRange.MAX_DAYS`).
- Until when a teacher may answer «Не можу». Now: until the order is published (§7, NOTIFY).
- How far forecast may differ from plan before a warning. Now: ±2 hours (`HoursLedger.TOLERANCE_HOURS`, §9).
- Corrections under the same number (§8, 15.12.2026): does the printed corrected order carry a mark («виправлено»,
  the date of the correction)? Now: no, it prints like the first version. When a later change reverts an applied one,
  should the corrected order show only the result? Now: both rows print. Is a correction of notes alone, without new
  changes, needed? Now: notes are edited only together with new changes of the date.

Generator (genfix, 15.11.2026). The owner answered Q1, Q4, Q5 (for groups), Q6 and Q7 on 15.11.2026 and added the
Friday rule; the rules are in §5. The open ones keep the soft defaults of `GenerationWeights.DEFAULT` (CONTRACTS; each
can be switched off with its weight). Weights compare as costs per week occurrence: 30 is the strongest default (one
teacher's subgroups apart, a lone subgroup, PE outside the hall).
- Q1 answered: the 4th pair of a shift is not «late» (§5). Follow-up (open): without that preference the generator
  makes more two-pair days next to full four-pair days (§5); is that fine?
- Q2. Are a teacher's waits between a 1st-shift and a 2nd-shift lesson acceptable, and what is a teacher's maximum
  number of pairs a day? Now: waits weight 3 (a third of an in-shift teacher window); setting
  `teacherMaxPairsPerDay` = 4, soft, weight 3 per pair above it.
- Q3. May a discipline appear twice a day? Back-to-back lab pairs? Now: soft, weight 10 (12 of 560 real
  group-days); three times a day is a separate soft rule (service config, 5).
- Q4 answered: subgroups are parallel, a hard rule (§5). Still open: a pair for one subgroup without a counterpart in
  the load, only at the first or last pair? (the three lone slots of the published timetable, §5). Now: soft «Subgroup
  alone», weight `subgroupsTogether` 30.
- Q5 answered for groups: a one-pair day is to be avoided, soft (§5). Teachers: still a preference («Дні викладачів»).
- Q6 answered: PE stays in the hall or on the sports ground, soft `specialRooms` 30 (§5).
- Q7 answered: groups have no windows (hard), teacher windows stay soft (§5).
- Friday answered with Q7: at most 3 pairs a group, hard, setting `generation.fridayMaxPairs` (§5).
- Q8. On re-generation mid-semester, how much may lessons move? Now: soft «stability», weight 1 per moved week
  occurrence and per room change in a kept slot.
