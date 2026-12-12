"""Offline checks of the claim-code seed step (lane 1-3b) on ``fake_core.FakeCore``:
python -m unittest discover -s scripts/seed_diploma."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import fake_core  # noqa: E402
import framework  # noqa: E402
from framework import Context  # noqa: E402

STEPS = {step.name: step for step in framework.load_steps()}
CREDENTIALS = {f"{key}_ID": value for key, value in fake_core.STUDENT_ACCOUNTS.items()}


def context(core: fake_core.FakeCore) -> tuple[Context, list[str]]:
    lines: list[str] = []
    return Context(admin=core, account=core.account, credentials=dict(CREDENTIALS), log=lines.append), lines


class ClaimStepTest(unittest.TestCase):
    def setUp(self) -> None:
        self.core = fake_core.FakeCore()
        ctx, _ = context(self.core)
        framework.run_steps(ctx, framework.order([STEPS["w0b_7_students"]]))
        self.step = STEPS["w1_3b_claims"]
        self.plan = self.step.module.claim_student()

    def test_issues_one_code_for_an_unlinked_student_and_never_logs_it(self) -> None:
        ctx, lines = context(self.core)
        self.step.run(ctx)

        student = self.core.student_by_book(self.plan.record_book_no)
        self.assertIsNone(student.account_id)
        self.assertEqual(self.core.claims[student.id]["state"], "OPEN")
        self.assertTrue(any("видано код" in line for line in lines))
        self.assertFalse(any("7KD2M" in line for line in lines), "the code must stay out of the log")

    def test_a_second_run_issues_nothing(self) -> None:
        ctx, _ = context(self.core)
        self.step.run(ctx)
        writes = len(self.core.writes)
        ctx, lines = context(self.core)
        self.step.run(ctx)
        self.assertEqual(len(self.core.writes), writes)
        self.assertTrue(any("уже має код" in line for line in lines))

    def test_the_student_is_enrolled_and_has_no_demo_account(self) -> None:
        self.assertEqual(self.plan.group, "4КІ1")
        self.assertIsNone(self.plan.account)
        self.assertFalse(self.plan.expel or self.plan.leave)
        self.assertIn("w0b_7_students", self.step.after)


if __name__ == "__main__":
    unittest.main()
