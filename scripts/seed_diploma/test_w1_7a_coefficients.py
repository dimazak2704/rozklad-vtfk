"""Offline checks of the rating coefficients step (lane 1-7a) on the in-memory core: python -m unittest discover -s
scripts/seed_diploma."""
from __future__ import annotations

import sys
import unittest
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import fake_core  # noqa: E402
import framework  # noqa: E402
from client import ApiError  # noqa: E402
from framework import Context, SeedError  # noqa: E402

STEPS = {step.name: step for step in framework.load_steps()}
COEFFICIENTS = STEPS["w1_7a_coefficients"]
CREDENTIALS = {f"{key}_ID": value for key, value in fake_core.STUDENT_ACCOUNTS.items()}
DISCIPLINES = (("Сучасні технології проєктування", "PRACTICE", False), ("Історія України", "LECTURE", False),
               ("Іноземна мова (за професійним спрямуванням)", "PRACTICE", True))


def context(core: fake_core.FakeCore) -> tuple[Context, list[str]]:
    lines: list[str] = []
    return Context(admin=core, account=core.account, credentials=dict(CREDENTIALS), log=lines.append), lines


def with_gradebooks(**kwargs) -> fake_core.FakeCore:
    core = fake_core.FakeCore(disciplines=DISCIPLINES, **kwargs)
    core.post(f"/api/admin/journal/semesters/{core.semester['id']}/gradebooks", {})
    return core


def stored(core: fake_core.FakeCore, group_code: str) -> dict[str, float]:
    group = core.groups[group_code]
    names = {discipline_id: name for name, discipline_id in core.discipline_ids.items()}
    return {names[key[3]]: row["coefficient"] for key, row in core.coefficients.items()
            if key[1] == group["specialtyId"] and key[2] == group["course"]}


class CoefficientsStepTest(unittest.TestCase):

    def test_demo_cohorts_get_general_and_professional_coefficients_once(self):
        core = with_gradebooks()
        ctx, lines = context(core)

        COEFFICIENTS.run(ctx)

        expected = {"Сучасні технології проєктування": 0.6, "Історія України": 0.4,
                    "Іноземна мова (за професійним спрямуванням)": 0.6}
        for code in ("4КІ1", "4КІ2", "3КІ1"):
            self.assertEqual(stored(core, code), expected, code)
        self.assertEqual(stored(core, "1КІ1"), {}, "only the demo groups' cohorts")
        self.assertTrue(lines[-1].startswith("rating coefficients 1-7a: ok (9 written)"))

        writes = len(core.writes)
        COEFFICIENTS.run(ctx)
        self.assertEqual(len(core.writes), writes, "a second run writes nothing")

    def test_a_coefficient_an_admin_stored_stays(self):
        core = with_gradebooks()
        group = core.groups["4КІ1"]
        history = core.discipline_ids["Історія України"]
        core.put(f"/api/admin/rating/coefficients?semesterId={core.semester['id']}&specialtyId={group['specialtyId']}"
                 f"&course={group['course']}", {"rows": [{"disciplineId": history, "coefficient": 0.9,
                                                          "version": None}]})
        ctx, _ = context(core)

        COEFFICIENTS.run(ctx)

        self.assertEqual(stored(core, "4КІ1")["Історія України"], 0.9)
        self.assertEqual(stored(core, "4КІ1")["Сучасні технології проєктування"], 0.6)

    def test_rows_without_a_gradebook_are_left_alone(self):
        cohort = {"rows": [
            {"discipline": {"id": "a", "name": "Фізика"}, "stored": False, "inGradebooks": True},
            {"discipline": {"id": "b", "name": "Комп'ютерні мережі"}, "stored": False, "inGradebooks": False},
            {"discipline": {"id": "c", "name": "Математика"}, "stored": True, "inGradebooks": True}]}

        self.assertEqual(COEFFICIENTS.module.plan_rows(cohort),
                         [{"disciplineId": "a", "coefficient": 0.4, "version": None}])

    def test_general_and_professional_disciplines_by_name(self):
        coefficient_for = COEFFICIENTS.module.coefficient_for
        self.assertEqual(coefficient_for("Українська мова"), 0.4)
        self.assertEqual(coefficient_for("Фізична культура"), 0.4)
        self.assertEqual(coefficient_for("Іноземна мова (за професійним спрямуванням)"), 0.6)
        self.assertEqual(coefficient_for("Об'єктно-орієнтоване програмування"), 0.6)
        self.assertEqual(coefficient_for(""), 0.6)

    def test_missing_demo_groups_fail_before_anything_is_written(self):
        core = with_gradebooks(groups=("4КІ1",))
        writes = len(core.writes)
        ctx, _ = context(core)

        with self.assertRaises(SeedError) as failure:
            COEFFICIENTS.run(ctx)

        self.assertIn("scripts/dev-stack.sh seed", str(failure.exception))
        self.assertEqual(len(core.writes), writes)

    def test_a_coefficient_stored_meanwhile_stops_the_seed_with_409(self):
        core = with_gradebooks()
        original = core._coefficients

        def racing(query, body):
            answer = original(query, body)
            for row in answer["rows"]:
                key = (query["semesterId"], query["specialtyId"], int(query["course"]), row["discipline"]["id"])
                core.coefficients.setdefault(key, {"coefficient": 0.5, "version": 0})
            return answer

        core._coefficients = racing
        ctx, _ = context(core)

        with self.assertRaises(ApiError) as failure:
            COEFFICIENTS.run(ctx)
        self.assertEqual(failure.exception.status, 409)


if __name__ == "__main__":
    unittest.main()
