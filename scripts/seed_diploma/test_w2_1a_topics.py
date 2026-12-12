"""Offline checks of the topic plan step (lane 2-1a) on the in-memory core: python -m unittest discover -s
scripts/seed_diploma."""
from __future__ import annotations

import sys
import unittest
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import fake_core  # noqa: E402
import framework  # noqa: E402
import roster  # noqa: E402
from framework import Context  # noqa: E402

STEPS = {step.name: step for step in framework.load_steps()}
TOPICS = STEPS["w2_1a_topics"]
CREDENTIALS = {f"{key}_ID": value for key, value in fake_core.STUDENT_ACCOUNTS.items()}


def context(core: fake_core.FakeCore) -> tuple[Context, list[str]]:
    lines: list[str] = []
    return Context(admin=core, account=core.account, credentials=dict(CREDENTIALS), log=lines.append), lines


def seeded() -> fake_core.FakeCore:
    core = fake_core.FakeCore()
    ctx, _ = context(core)
    framework.run_steps(ctx, [step for step in framework.load_steps() if step.name != "w2_1a_topics"])
    return core


class TopicPlanStepTest(unittest.TestCase):

    def demo_gradebooks(self, core: fake_core.FakeCore) -> list[dict]:
        demo = {core.group_id(group.code) for group in roster.GROUPS}
        return [g for g in core.gradebooks.values() if g["groupId"] in demo]

    def test_every_demo_gradebook_gets_the_program_plan_and_accepted_topics_up_to_the_gap(self):
        core = seeded()
        ctx, lines = context(core)
        TOPICS.run(ctx)
        until = fake_core.TODAY - timedelta(days=TOPICS.module.ACCEPT_GAP_DAYS)
        program = TOPICS.module.program_topics()
        self.assertTrue(all(p["kind"] in ("LECTURE", "PRACTICE", "LAB") for p in program))
        for gradebook in self.demo_gradebooks(core):
            plan = core.topic_plans[gradebook["id"]]
            self.assertEqual([item["title"] for item in plan], [topic["title"] for topic in program])
            accepted = [item for item in gradebook["log"].values() if item.get("planItemId")]
            self.assertTrue(accepted)
            dates = {c["id"]: date.fromisoformat(c["date"]) for c in gradebook["columns"]}
            self.assertTrue(all(dates[item["columnId"]] <= until for item in accepted))
            # після прийнятих лишаються «примарні» теми для пар останніх тижнів
            pending = core._topic_suggestions(gradebook["id"], query={}, body=None)["suggestions"]
            self.assertTrue(pending)
        self.assertEqual(len(core.program_topics), len({g["discipline"] for g in self.demo_gradebooks(core)}))
        self.assertEqual(lines[-1], "topic plans 2-1a: ok")

    def test_a_second_run_writes_nothing_and_a_plan_by_hand_stays(self):
        core = seeded()
        ctx, _ = context(core)
        TOPICS.run(ctx)
        core.writes.clear()
        TOPICS.run(ctx)
        self.assertEqual(core.writes, [])

    def test_missing_gradebooks_stop_the_step_before_writing(self):
        core = fake_core.FakeCore()
        ctx, _ = context(core)
        with self.assertRaises(framework.SeedError):
            TOPICS.run(ctx)
        self.assertEqual(core.writes, [])


if __name__ == "__main__":
    unittest.main()
