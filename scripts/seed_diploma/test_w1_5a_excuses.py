"""Offline checks of the excuses step (lane 1-5a) on the in-memory core: python -m unittest discover -s
scripts/seed_diploma."""
from __future__ import annotations

import sys
import unittest
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import fake_core  # noqa: E402
import framework  # noqa: E402
from framework import Context  # noqa: E402

STEPS = {step.name: step for step in framework.load_steps()}
EXCUSES = STEPS["w1_5a_excuses"]
CREDENTIALS = {f"{key}_ID": value for key, value in fake_core.STUDENT_ACCOUNTS.items()}


def context(core: fake_core.FakeCore) -> tuple[Context, list[str]]:
    lines: list[str] = []
    return Context(admin=core, account=core.account, credentials=dict(CREDENTIALS), log=lines.append), lines


def seeded(today: date = fake_core.TODAY) -> fake_core.FakeCore:
    core = fake_core.FakeCore(today=today)
    ctx, _ = context(core)
    framework.run_steps(ctx, framework.select(framework.load_steps(), ["w0b_7_students"]))
    return core


class ExcusesStepTest(unittest.TestCase):

    def test_two_excuses_on_school_days_for_the_at_risk_students_once(self):
        core = seeded()
        ctx, lines = context(core)
        EXCUSES.run(ctx)
        excuses = sorted(core.excuses.values(), key=lambda e: e["from"])
        self.assertEqual([e["reason"] for e in excuses], ["MEDICAL", "FAMILY"])
        books = [core.students[e["student"]["id"]].record_book_no for e in excuses]
        self.assertEqual(books, ["4КІ1/02", "4КІ1/03"])
        for excuse in excuses:
            self.assertLess(date.fromisoformat(excuse["from"]).weekday(), 5)
            self.assertLess(date.fromisoformat(excuse["to"]).weekday(), 5)
            self.assertEqual(excuse["groupId"], core.group_id("4КІ1"))
        self.assertIn("додано 2", lines[-1])

        writes = len(core.writes)
        EXCUSES.run(ctx)
        self.assertEqual(len(core.writes), writes)
        self.assertEqual(len(core.excuses), 2)

    def test_an_excuse_someone_entered_on_those_days_is_kept(self):
        core = seeded()
        ctx, lines = context(core)
        student = core.student_by_book("4КІ1/02").id
        first = EXCUSES.module.planned(fake_core.SEMESTER_START)[0][1]
        core.post(f"/api/me/curator/groups/{core.group_id('4КІ1')}/excuses",
                  {"studentId": student, "from": first.isoformat(), "to": first.isoformat(), "reason": "OTHER"})
        EXCUSES.run(ctx)
        own = [e for e in core.excuses.values() if e["student"]["id"] == student]
        self.assertEqual([e["reason"] for e in own], ["OTHER"])
        self.assertTrue(any("не змінюю" in line for line in lines))

    def test_dates_that_have_not_come_yet_are_skipped(self):
        core = seeded(today=date(2026, 9, 10))
        ctx, lines = context(core)
        EXCUSES.run(ctx)
        self.assertEqual(core.excuses, {})
        self.assertTrue(any("ще не настали" in line for line in lines))

    def test_school_days_skip_weekends(self):
        school_day = EXCUSES.module.school_day
        self.assertEqual(school_day(date(2026, 9, 5), 0), date(2026, 9, 7))   # Saturday → Monday
        self.assertEqual(school_day(date(2026, 9, 4), 1), date(2026, 9, 7))   # Friday + 1 → Monday
        self.assertEqual(school_day(date(2026, 9, 1), 3), date(2026, 9, 4))


if __name__ == "__main__":
    unittest.main()
