"""Offline checks of the seed steps and the runner on an in-memory core (``fake_core.FakeCore``):
python -m unittest discover -s scripts/seed_diploma."""
from __future__ import annotations

import sys
import tempfile
import unittest
from collections import Counter
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import fake_core  # noqa: E402
import fake_finals  # noqa: E402
import framework  # noqa: E402
import roster  # noqa: E402
import run as cli  # noqa: E402
from client import ApiError  # noqa: E402
from framework import Context, SeedError  # noqa: E402

STEPS = {step.name: step for step in framework.load_steps()}
STUDENTS = STEPS["w0b_7_students"]
JOURNAL = STEPS["w0b_7_journal"]
JOURNAL_1F = STEPS["w1f_1_journal"]
CONTROL_PERIODS = STEPS["w1_1a_control_periods"]
CREDENTIALS = {f"{key}_ID": value for key, value in fake_core.STUDENT_ACCOUNTS.items()}


def context(core: fake_core.FakeCore, credentials: dict | None = None) -> tuple[Context, list[str]]:
    lines: list[str] = []
    ctx = Context(admin=core, account=core.account,
                  credentials=dict(CREDENTIALS if credentials is None else credentials), log=lines.append)
    return ctx, lines


def seed(core: fake_core.FakeCore) -> list[str]:
    ctx, lines = context(core)
    framework.run_steps(ctx, framework.load_steps())
    return lines


class StudentsStepTest(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        # one seeded core per class: these tests only read it (the second run writes nothing)
        cls.core = fake_core.FakeCore()
        seed(cls.core)

    def test_every_planned_student_exists_once_with_a_demo_e_mail(self):
        plan = roster.plan_all()
        self.assertEqual(len(self.core.students), len(plan))
        by_book = {s.record_book_no: s for s in self.core.students.values()}
        for student in plan:
            created = by_book[student.record_book_no]
            self.assertEqual((created.last_name, created.first_name, created.middle_name),
                             (student.name.last_name, student.name.first_name, student.name.middle_name))
            self.assertTrue(created.email.endswith("@demo.rozklad.local"))
            self.assertEqual(created.funding, student.funding)
            self.assertEqual(created.spans[0].valid_from, fake_core.SEMESTER_START)

    def test_groups_get_subgroups_curators_and_default_assignments(self):
        for group in roster.GROUPS:
            catalog = self.core.groups[group.code]
            self.assertEqual({s["number"] for s in catalog["subgroups"]}, {1, 2})
            curator = (catalog["curator"] or {}).get("shortName")
            self.assertEqual(curator, group.curator)
        self.assertIsNone(self.core.groups["1КІ1"]["curator"])
        assigned = Counter(row["studentId"] for row in self.core.assignments)
        self.assertEqual(len(assigned), len(self.core.students))
        self.assertEqual(set(assigned.values()), {1})
        student2 = self.core.student_by_book("4КІ1/02")
        self.assertEqual([row["subgroupNumber"] for row in self.core.assignments
                          if row["studentId"] == student2.id], [2])

    def test_one_student_is_expelled_and_one_is_on_leave_from_their_dates(self):
        size = roster.GROUPS[0].size
        expelled = self.core.student_by_book(f"4КІ1/{size - 1:02d}")
        on_leave = self.core.student_by_book(f"4КІ1/{size:02d}")
        expel_on = roster.expel_date(fake_core.SEMESTER_START)
        leave_on = roster.leave_date(fake_core.SEMESTER_START)
        self.assertEqual(expelled.status(expel_on), "EXPELLED")
        self.assertEqual(expelled.status(expel_on - timedelta(days=1)), "STUDYING")
        self.assertEqual(on_leave.status(leave_on), "ACADEMIC_LEAVE")
        statuses = Counter(s.status(fake_core.TODAY) for s in self.core.students.values())
        self.assertEqual(statuses, Counter(STUDYING=len(self.core.students) - 2, EXPELLED=1, ACADEMIC_LEAVE=1))

    def test_demo_accounts_are_linked_to_their_students(self):
        linked = {s.account_id: s.record_book_no for s in self.core.students.values() if s.account_id}
        self.assertEqual(linked, {fake_core.STUDENT_ACCOUNTS["STUDENT1"]: "4КІ1/01",
                                  fake_core.STUDENT_ACCOUNTS["STUDENT2"]: "4КІ1/02",
                                  fake_core.STUDENT_ACCOUNTS["STUDENT3"]: "3КІ1/01"})

    def test_a_second_run_writes_nothing(self):
        self.core.writes.clear()
        lines = seed(self.core)
        self.assertEqual(self.core.writes, [])
        self.assertIn("journal: ok (nothing to write)", lines)
        self.assertEqual(len(self.core.students), len(roster.plan_all()))


class StudentsStepEdgeTest(unittest.TestCase):

    def test_existing_students_are_matched_by_e_mail_and_kept(self):
        core = fake_core.FakeCore()
        plan = roster.plan_group(roster.GROUPS[0])[4]
        kept = core.add_student("4КІ1", "Змінене", "Ім'я", email=plan.email.upper())
        ctx, _ = context(core)
        STUDENTS.run(ctx)
        self.assertEqual(len(core.students), len(roster.plan_all()))
        self.assertEqual((kept.last_name, kept.record_book_no), ("Змінене", None))
        JOURNAL.run(ctx)
        self.assertTrue(any(key[2] == kept.id for key in core.entries))

    def test_an_existing_curator_of_a_demo_group_is_replaced_and_logged(self):
        core = fake_core.FakeCore()
        other = core.teachers[2]
        core.groups["4КІ1"]["curator"] = {"id": other["id"], "shortName": other["shortName"]}
        ctx, lines = context(core)
        STUDENTS.run(ctx)
        self.assertEqual(core.groups["4КІ1"]["curator"]["shortName"], "Кренцін")
        self.assertIn("  4КІ1: curator Кренцін (replaced the previous one)", lines)

    def test_a_status_change_after_the_stand_date_is_skipped(self):
        core = fake_core.FakeCore(today=date(2026, 10, 1))
        ctx, lines = context(core)
        STUDENTS.run(ctx)
        self.assertEqual(Counter(s.status(core.today) for s in core.students.values()),
                         Counter(STUDYING=len(core.students)))
        self.assertEqual(sum("is after the stand date, skipped" in line for line in lines), 2)

    def test_missing_groups_fail_before_anything_is_written(self):
        core = fake_core.FakeCore(groups=("4КІ1", "1КІ1"))
        ctx, _ = context(core)
        with self.assertRaisesRegex(SeedError, "4КІ2"):
            STUDENTS.run(ctx)
        self.assertEqual(core.writes, [])

    def test_a_stand_date_outside_the_active_semester_fails(self):
        core = fake_core.FakeCore(today=date(2027, 2, 1))
        ctx, _ = context(core)
        with self.assertRaisesRegex(SeedError, "поза активним семестром"):
            STUDENTS.run(ctx)

    def test_no_active_semester_fails(self):
        core = fake_core.FakeCore()
        core.semester["active"] = False
        ctx, _ = context(core)
        with self.assertRaisesRegex(SeedError, "Немає активного семестру"):
            STUDENTS.run(ctx)

    def test_an_unknown_curator_fails(self):
        core = fake_core.FakeCore()
        core.teachers = [t for t in core.teachers if t["shortName"] != "Непийвода"]
        ctx, _ = context(core)
        with self.assertRaisesRegex(SeedError, "Непийвода"):
            STUDENTS.run(ctx)

    def test_missing_demo_account_ids_fail(self):
        core = fake_core.FakeCore()
        ctx, _ = context(core, credentials={})
        with self.assertRaisesRegex(SeedError, "STUDENT1_ID"):
            STUDENTS.run(ctx)

    def test_a_student_linked_to_another_account_is_not_relinked(self):
        core = fake_core.FakeCore()
        ctx, _ = context(core)
        STUDENTS.run(ctx)
        student1 = core.student_by_book("4КІ1/01")
        student1.account_id = "a0000000-0000-4000-8000-0000000009ff"
        with self.assertRaisesRegex(SeedError, "4КІ1/01"):
            STUDENTS.run(ctx)

    def test_an_account_linked_elsewhere_is_a_server_error(self):
        core = fake_core.FakeCore()
        stranger = core.add_student("1КІ1", "Сторонній", "Олег")
        stranger.account_id = fake_core.STUDENT_ACCOUNTS["STUDENT3"]
        ctx, _ = context(core)
        with self.assertRaises(ApiError) as failed:
            STUDENTS.run(ctx)
        self.assertEqual(failed.exception.status, 409)
        self.assertIn("ACCOUNT_LINKED_ELSEWHERE", failed.exception.body)

    def test_api_me_must_name_the_planned_group(self):
        core = fake_core.FakeCore()
        core.account_groups[fake_core.STUDENT_ACCOUNTS["STUDENT2"]] = None
        ctx, _ = context(core)
        with self.assertRaisesRegex(SeedError, "student2"):
            STUDENTS.run(ctx)


class JournalStepTest(unittest.TestCase):

    @classmethod
    def setUpClass(cls):
        # one seeded core per class: these tests only read it (the second run writes nothing)
        cls.core = fake_core.FakeCore()
        seed(cls.core)

    def entries_of(self, record_book_no: str) -> list[dict]:
        student = self.core.student_by_book(record_book_no)
        return [entry for entry in self.core.entries.values() if entry["studentId"] == student.id]

    def test_only_demo_groups_and_held_pairs_get_cells(self):
        columns = {column["id"]: (gradebook["groupId"], column) for gradebook in self.core.gradebooks.values()
                   for column in gradebook["columns"]}
        demo_groups = {self.core.group_id(group.code) for group in roster.GROUPS}
        self.assertTrue(self.core.entries)
        for (_, column_id, _), entry in self.core.entries.items():
            group_id, column = columns[column_id]
            self.assertIn(group_id, demo_groups)
            if column["kind"] in fake_finals.SYSTEM:
                continue  # іспит і підсумкова закритої відомості (крок 3-1a), не пари
            self.assertEqual((column["kind"], column["state"]), ("LESSON", "ACTIVE"))
            self.assertLessEqual(date.fromisoformat(column["date"]), fake_core.TODAY)

    def test_values_are_grades_one_to_five_or_the_two_marks(self):
        for entry in self.core.entries.values():
            self.assertTrue(entry["grade"] is not None or entry["markId"] is not None)
            if entry["grade"] is not None:
                self.assertTrue(1 <= entry["grade"] <= 5)
        marks = Counter(entry["markId"] for entry in self.core.entries.values())
        self.assertGreater(marks[fake_core.MARKS["н"]], 0)
        self.assertGreater(marks[fake_core.MARKS["в"]], 0)

    def test_at_risk_students_have_many_absences_and_low_grades(self):
        def profile(students):
            entries = [e for s in students for e in self.entries_of(s.record_book_no)]
            absent = sum(e["markId"] == fake_core.MARKS["н"] for e in entries)
            grades = [e["grade"] for e in entries if e["grade"] is not None]
            return absent / len(students), sum(grades) / len(grades), grades.count(2) / len(grades)

        plan = [s for s in roster.plan_all() if not (s.expel or s.leave)]
        risky = profile([s for s in plan if s.at_risk])
        steady = profile([s for s in plan if not s.at_risk])
        self.assertGreater(risky[0], 3 * steady[0])
        self.assertLess(risky[1], steady[1] - 1)
        self.assertGreater(risky[2], 0.3)
        student1 = profile([s for s in plan if s.account == "STUDENT1"])
        self.assertGreater(student1[1], 4.0)

    def test_expelled_and_on_leave_students_have_no_cells_after_their_date(self):
        size = roster.GROUPS[0].size
        columns = {column["id"]: column for gradebook in self.core.gradebooks.values()
                   for column in gradebook["columns"]}
        for book, last_day in ((f"4КІ1/{size - 1:02d}", roster.expel_date(fake_core.SEMESTER_START)),
                               (f"4КІ1/{size:02d}", roster.leave_date(fake_core.SEMESTER_START))):
            days = [date.fromisoformat(columns[e["columnId"]]["date"]) for e in self.entries_of(book)]
            self.assertTrue(days)
            self.assertLess(max(days), last_day)

    def test_subgroup_columns_get_only_their_subgroup(self):
        assignment = {row["studentId"]: row["subgroupNumber"] for row in self.core.assignments}
        columns = {column["id"]: column for gradebook in self.core.gradebooks.values()
                   for column in gradebook["columns"]}
        split = 0
        for entry in self.core.entries.values():
            number = columns[entry["columnId"]]["subgroupNumber"]
            if number:
                split += 1
                self.assertEqual(number, assignment[entry["studentId"]])
        self.assertGreater(split, 0)

    def test_a_skipped_day_is_absent_in_every_discipline(self):
        column = {"id": "c1", "date": "2026-10-05", "pair": 1, "lesson": {"lessonKind": "LECTURE"}}
        other = {"id": "c2", "date": "2026-10-05", "pair": 3, "lesson": {"lessonKind": "PRACTICE"}}
        absent = {"markCode": "н"}
        truant = roster.StudentPlan("4КІ1", 99, roster.names.PersonName("А", "Б", "В", False), "CONTRACT", 1,
                                    True, False, False, None, roster.Habits(3, 0.5, 1.0, 0.0, 0.0))
        self.assertEqual(JOURNAL.module.cell(truant, column), absent)
        self.assertEqual(JOURNAL.module.cell(truant, other), absent)
        plan = roster.plan_all()[5]
        self.assertEqual(JOURNAL.module.cell(plan, column), JOURNAL.module.cell(plan, column))

    def test_cells_filled_by_someone_else_are_never_overwritten(self):
        core = fake_core.FakeCore()
        ctx, _ = context(core)
        STUDENTS.run(ctx)
        JOURNAL.module.ensure_gradebooks(ctx, {g.code: core.group_id(g.code) for g in roster.GROUPS})
        gradebook = next(iter(core.gradebooks.values()))
        column = next(c for c in gradebook["columns"] if c["subgroupNumber"] == 0 and c["kind"] == "LESSON")
        student = next(s for s in core.students.values() if s.spans[0].group_id == gradebook["groupId"])
        key = (gradebook["id"], column["id"], student.id)
        core.entries[key] = {"columnId": column["id"], "studentId": student.id, "grade": 5, "markId": None,
                             "version": 3}
        JOURNAL.run(ctx)
        self.assertEqual(core.entries[key]["grade"], 5)

    def test_a_rejected_op_stops_the_seed_with_its_code(self):
        core = fake_core.FakeCore()
        ctx, _ = context(core)
        STUDENTS.run(ctx)
        JOURNAL.module.ensure_gradebooks(ctx, {g.code: core.group_id(g.code) for g in roster.GROUPS})
        gradebook = next(g for g in core.gradebooks.values() if g["groupId"] == core.group_id("4КІ1"))
        for column in gradebook["columns"]:
            core.reject_codes[column["id"]] = "GRADE_OUT_OF_SCALE"
        with self.assertRaisesRegex(SeedError, "REJECTED GRADE_OUT_OF_SCALE"):
            JOURNAL.run(ctx)

    def test_a_repeated_op_is_a_duplicate_and_writes_nothing(self):
        core = fake_core.FakeCore()
        ctx, _ = context(core)
        STUDENTS.run(ctx)
        JOURNAL.run(ctx)
        written = dict(core.entries)
        core.entries.clear()          # the server forgot the cells but remembers the op ids
        JOURNAL.run(ctx)
        self.assertEqual(core.entries, {})
        self.assertTrue(written)

    def test_batches_hold_at_most_500_ops(self):
        core = fake_core.FakeCore(lessons_per_day=4)
        seed(core)
        self.assertLessEqual(max(core.batch_sizes), 500)
        self.assertGreater(len(core.batch_sizes), len(core.gradebooks))

    def test_a_group_without_gradebooks_after_creation_fails(self):
        core = fake_core.FakeCore()
        core.groups_without_gradebooks.add("3КІ1")
        ctx, _ = context(core)
        STUDENTS.run(ctx)
        with self.assertRaisesRegex(SeedError, "3КІ1: немає журналів"):
            JOURNAL.run(ctx)

    def test_journal_without_demo_students_fails(self):
        core = fake_core.FakeCore()
        ctx, _ = context(core)
        with self.assertRaisesRegex(SeedError, "w0b_7_students"):
            JOURNAL.run(ctx)


class JournalWave1fStepTest(unittest.TestCase):

    def seeded(self, **kwargs) -> tuple[fake_core.FakeCore, list[str]]:
        core = fake_core.FakeCore(**kwargs)
        return core, seed(core)

    def demo_gradebooks(self, core: fake_core.FakeCore) -> list[dict]:
        demo = {core.group_id(group.code) for group in roster.GROUPS}
        return [g for g in core.gradebooks.values() if g["groupId"] in demo]

    def test_last_held_pairs_get_topics_and_the_last_one_is_a_coloured_quiz(self):
        core, _ = self.seeded()
        for gradebook in self.demo_gradebooks(core):
            held = [c for c in gradebook["columns"] if c["kind"] == "LESSON" and c["state"] == "ACTIVE"
                    and date.fromisoformat(c["date"]) <= fake_core.TODAY]
            held.sort(key=lambda c: (c["date"], c["pair"], c["subgroupNumber"]))
            last = held[-JOURNAL_1F.module.TOPICS_PER_GRADEBOOK:]
            # теми, прийняті з плану тем (крок 2-1a), — окремо: тут лише теми пар хвилі 1f
            typed = {column_id for column_id, item in gradebook["log"].items() if not item.get("planItemId")}
            self.assertEqual(typed, {c["id"] for c in last})
            self.assertEqual(gradebook["log"][last[-1]["id"]]["topic"], "Контрольне опитування")
            self.assertTrue(all(item["topic"] for item in gradebook["log"].values()))
            coloured = [c for c in gradebook["columns"] if c.get("colour")]
            self.assertEqual([(c["id"], c["colour"], c["colourMeaning"]) for c in coloured],
                             [(last[-1]["id"], "violet", "контрольне опитування")])
        others = [g for g in core.gradebooks.values() if g not in self.demo_gradebooks(core)]
        self.assertTrue(others)
        self.assertTrue(all(not g["log"] for g in others))

    def test_a_second_run_writes_nothing_and_human_topics_and_colours_stay(self):
        core, _ = self.seeded()
        gradebook = self.demo_gradebooks(core)[0]
        column_id = next(iter(gradebook["log"]))
        gradebook["log"][column_id].update(topic=None, version=4)          # a teacher cleared the topic
        core.writes.clear()
        ctx, _ = context(core)
        JOURNAL_1F.run(ctx)
        self.assertEqual(core.writes, [])
        self.assertIsNone(gradebook["log"][column_id]["topic"])

    def test_without_a_school_discipline_the_scale_is_left_alone(self):
        core, lines = self.seeded()
        self.assertEqual(core.discipline_scales, {})
        self.assertTrue(any("шкільного компонента на стенді немає" in line for line in lines))

    def test_a_school_discipline_gets_the_twelve_point_default_once(self):
        disciplines = fake_core.DISCIPLINES + (("Іноземна мова (за професійним спрямуванням)", "PRACTICE", False),
                                               ("Українська мова", "PRACTICE", False))
        core, lines = self.seeded(disciplines=disciplines)
        ukrainian = core.discipline_ids["Українська мова"]
        self.assertEqual(list(core.discipline_scales), [ukrainian])
        self.assertEqual(core.discipline_scales[ukrainian]["gradeScale"], "TWELVE")
        self.assertTrue(any("«Українська мова» — 12 балів" in line for line in lines))
        core.writes.clear()
        ctx, lines = context(core)
        JOURNAL_1F.run(ctx)
        self.assertEqual(core.writes, [])
        self.assertTrue(any("вже задано" in line for line in lines))


class ControlPeriodStepTest(unittest.TestCase):

    def seeded(self, **kwargs) -> tuple[fake_core.FakeCore, list[str]]:
        core = fake_core.FakeCore(**kwargs)
        return core, seed(core)

    def demo_gradebooks(self, core: fake_core.FakeCore) -> list[dict]:
        demo = {core.group_id(group.code) for group in roster.GROUPS}
        return [g for g in core.gradebooks.values() if g["groupId"] in demo]

    def test_one_control_period_for_the_demo_courses_gives_every_demo_gradebook_kp1(self):
        core, _ = self.seeded()
        periods = [p for p in core.calendar_periods if p["kindId"] == fake_core.CONTROL_PERIOD_KIND]
        self.assertEqual(len(periods), 1)
        self.assertEqual((periods[0]["startsOn"], periods[0]["endsOn"], periods[0]["scope"], periods[0]["courses"]),
                         ("2026-09-01", "2026-10-23", "COURSES", [3, 4]))
        for gradebook in self.demo_gradebooks(core):
            kp = [c for c in gradebook["columns"] if c["kind"] == "CONTROL_PERIOD"]
            self.assertEqual([(c["title"], c["date"]) for c in kp], [("КП1", "2026-10-23")])
        # 1КІ1 is the first course: no КП there
        others = [g for g in core.gradebooks.values() if g not in self.demo_gradebooks(core)]
        self.assertTrue(others)
        self.assertTrue(all(c["kind"] != "CONTROL_PERIOD" for g in others for c in g["columns"]))

    def test_exactly_one_override_with_a_reason_in_the_first_4ki1_gradebook(self):
        core, lines = self.seeded()
        self.assertEqual(len(core.control_overrides), 1)
        (gradebook_id, column_id, student_id), override = next(iter(core.control_overrides.items()))
        self.assertEqual(core.gradebooks[gradebook_id]["groupId"], core.group_id("4КІ1"))
        self.assertEqual(override["overrideReason"], CONTROL_PERIODS.module.OVERRIDE_REASON)
        computed = core._computed(gradebook_id, core.gradebooks[gradebook_id],
                                  next(c for c in core.gradebooks[gradebook_id]["columns"] if c["id"] == column_id),
                                  student_id)["computed"]
        self.assertEqual(abs(override["grade"] - computed), 1)
        self.assertTrue(1 <= override["grade"] <= 5)
        self.assertTrue(any("ручне значення:" in line for line in lines))

    def test_a_second_run_writes_nothing_and_syncs_nothing(self):
        core, _ = self.seeded()
        core.writes.clear()
        ctx, lines = context(core)
        CONTROL_PERIODS.run(ctx)
        self.assertEqual(core.writes, [])
        self.assertTrue(any("вже є" in line for line in lines))
        self.assertTrue(any("ручне значення КП уже є" in line for line in lines))

    def test_a_control_period_made_by_hand_is_left_alone(self):
        core = fake_core.FakeCore()
        ctx, _ = context(core)
        framework.run_steps(ctx, [step for step in framework.load_steps() if step.name != "w1_1a_control_periods"])
        own = core.post("/api/admin/calendar-periods", {
            "semesterId": core.semester["id"], "kindId": fake_core.CONTROL_PERIOD_KIND, "title": "КП осінь",
            "startsOn": "2026-09-01", "endsOn": "2026-10-16", "scope": "ALL"})
        CONTROL_PERIODS.run(ctx)
        self.assertEqual([p["id"] for p in core.calendar_periods], [own["id"]])
        kp = [c for g in self.demo_gradebooks(core) for c in g["columns"] if c["kind"] == "CONTROL_PERIOD"]
        self.assertTrue(kp)
        self.assertTrue(all(c["date"] == "2026-10-16" for c in kp))

    def test_the_period_ends_on_a_weekday_and_never_after_the_stand_date(self):
        end = CONTROL_PERIODS.module.period_end
        self.assertEqual(end(date(2026, 9, 1), date(2026, 11, 20)), date(2026, 10, 23))
        self.assertEqual(end(date(2026, 9, 1), date(2026, 9, 20)), date(2026, 9, 18))
        self.assertEqual(end(date(2026, 9, 1), date(2026, 9, 1)), date(2026, 9, 1))
        self.assertEqual(CONTROL_PERIODS.module.override_grade(5, "FIVE"), 4)
        self.assertEqual(CONTROL_PERIODS.module.override_grade(9, "TWELVE"), 10)

    def test_a_group_whose_gradebooks_get_no_kp_stops_the_seed(self):
        core = fake_core.FakeCore()
        ctx, _ = context(core)
        framework.run_steps(ctx, [step for step in framework.load_steps() if step.name != "w1_1a_control_periods"])
        core.post("/api/admin/calendar-periods", {
            "semesterId": core.semester["id"], "kindId": fake_core.CONTROL_PERIOD_KIND, "title": "КП четвертих",
            "startsOn": "2026-09-01", "endsOn": "2026-10-16", "scope": "COURSES", "courses": [4]})
        with self.assertRaisesRegex(SeedError, "3КІ1"):
            CONTROL_PERIODS.run(ctx)


class AssistStepTest(unittest.TestCase):

    def test_every_purpose_is_switched_on_once(self):
        core = fake_core.FakeCore()
        ctx, lines = context(core)
        STEPS["w0b_5b_assist"].run(ctx)
        self.assertTrue(all(row["enabled"] for row in core.assist_purposes.values()))
        self.assertEqual(core.writes, [("PUT", "/api/admin/assist/purposes")])

        core.writes.clear()
        STEPS["w0b_5b_assist"].run(ctx)
        self.assertEqual(core.writes, [])
        self.assertIn("усі цілі вже увімкнені", lines[-1])

    def test_a_purpose_switched_off_meanwhile_is_switched_on_again_with_the_fresh_version(self):
        core = fake_core.FakeCore()
        ctx, _ = context(core)
        STEPS["w0b_5b_assist"].run(ctx)
        core.assist_purposes["NL_QUERY"].update(enabled=False, version=5)
        STEPS["w0b_5b_assist"].run(ctx)
        self.assertTrue(core.assist_purposes["NL_QUERY"]["enabled"])


class RunnerTest(unittest.TestCase):

    def test_steps_run_in_name_order_after_their_dependencies(self):
        names = [s.name for s in framework.load_steps()]
        self.assertLess(names.index("w0b_7_students"), names.index("w0b_7_journal"))
        self.assertEqual(names[0], "w0b_5b_assist")  # no AFTER: plain name order

    def write_steps(self, files: dict[str, str]) -> Path:
        directory = Path(tempfile.mkdtemp())
        for name, text in files.items():
            (directory / f"{name}.py").write_text(text, encoding="utf-8")
        self.addCleanup(lambda: [p.unlink() for p in directory.iterdir()] and directory.rmdir())
        return directory

    def test_after_moves_a_step_behind_another(self):
        directory = self.write_steps({"w1_a": "AFTER = ('w2_b',)\ndef run(ctx): ctx.log('a')\n",
                                      "w2_b": "def run(ctx): ctx.log('b')\n",
                                      "w3_c": "AFTER = ('w1_a',)\ndef run(ctx): ctx.log('c')\n"})
        steps = framework.load_steps(directory)
        self.assertEqual([s.name for s in steps], ["w2_b", "w1_a", "w3_c"])
        ctx, lines = context(fake_core.FakeCore())
        framework.run_steps(ctx, framework.select(steps, ["w3_c", "w2_b"]))
        self.assertEqual(lines, ["== w2_b", "b", "== w3_c", "c"])

    def test_unknown_after_cycles_unknown_selection_and_missing_run_fail(self):
        with self.assertRaisesRegex(SeedError, "unknown steps"):
            framework.load_steps(self.write_steps({"w1_a": "AFTER = ('w9',)\ndef run(ctx): pass\n"}))
        with self.assertRaisesRegex(SeedError, "cycle"):
            framework.load_steps(self.write_steps({"w1_a": "AFTER = ('w2_b',)\ndef run(ctx): pass\n",
                                                   "w2_b": "AFTER = ('w1_a',)\ndef run(ctx): pass\n"}))
        with self.assertRaisesRegex(SeedError, "run"):
            framework.load_steps(self.write_steps({"w1_a": "X = 1\n"}))
        with self.assertRaisesRegex(SeedError, "Невідомі кроки"):
            framework.select(framework.load_steps(), ["w9_nope"])

    def test_the_cli_lists_steps_and_rejects_unknown_ones_without_the_network(self):
        self.assertEqual(cli.main(["--list"]), 0)
        self.assertEqual(cli.main(["w9_nope"]), 2)


if __name__ == "__main__":
    unittest.main()
