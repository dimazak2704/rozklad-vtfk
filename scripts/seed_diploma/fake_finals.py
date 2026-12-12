"""The finals endpoints of core (lane 3-1a, J-03, J-04) for the in-memory ``fake_core.FakeCore``.

Kept as core does what the closed-semester step relies on: every gradebook has a SEMESTER_FINAL column and, with an
exam in the load, an EXAM column (core dates both on the semester's last day and lets them be written before it; the
fake makes them on first use, dated on the stand date, so the base batch rules let them be written); the final is the
half-up mean of the student's pair grades, with an exam 0,5 × that + 0,5 × the exam grade (no exam grade:
incomplete), a hand-set final wins, a liquidated debt's retake wins over both; the close needs the version, the
admin's reason, no incomplete final and the warnings confirmed, and opens a debt per failing final; a retake needs
the close, the debt's version and the reason, and liquidates the debt with a satisfactory grade.

``FakeFinalsCore`` adds what only the step's own test needs: the teachers of the gradebook list, the lock of a
closed statement on the batch and the reason a hand-set final needs. A gradebook's own control form (``PUT
…/final-formula``) wins over the load's, as in core.
"""
from __future__ import annotations

import uuid
from datetime import date
from decimal import ROUND_HALF_UP, Decimal

# discipline -> (teacher, control form) of the base fake's disciplines
LOAD = {"СТП": ("Кренцін М.Д.", "EXAM"), "НДКС": ("Ганза І.П.", "CREDIT"), "Ін. мова": ("Ганза І.П.", "EXAM")}
SYSTEM = ("SEMESTER_FINAL", "EXAM")


def _half_up(value: Decimal) -> int:
    return int(value.quantize(Decimal(1), rounding=ROUND_HALF_UP))


class FakeFinals:
    """Mixed into ``FakeCore``: needs ``gradebooks``, ``entries``, ``students``, ``semester``, ``today``, ``_fail``."""

    finals_load: dict = LOAD

    def _finals_state(self) -> tuple[dict, list]:
        if not hasattr(self, "debts"):
            self.debts: dict[str, dict] = {}      # debt id -> debt
            self.closes: list[str] = []           # gradebook ids, in close order
        return self.debts, self.closes

    def _finals_routes(self, uid: str):
        return (
            (("GET", f"/api/me/journal/gradebooks/{uid}/finals"), self._finals),
            (("POST", f"/api/me/journal/gradebooks/{uid}/close"), self._close),
            (("GET", f"/api/me/journal/gradebooks/{uid}/final-formula"), self._formula),
            (("PUT", f"/api/me/journal/gradebooks/{uid}/final-formula"), self._put_formula),
            (("POST", f"/api/me/journal/gradebooks/{uid}/debts/{uid}/retake"), self._retake),
        )

    def load_control(self, gradebook: dict) -> str:
        return self.finals_load.get(gradebook["discipline"], ("—", "NONE"))[1]

    def control(self, gradebook: dict) -> str:
        return gradebook.get("controlForm") or self.load_control(gradebook)

    def _formula(self, gradebook_id, query, body):
        gradebook = self.gradebooks.get(gradebook_id) or self._fail(404)
        return {"scope": "GRADEBOOK" if gradebook.get("controlForm") else "COLLEGE", "preset": "KP_AVERAGE",
                "kpWeights": [], "examWeight": 0.5, "rounding": "HALF_UP",
                "controlForm": gradebook.get("controlForm"), "loadControl": self.load_control(gradebook),
                "control": self.control(gradebook), "version": gradebook.get("version", 0)}

    def _put_formula(self, gradebook_id, query, body):
        gradebook = self.gradebooks.get(gradebook_id) or self._fail(404)
        if not (body.get("reason") or "").strip():
            self._fail(400, "REASON_REQUIRED")
        if body.get("version") != gradebook.get("version", 0):
            self._fail(409, "STALE_DATA")
        if self._closed(gradebook):
            self._fail(409, "FINALS_LOCKED")
        gradebook.update(controlForm=body.get("controlForm"), version=gradebook.get("version", 0) + 1)
        return self._formula(gradebook_id, query, body)

    def _system_column(self, gradebook: dict, kind: str) -> dict | None:
        if kind == "EXAM" and self.control(gradebook) != "EXAM":
            return None
        column = next((c for c in gradebook["columns"] if c["kind"] == kind), None)
        if column is None:
            column = {"id": str(uuid.uuid4()), "kind": kind, "state": "ACTIVE", "date": self.today.isoformat(),
                      "pair": None, "subgroupNumber": 0, "lesson": None}
            gradebook["columns"].append(column)
        return column

    def _closed(self, gradebook: dict) -> bool:
        return gradebook.get("closed", False)

    def _roster(self, gradebook: dict) -> list:
        last = date.fromisoformat(self.semester["endsOn"])
        return [s for s in self.students.values()
                if any(span.group_id == gradebook["groupId"] and span.covers(last) for span in s.spans)]

    def _final(self, gradebook_id: str, gradebook: dict, student_id: str) -> dict:
        debts, _ = self._finals_state()
        control = self.control(gradebook)
        debt = next((d for d in debts.values()
                     if d["gradebookId"] == gradebook_id and d["studentId"] == student_id), None)
        item = {"studentId": student_id, "status": "INCOMPLETE", "value": None, "passed": None,
                "debt": None if debt is None else {"id": debt["id"], "status": debt["status"],
                                                   "version": debt["version"]}}
        own = self.entries.get((gradebook_id, self._system_column(gradebook, "SEMESTER_FINAL")["id"], student_id))
        if debt is not None and debt["status"] == "LIQUIDATED":
            value, status = debt["liquidatedGrade"], "RETAKEN"
        elif own is not None and own.get("grade") is not None:
            value, status = own["grade"], "OVERRIDDEN"
        else:
            lessons = {c["id"] for c in gradebook["columns"] if c["kind"] == "LESSON"}
            grades = [entry["grade"] for (book, column, student), entry in self.entries.items()
                      if book == gradebook_id and student == student_id and column in lessons
                      and entry.get("grade") is not None]
            if not grades:
                return item
            semester = Decimal(sum(grades)) / len(grades)
            if control == "EXAM":
                exam = self.entries.get((gradebook_id, self._system_column(gradebook, "EXAM")["id"], student_id))
                if exam is None or exam.get("grade") is None:
                    return item
                semester = semester * Decimal("0.5") + Decimal(exam["grade"]) * Decimal("0.5")
            value, status = _half_up(semester), "COMPUTED"
        item.update(value=value, status=status, passed=None if control == "NONE" else value > 2)
        return item

    def _finals(self, gradebook_id, query, body):
        gradebook = self.gradebooks.get(gradebook_id) or self._fail(404)
        debts, _ = self._finals_state()
        roster = self._roster(gradebook)
        exam = self._system_column(gradebook, "EXAM")
        own = [d for d in debts.values() if d["gradebookId"] == gradebook_id]
        return {"state": {"control": self.control(gradebook), "scale": "FIVE",
                          "finalColumnId": self._system_column(gradebook, "SEMESTER_FINAL")["id"],
                          "examColumnId": exam and exam["id"], "closed": self._closed(gradebook),
                          "version": gradebook.get("version", 0),
                          "openDebts": sum(1 for d in own if d["status"] == "OPEN"),
                          "liquidatedDebts": sum(1 for d in own if d["status"] == "LIQUIDATED")},
                "students": [{"id": s.id, "lastName": s.last_name, "firstName": s.first_name} for s in roster],
                "finals": [self._final(gradebook_id, gradebook, s.id) for s in roster]}

    def _close(self, gradebook_id, query, body):
        gradebook = self.gradebooks.get(gradebook_id) or self._fail(404)
        debts, closes = self._finals_state()
        if not (body.get("reason") or "").strip():
            self._fail(400, "REASON_REQUIRED")
        if body.get("version") != gradebook.get("version", 0):
            self._fail(409, "STALE_DATA")
        if self._closed(gradebook):
            self._fail(409, "GRADEBOOK_ALREADY_CLOSED")
        finals = [self._final(gradebook_id, gradebook, s.id) for s in self._roster(gradebook)]
        if any(item["status"] == "INCOMPLETE" for item in finals):
            self._fail(422, "FINALS_CLOSE_BLOCKED")
        failing = [item for item in finals if item["passed"] is False]
        if failing and not body.get("confirmWarnings"):
            self._fail(422, "FINALS_CLOSE_NEEDS_CONFIRMATION")
        for item in failing:
            debt_id = str(uuid.uuid4())
            debts[debt_id] = {"id": debt_id, "gradebookId": gradebook_id, "studentId": item["studentId"],
                              "status": "OPEN", "gradeAtClose": item["value"], "liquidatedGrade": None,
                              "version": 0}
        gradebook.update(closed=True, version=gradebook.get("version", 0) + 1)
        closes.append(gradebook_id)
        return {"closed": True, "debtsOpened": len(failing), "debtsWithdrawn": 0, "version": gradebook["version"]}

    def _retake(self, gradebook_id, debt_id, query, body):
        gradebook = self.gradebooks.get(gradebook_id) or self._fail(404)
        debts, _ = self._finals_state()
        debt = debts.get(debt_id)
        if debt is None or debt["gradebookId"] != gradebook_id:
            self._fail(404)
        if not (body.get("reason") or "").strip():
            self._fail(400, "REASON_REQUIRED")
        if not self._closed(gradebook):
            self._fail(409, "GRADEBOOK_NOT_CLOSED")
        if body.get("version") != debt["version"]:
            self._fail(409, "STALE_DATA")
        if debt["status"] == "LIQUIDATED":
            self._fail(422, "DEBT_LIQUIDATED")
        if body["grade"] > 2:
            debt.update(status="LIQUIDATED", liquidatedGrade=body["grade"])
        debt["version"] += 1
        return dict(debt)


def finals_core(load: dict | None = None):
    """A ``FakeCore`` with the teachers in the gradebook list, the closed statement's lock and the final's reason."""
    import fake_core

    class FakeFinalsCore(fake_core.FakeCore):
        finals_load = dict(LOAD if load is None else load)

        def _list_gradebooks(self, query, body):
            rows = super()._list_gradebooks(query, body)
            for row in rows:
                teacher = self.finals_load.get(row["discipline"]["shortName"], ("Ганза І.П.", "NONE"))[0]
                row["teachers"] = [{"id": str(uuid.uuid4()), "shortName": teacher, "displayName": teacher}]
            return rows

        def _batch(self, gradebook_id, query, body):
            gradebook = self.gradebooks.get(gradebook_id) or self._fail(404)
            if self._closed(gradebook):
                self._fail(409, "FINALS_LOCKED")
            final = self._system_column(gradebook, "SEMESTER_FINAL")
            if any(op["columnId"] == final["id"] and op.get("grade") is not None
                   and not (op.get("overrideReason") or "").strip() for op in body["ops"]):
                self._fail(422, "FINAL_OVERRIDE_REASON_REQUIRED")
            result = super()._batch(gradebook_id, query, body)
            for op, item in zip(body["ops"], result["results"]):
                if item["status"] == "APPLIED":
                    self.entries[(gradebook_id, op["columnId"], op["studentId"])]["overrideReason"] = \
                        op.get("overrideReason")
            return result

    return FakeFinalsCore()
