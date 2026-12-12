"""Offline checks of the closed-semester step (lane 3-1a) on the in-memory core: python -m unittest discover -s
scripts/seed_diploma."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import fake_core  # noqa: E402
import fake_finals  # noqa: E402
import framework  # noqa: E402
from framework import Context, SeedError  # noqa: E402

STEPS = {step.name: step for step in framework.load_steps()}
CLOSED = STEPS["w3_1a_closed_semester"]
CREDENTIALS = {f"{key}_ID": value for key, value in fake_core.STUDENT_ACCOUNTS.items()}


def context(core: fake_core.FakeCore) -> tuple[Context, list[str]]:
    lines: list[str] = []
    return Context(admin=core, account=core.account, credentials=dict(CREDENTIALS), log=lines.append), lines


def seeded(load: dict | None = None) -> fake_core.FakeCore:
    core = fake_finals.finals_core(load)
    ctx, _ = context(core)
    framework.run_steps(ctx, framework.select(framework.load_steps(), ["w0b_7_students", "w0b_7_journal"]))
    return core


def gradebook_of(core: fake_core.FakeCore, discipline: str) -> str:
    group = core.group_id("4КІ1")
    return next(book for book, gradebook in core.gradebooks.items()
                if gradebook["groupId"] == group and gradebook["discipline"] == discipline)


class ClosedSemesterStepTest(unittest.TestCase):

    def test_closes_the_exam_discipline_of_a_non_demo_teacher_with_three_debts_one_liquidated(self):
        core = seeded()
        ctx, lines = context(core)
        CLOSED.run(ctx)

        book = gradebook_of(core, "Ін. мова")
        self.assertEqual(core.closes, [book], "Ганза's exam discipline before his credit one")
        debts = {core.students[debt["studentId"]].record_book_no: debt for debt in core.debts.values()}
        self.assertEqual(sorted(debts), ["4КІ1/02", "4КІ1/03", "4КІ1/04"])
        self.assertEqual(debts["4КІ1/03"]["status"], "LIQUIDATED")
        self.assertEqual(debts["4КІ1/02"]["status"], "OPEN")
        self.assertEqual(debts["4КІ1/04"]["status"], "OPEN")
        self.assertTrue(all(debt["gradebookId"] == book for debt in core.debts.values()))
        hand_set = [entry for (gradebook, _, _), entry in core.entries.items()
                    if gradebook == book and entry.get("overrideReason")]
        self.assertTrue(all("демо-дані" in entry["overrideReason"] for entry in hand_set))
        self.assertIn("боргів відкрито 2, ліквідовано 1", lines[-1])

        writes = len(core.writes)
        CLOSED.run(ctx)
        self.assertEqual(len(core.writes), writes, "a second run writes nothing")

    def test_a_closed_statement_is_kept_and_only_the_retake_is_written(self):
        core = seeded()
        ctx, _ = context(core)
        CLOSED.run(ctx)
        [liquidated] = [debt for debt in core.debts.values() if debt["status"] == "LIQUIDATED"]
        liquidated.update(status="OPEN", liquidatedGrade=None)
        writes = len(core.writes)

        CLOSED.run(ctx)

        self.assertEqual(liquidated["status"], "LIQUIDATED")
        self.assertEqual(core.writes[writes:], [("POST", f"/api/me/journal/gradebooks/{liquidated['gradebookId']}"
                                                         f"/debts/{liquidated['id']}/retake")])
        self.assertEqual(len(core.closes), 1)

    def test_a_cell_someone_entered_is_not_overwritten(self):
        core = seeded()
        book = gradebook_of(core, "Ін. мова")
        exam = core._system_column(core.gradebooks[book], "EXAM")
        student = core.student_by_book("4КІ1/05").id
        core.post(f"/api/me/journal/gradebooks/{book}/entries/batch", {
            "atomic": False, "source": "GRID", "reason": "викладач",
            "ops": [{"opId": "00000000-0000-4000-8000-0000000000e1", "columnId": exam["id"], "studentId": student,
                     "grade": 5}]})
        ctx, _ = context(core)

        CLOSED.run(ctx)

        self.assertEqual(core.entries[(book, exam["id"], student)]["grade"], 5)
        self.assertNotIn(student, {debt["studentId"] for debt in core.debts.values()})

    def test_a_load_without_control_forms_gets_an_exam_on_the_gradebook_formula(self):
        core = seeded(load={"СТП": ("Кренцін М.Д.", "NONE"), "НДКС": ("Ганза І.П.", "NONE"),
                            "Ін. мова": ("Ганза І.П.", "NONE")})
        ctx, lines = context(core)
        CLOSED.run(ctx)
        book = gradebook_of(core, "Ін. мова")
        self.assertEqual(core.gradebooks[book]["controlForm"], "EXAM")
        self.assertEqual(core.closes, [book])
        self.assertIsNone(core.gradebooks[gradebook_of(core, "СТП")].get("controlForm"))
        self.assertTrue(any("задано іспит" in line for line in lines))
        # a second run keeps the closed statement and writes no formula again
        CLOSED.run(ctx)
        self.assertEqual(core.closes, [book])

    def test_without_a_discipline_of_another_teacher_the_step_says_what_to_do(self):
        core = seeded(load={"СТП": ("Кренцін М.Д.", "EXAM"), "НДКС": ("Непийвода М.В.", "CREDIT"),
                            "Ін. мова": ("Кренцін М.Д.", "EXAM")})
        ctx, _ = context(core)
        with self.assertRaisesRegex(SeedError, "не Кренцін і не Непийвода"):
            CLOSED.run(ctx)
        self.assertEqual(core.closes, [])


if __name__ == "__main__":
    unittest.main()
