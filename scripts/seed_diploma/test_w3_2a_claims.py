"""Offline checks of the extra-points step (lane 3-2a) on a small in-memory core: python -m unittest discover -s
scripts/seed_diploma."""
from __future__ import annotations

import sys
import unittest
import uuid
from datetime import date
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import framework  # noqa: E402
from client import ApiError  # noqa: E402
from framework import Context  # noqa: E402

STEPS = {step.name: step for step in framework.load_steps()}
CLAIMS = STEPS["w3_2a_claims"]
TODAY = date(2026, 11, 20)


class FakeRatingCore:
    """The endpoints the step calls, with the core's rules that matter to it (versions, If-Match, ownership)."""

    def __init__(self, today: date = TODAY, types: list | None = None):
        self.today = today
        self.version = 0 if types is None else 1
        self.types = types or []
        self.claims: dict[str, dict] = {}
        self.writes: list[str] = []

    # admin client
    def get(self, path: str):
        if path == "/api/public/meta":
            return {"today": self.today.isoformat()}
        if path == "/api/admin/semesters":
            return [{"id": "s1", "name": "I семестр 2026/2027", "startsOn": "2026-09-01", "endsOn": "2026-12-30",
                     "active": True}]
        if path == "/api/admin/rating/extra-types":
            return {"version": self.version, "claimWindowDays": 14, "types": self.types}
        raise AssertionError(path)

    def put(self, path: str, body):
        assert path == "/api/admin/rating/extra-types"
        assert body["version"] == self.version, "stale catalogue version"
        self.writes.append(path)
        self.version += 1
        types = []
        for item in body["types"]:
            types.append({"id": item.get("id") or str(uuid.uuid4()), "name": item["name"],
                          "points": item["points"], "evidenceRequired": item.get("evidenceRequired", True),
                          "active": item.get("active", True)})
        self.types = types
        return self.get(path)

    def post_if_match(self, path: str, version: int, body: dict):
        claim_id = path.split("/")[-2]
        claim = self.claims[claim_id]
        assert path.endswith("/approve") and claim["version"] == version and claim["status"] == "SUBMITTED"
        self.writes.append(path)
        claim.update(status="APPROVED", version=version + 1, decisionNote=body["note"])
        return dict(claim)

    def account(self, key: str) -> "Student":
        return Student(self, key)


class Student:
    def __init__(self, core: FakeRatingCore, key: str):
        self.core = core
        self.key = key

    def get(self, path: str):
        assert path == "/api/student/me/rating/claims"
        return {"items": [dict(c) for c in self.core.claims.values() if c["owner"] == self.key]}

    def call(self, method: str, path: str, *, raw: bytes, content_type: str):
        assert method == "POST" and path == "/api/student/me/rating/claims"
        assert content_type.startswith("multipart/form-data; boundary=")
        text = raw.decode("latin-1")
        fields = {}
        for name in ("typeId", "title", "achievedOn"):
            marker = f'name="{name}"\r\n\r\n'
            start = text.index(marker) + len(marker)
            fields[name] = raw[start:].split(b"\r\n", 1)[0].decode("utf-8") if name == "title" else \
                text[start:text.index("\r\n", start)]
        kind = next(t for t in self.core.types if t["id"] == fields["typeId"] and t["active"])
        has_file = 'name="evidence"' in text
        assert has_file or not kind["evidenceRequired"], "evidence required"
        assert date.fromisoformat(fields["achievedOn"]) <= self.core.today
        if has_file:
            assert "%PDF-" in text
        claim_id = str(uuid.uuid4())
        self.core.writes.append(path)
        self.core.claims[claim_id] = {"id": claim_id, "owner": self.key, "title": fields["title"],
                                      "status": "SUBMITTED", "version": 0, "points": kind["points"],
                                      "evidence": {"contentType": "application/pdf"} if has_file else None}
        return dict(self.core.claims[claim_id])


def context(core: FakeRatingCore) -> tuple[Context, list[str]]:
    lines: list[str] = []
    return Context(admin=core, account=core.account, log=lines.append), lines


class ExtraPointsStepTest(unittest.TestCase):

    def test_types_a_pending_claim_with_a_pdf_and_an_approved_claim_once(self):
        core = FakeRatingCore()
        ctx, lines = context(core)

        CLAIMS.run(ctx)

        self.assertEqual(len([t for t in core.types if t["active"]]), 4)
        by_owner = {c["owner"]: c for c in core.claims.values()}
        self.assertEqual(by_owner["STUDENT1"]["status"], "SUBMITTED")
        self.assertEqual(by_owner["STUDENT1"]["evidence"]["contentType"], "application/pdf")
        self.assertEqual(by_owner["STUDENT1"]["title"], CLAIMS.module.SUBMITTED_TITLE)
        self.assertEqual(by_owner["STUDENT2"]["status"], "APPROVED")
        self.assertIsNone(by_owner["STUDENT2"]["evidence"])
        self.assertTrue(all("демо" in c["title"] for c in core.claims.values()))
        self.assertIn("APPROVED", lines[-1])

        writes = len(core.writes)
        CLAIMS.run(ctx)
        self.assertEqual(len(core.writes), writes)
        self.assertEqual(len(core.claims), 2)

    def test_a_catalogue_an_admin_filled_is_kept(self):
        own = [{"id": "t1", "name": "Олімпіада", "points": 4, "evidenceRequired": True, "active": True},
               {"id": "t2", "name": "Допомога", "points": 1, "evidenceRequired": False, "active": True}]
        core = FakeRatingCore(types=own)
        ctx, _ = context(core)

        CLAIMS.run(ctx)

        self.assertEqual([t["name"] for t in core.types], ["Олімпіада", "Допомога"])
        self.assertNotIn("/api/admin/rating/extra-types", core.writes)
        self.assertEqual(len(core.claims), 2)

    def test_a_core_without_the_catalogue_is_reported_and_left_alone(self):
        core = FakeRatingCore()
        real_get = core.get

        def without_catalogue(path: str):
            if path == "/api/admin/rating/extra-types":
                raise ApiError("GET", path, 404, "{}")
            return real_get(path)

        core.get = without_catalogue
        ctx, lines = context(core)

        CLAIMS.run(ctx)

        self.assertEqual(core.writes, [])
        self.assertIn("крок пропущено", lines[-1])

    def test_dates_stay_inside_the_semester_and_not_in_the_future(self):
        achieved_on = CLAIMS.module.achieved_on
        self.assertEqual(achieved_on(date(2026, 9, 1), TODAY, 30), date(2026, 10, 1))
        self.assertEqual(achieved_on(date(2026, 9, 1), date(2026, 9, 10), 30), date(2026, 9, 10))


if __name__ == "__main__":
    unittest.main()
