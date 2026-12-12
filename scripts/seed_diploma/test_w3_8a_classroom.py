"""Offline checks of the demo Classroom step (lane 3-8a) on a small in-memory core: python -m unittest discover -s
scripts/seed_diploma."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import client  # noqa: E402
import fake_core  # noqa: E402
import framework  # noqa: E402
from framework import Context, SeedError  # noqa: E402

STEP = {step.name: step for step in framework.load_steps()}["w3_8a_classroom"]
SEMESTER = {"id": "s1", "name": "I семестр 2026/2027", "active": True, "startsOn": "2026-09-01",
            "endsOn": "2026-12-30"}


class FakeClassroomCore:
    """Just the endpoints the step calls; gradebooks per account, links in memory."""

    def __init__(self, provider: str = "FAKE"):
        self.provider = provider
        self.links: dict[str, str] = {}
        self.writes: list[tuple[str, dict]] = []
        self.fail_next: int | None = None
        # gradebook id -> (owner account, group code)
        self.gradebooks = {"g1": ("TEACHER2", "4КІ1"), "g2": ("TEACHER2", "4КІ1"), "g3": ("TEACHER", "4КІ1"),
                           "g4": ("TEACHER", "4КІ2"), "g5": ("OTHER", "4КІ1")}

    def get(self, path: str):
        if path == "/api/public/meta":
            return {"today": "2026-11-19"}
        if path == "/api/admin/semesters":
            return [SEMESTER]
        if path == "/api/admin/classroom/settings":
            return {"provider": self.provider}
        raise AssertionError(path)

    def account(self, key: str):
        core = self

        class Account:
            def get(self, path: str):
                assert path == "/api/me/classroom?semesterId=s1", path
                rows = []
                for gid, (owner, group) in core.gradebooks.items():
                    if owner == key or group == "4КІ1" and key == "TEACHER":  # TEACHER курує 4КІ1
                        link = {"courseId": "c-" + gid} if gid in core.links else None
                        rows.append({"gradebookId": gid, "group": {"code": group}, "canManage": owner == key,
                                     "link": link})
                return {"rows": rows}

            def post(self, path: str, body: dict):
                assert path == "/api/me/classroom/create", path
                core.writes.append((key, body))
                if core.fail_next is not None:
                    status, core.fail_next = core.fail_next, None
                    raise client.ApiError("POST", path, status, "{}")
                created = 0
                for gid in body["gradebookIds"]:
                    assert core.gradebooks[gid][0] == key
                    created += gid not in core.links
                    core.links[gid] = key
                return {"created": created, "linked": 0, "alreadyLinked": len(body["gradebookIds"]) - created,
                        "failed": 0}

        return Account()


def context(core: FakeClassroomCore) -> tuple[Context, list[str]]:
    lines: list[str] = []
    return Context(admin=core, account=core.account, log=lines.append), lines


class ClassroomStepTest(unittest.TestCase):

    def test_each_owner_creates_the_missing_4ki1_classes_once(self):
        core = FakeClassroomCore()
        ctx, lines = context(core)
        STEP.run(ctx)
        self.assertEqual(sorted(core.links), ["g1", "g2", "g3"])
        self.assertEqual([(key, body["gradebookIds"]) for key, body in core.writes],
                         [("TEACHER2", ["g1", "g2"]), ("TEACHER", ["g3"])])
        self.assertTrue(all(body["semesterId"] == "s1" for _, body in core.writes))
        self.assertIn("створено 3", lines[-1])

        STEP.run(ctx)
        self.assertEqual(len(core.writes), 2)
        self.assertIn("уже на місці", lines[-1])

    def test_a_real_provider_is_never_touched(self):
        core = FakeClassroomCore(provider="DOMAIN")
        ctx, lines = context(core)
        STEP.run(ctx)
        self.assertEqual(core.writes, [])
        self.assertIn("DOMAIN", lines[-1])

    def test_google_throttling_stops_with_a_hint(self):
        core = FakeClassroomCore()
        core.fail_next = 429
        ctx, _ = context(core)
        with self.assertRaisesRegex(SeedError, "пізніше"):
            STEP.run(ctx)

    def test_other_errors_are_not_hidden(self):
        core = FakeClassroomCore()
        core.fail_next = 403
        ctx, _ = context(core)
        with self.assertRaises(client.ApiError):
            STEP.run(ctx)


class ClassroomStepOnTheSeededCoreTest(unittest.TestCase):

    def test_after_the_journal_step_every_4ki1_gradebook_gets_a_demo_class_once(self):
        core = fake_core.FakeCore()
        lines: list[str] = []
        credentials = {f"{key}_ID": value for key, value in fake_core.STUDENT_ACCOUNTS.items()}
        ctx = Context(admin=core, account=core.account, credentials=credentials, log=lines.append)
        framework.run_steps(ctx, framework.select(framework.load_steps(), ["w0b_7_students", "w0b_7_journal",
                                                                         "w3_8a_classroom"]))
        group = core.group_id("4КІ1")
        expected = sorted(gid for gid, g in core.gradebooks.items() if g["groupId"] == group)
        self.assertTrue(expected)
        self.assertEqual(sorted(core.classroom_links), expected)

        writes = len(core.writes)
        STEP.run(ctx)
        self.assertEqual(len(core.writes), writes)


if __name__ == "__main__":
    unittest.main()
