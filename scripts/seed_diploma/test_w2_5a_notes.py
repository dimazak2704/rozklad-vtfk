"""Offline checks of the curator notes and group label step (lane 2-5a) on the in-memory core: python -m unittest
discover -s scripts/seed_diploma."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import fake_core  # noqa: E402
import framework  # noqa: E402
from framework import Context, SeedError  # noqa: E402

STEPS = {step.name: step for step in framework.load_steps()}
NOTES = STEPS["w2_5a_notes"]
CREDENTIALS = {f"{key}_ID": value for key, value in fake_core.STUDENT_ACCOUNTS.items()}


def context(core: fake_core.FakeCore) -> tuple[Context, list[str]]:
    lines: list[str] = []
    return Context(admin=core, account=core.account, credentials=dict(CREDENTIALS), log=lines.append), lines


def seeded() -> fake_core.FakeCore:
    core = fake_core.FakeCore()
    ctx, _ = context(core)
    framework.run_steps(ctx, framework.select(framework.load_steps(), ["w0b_7_students", "w0b_7_journal"]))
    return core


class NotesStepTest(unittest.TestCase):

    def test_two_notes_and_the_headman_label_once(self):
        core = seeded()
        ctx, lines = context(core)
        NOTES.run(ctx)
        group = core.group_id("4КІ1")
        books = sorted(core.students[note["studentId"]].record_book_no for note in core.notes.values())
        self.assertEqual(books, ["4КІ1/02", "4КІ1/03"])
        self.assertTrue(all(note["groupId"] == group for note in core.notes.values()))
        self.assertTrue(all(note["body"].startswith("Демо-дані") for note in core.notes.values()))
        [label] = core.journal_labels.values()
        self.assertEqual((label["name"], label["target"], label["visibleToStudent"]), ("Староста", "STUDENT", True))
        [placed] = core.group_labels.values()
        self.assertEqual(core.students[placed["student"]["id"]].record_book_no, "4КІ1/01")
        self.assertEqual(placed["groupId"], group)
        self.assertIn("додано 2", lines[-1])

        writes = len(core.writes)
        NOTES.run(ctx)
        self.assertEqual(len(core.writes), writes)
        self.assertEqual(len(core.notes), 2)
        self.assertEqual(len(core.group_labels), 1)

    def test_an_existing_college_label_is_reused(self):
        core = seeded()
        own = core.post("/api/admin/journal/labels", {"target": "STUDENT", "name": "староста",
                                                      "meaning": "Створено адміністратором"})
        ctx, _ = context(core)
        NOTES.run(ctx)
        self.assertEqual(list(core.journal_labels), [own["id"]])
        self.assertEqual([p["labelId"] for p in core.group_labels.values()], [own["id"]])

    def test_a_switched_off_label_stops_the_step(self):
        core = seeded()
        own = core.post("/api/admin/journal/labels", {"target": "STUDENT", "name": "Староста", "meaning": "Вимкнена"})
        core.journal_labels[own["id"]]["active"] = False
        ctx, _ = context(core)
        with self.assertRaisesRegex(SeedError, "вимкнена"):
            NOTES.run(ctx)

    def test_a_note_someone_wrote_with_other_text_is_kept_next_to_the_demo_one(self):
        core = seeded()
        student = core.student_by_book("4КІ1/02").id
        core.post(f"/api/me/curator/groups/{core.group_id('4КІ1')}/students/{student}/notes",
                  {"body": "Нотатка куратора"})
        ctx, _ = context(core)
        NOTES.run(ctx)
        own = sorted(n["body"] for n in core.notes.values() if n["studentId"] == student)
        self.assertEqual(len(own), 2)
        self.assertIn("Нотатка куратора", own)


if __name__ == "__main__":
    unittest.main()
