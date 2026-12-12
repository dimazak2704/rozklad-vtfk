"""The topic plan endpoints of core (lane 2-1a, J-02) for the in-memory ``fake_core.FakeCore``.

Kept as core does what the seed relies on: program topics per discipline replaced as a whole by the import; the
gradebook plan with its ``version`` (stale → 409) and the reason required for ADMIN; the program copy (empty program
→ 422); suggestions of held ACTIVE pairs without a topic in pair order, a topic of ``h`` hours taking ``ceil(h / 2)``
pairs (kinds are not matched here); the accept up to a date writing logs with ``planItemId``.
"""
from __future__ import annotations

import uuid
from datetime import date

HOURS_PER_PAIR = 2


class FakeTopics:
    """Mixed into ``FakeCore``: needs ``gradebooks``, ``discipline_ids``, ``_fail`` and ``_column_anywhere``."""

    def _topic_state(self) -> tuple[dict, dict, dict]:
        if not hasattr(self, "program_topics"):
            self.program_topics: dict[str, list[dict]] = {}   # discipline id -> topics
            self.topic_plans: dict[str, list[dict]] = {}      # gradebook id -> topics
            self.topic_plan_versions: dict[str, int] = {}     # gradebook id -> version
        return self.program_topics, self.topic_plans, self.topic_plan_versions

    def _topic_routes(self, uid: str):
        return (
            (("POST", f"/api/admin/import/journal/disciplines/{uid}/topic-plan"), self._import_program_topics),
            (("GET", f"/api/me/journal/gradebooks/{uid}/topic-plan"), self._topic_plan),
            (("POST", f"/api/me/journal/gradebooks/{uid}/topic-plan/import-program"), self._copy_program),
            (("GET", f"/api/me/journal/gradebooks/{uid}/topic-suggestions"), self._topic_suggestions),
            (("POST", f"/api/me/journal/gradebooks/{uid}/topic-suggestions/accept"), self._accept_topics),
        )

    def _topic_gradebook(self, gradebook_id: str) -> dict:
        return self.gradebooks.get(gradebook_id) or self._fail(404)

    def _import_program_topics(self, discipline_id, query, body):
        if discipline_id not in self.discipline_ids.values():
            self._fail(404)
        topics = body.get("topics") or self._fail(400)
        programs, _, _ = self._topic_state()
        if query.get("dryRun") != "true":
            programs[discipline_id] = [dict(topic, id=str(uuid.uuid4())) for topic in topics]
        return {"disciplineId": discipline_id, "applied": query.get("dryRun") != "true", "topics": len(topics),
                "hours": sum(topic["hours"] for topic in topics)}

    def _topic_plan(self, gradebook_id, query, body):
        gradebook = self._topic_gradebook(gradebook_id)
        programs, plans, versions = self._topic_state()
        program = programs.get(self.discipline_ids[gradebook["discipline"]])
        return {"gradebookId": gradebook_id, "version": versions.get(gradebook_id, 0), "editable": True,
                "items": [dict(item) for item in plans.get(gradebook_id, [])],
                "program": {"topics": len(program), "hours": sum(t["hours"] for t in program)} if program else None}

    def _check_plan_write(self, gradebook_id: str, body: dict) -> None:
        _, _, versions = self._topic_state()
        if not (body.get("reason") or "").strip():
            self._fail(400, "REASON_REQUIRED")
        if body.get("version") != versions.get(gradebook_id, 0):
            self._fail(409, "stale-data")

    def _copy_program(self, gradebook_id, query, body):
        gradebook = self._topic_gradebook(gradebook_id)
        programs, plans, versions = self._topic_state()
        self._check_plan_write(gradebook_id, body)
        program = programs.get(self.discipline_ids[gradebook["discipline"]]) or self._fail(422,
                                                                                       "PROGRAM_TOPICS_MISSING")
        rows = [{"line": 0, "section": t.get("section"), "title": t["title"], "kind": t["kind"], "hours": t["hours"]}
                for t in program]
        if query.get("dryRun", "true") == "true":
            return {"applied": False, "mode": "REPLACE", "rows": rows, "warnings": [], "plan": None}
        plans[gradebook_id] = [dict(row, id=str(uuid.uuid4()), position=index, source="PROGRAM")
                               for index, row in enumerate(rows)]
        versions[gradebook_id] = versions.get(gradebook_id, 0) + 1
        return {"applied": True, "mode": "REPLACE", "rows": rows, "warnings": [],
                "plan": self._topic_plan(gradebook_id, {}, None)}

    def _suggest(self, gradebook: dict, plan: list[dict]) -> list[dict]:
        covered: dict[str, int] = {}
        for item in gradebook["log"].values():
            if item.get("planItemId") and item.get("topic"):
                covered[item["planItemId"]] = covered.get(item["planItemId"], 0) + 1
        suggestions = []
        pairs = sorted((c for c in gradebook["columns"] if c["kind"] == "LESSON" and c["state"] == "ACTIVE"),
                       key=lambda c: (c["date"], c.get("pair") or 0, c.get("subgroupNumber") or 0))
        for column in pairs:
            logged = gradebook["log"].get(column["id"])
            if logged and logged.get("topic"):
                continue
            for item in plan:
                parts = max(1, -(-item["hours"] // HOURS_PER_PAIR))
                done = covered.get(item["id"], 0)
                if done < parts:
                    covered[item["id"]] = done + 1
                    topic = item["title"] + (f" (ч. {done + 1}/{parts})" if parts > 1 else "")
                    suggestions.append({"columnId": column["id"], "date": column["date"], "planItemId": item["id"],
                                        "part": done + 1, "parts": parts, "topic": topic})
                    break
        return suggestions

    def _topic_suggestions(self, gradebook_id, query, body):
        gradebook = self._topic_gradebook(gradebook_id)
        _, plans, versions = self._topic_state()
        return {"gradebookId": gradebook_id, "planVersion": versions.get(gradebook_id, 0),
                "suggestions": self._suggest(gradebook, plans.get(gradebook_id, []))}

    def _accept_topics(self, gradebook_id, query, body):
        gradebook = self._topic_gradebook(gradebook_id)
        _, plans, _ = self._topic_state()
        self._check_plan_write(gradebook_id, body)
        if not body.get("columnIds") and not body.get("until"):
            self._fail(400)
        until = date.fromisoformat(body["until"]) if body.get("until") else None
        chosen = set(body.get("columnIds") or [])
        logs = []
        for suggestion in self._suggest(gradebook, plans.get(gradebook_id, [])):
            if (chosen and suggestion["columnId"] not in chosen) or (
                    until and date.fromisoformat(suggestion["date"]) > until):
                continue
            current = gradebook["log"].get(suggestion["columnId"])
            item = {"columnId": suggestion["columnId"], "topic": suggestion["topic"],
                    "planItemId": suggestion["planItemId"],
                    "version": 0 if current is None else current["version"] + 1}
            gradebook["log"][suggestion["columnId"]] = item
            logs.append(dict(item))
        return {"accepted": len(logs), "logs": logs, "revision": 0}
