"""A semester of journal entries for the demo students (lane 0b-7), written by the admin through the batch API.

Every gradebook of the demo groups gets, in each held pair (an active LESSON column the admin may write, up to
the stand date): «н» for a student who skipped the pair or the whole day, «в» for a late one, grades 1..5 around
the student's own level (the at-risk ones get many «н» and 2s). Only demo students are written, only empty cells
(``baseVersion: null``: a cell someone filled meanwhile is a conflict, never overwritten), with the audited reason
«демо-дані». Op ids are derived from gradebook, column and student, so a repeated op is a server-side DUPLICATE.
"""
from __future__ import annotations

import random
import uuid
from datetime import date

import client
import roster
from run import Context, SeedError

AFTER = ("w0b_7_students",)

REASON = "демо-дані"
ABSENT = "н"
LATE = "в"
GRADE_MIN, GRADE_MAX = 1, 5
BATCH_SIZE = 500
OP_NAMESPACE = uuid.UUID("5e7d0b07-0000-4000-8000-000000000000")

# How often a present student gets a grade in a pair of this kind.
GRADE_CHANCE = {"LECTURE": 0.25, "PRACTICE": 0.5, "LAB": 0.5, "SEMINAR": 0.5, "MIXED": 0.35}
DEFAULT_GRADE_CHANCE = 0.35


def _covers(period: dict, day: date, start_key: str, end_key: str) -> bool:
    start = period.get(start_key)
    end = period.get(end_key)
    return (start is None or date.fromisoformat(start) <= day) and (end is None or day <= date.fromisoformat(end))


def in_column(row: dict, column: dict) -> bool:
    """The student belongs to the column on its date: a member then and, for a subgroup column, in that subgroup."""
    day = date.fromisoformat(column["date"])
    if not any(_covers(span, day, "from", "to") for span in row.get("memberships") or []):
        return False
    if not column.get("subgroupNumber"):
        return True
    return any(period["number"] == column["subgroupNumber"] and _covers(period, day, "validFrom", "validTo")
               for period in row.get("subgroups") or [])


def writable_lessons(gradebook: dict, today: date) -> list[dict]:
    return [column for column in gradebook["columns"]
            if column["kind"] == "LESSON" and column["state"] == "ACTIVE" and column.get("writable")
            and date.fromisoformat(column["date"]) <= today]


def cell(plan: roster.StudentPlan, column: dict) -> dict | None:
    """The planned value of one cell (``grade``/``markCode``), or ``None`` for an empty cell. Pure: the same
    student and pair always give the same answer; a skipped day is the same day in every discipline."""
    habits = plan.habits
    day_rng = random.Random(f"{roster.SEED}:{plan.record_book_no}:{column['date']}")
    if day_rng.random() < habits.skip_day:
        return {"markCode": ABSENT}
    rng = random.Random(f"{roster.SEED}:{plan.record_book_no}:{column['date']}:{column.get('pair')}:{column['id']}")
    if rng.random() < habits.skip_pair:
        return {"markCode": ABSENT}
    value: dict = {}
    if rng.random() < habits.late:
        value["markCode"] = LATE
    kind = (column.get("lesson") or {}).get("lessonKind")
    if rng.random() < GRADE_CHANCE.get(kind, DEFAULT_GRADE_CHANCE):
        grade = round(rng.gauss(habits.grade_mean, habits.grade_spread))
        value["grade"] = max(GRADE_MIN, min(GRADE_MAX, grade))
    return value or None


def plan_ops(gradebook: dict, plans: dict[str, roster.StudentPlan], today: date) -> list[dict]:
    """Ops for the empty cells of the demo students (``plans`` by student id) in the held, writable pairs."""
    gradebook_id = gradebook["gradebook"]["id"]
    filled = {(entry["columnId"], entry["studentId"]) for entry in gradebook["entries"]}
    columns = writable_lessons(gradebook, today)
    ops = []
    for row in gradebook["students"]:
        student_id = row["student"]["id"]
        plan = plans.get(student_id)
        if plan is None:
            continue
        for column in columns:
            if (column["id"], student_id) in filled or not in_column(row, column):
                continue
            value = cell(plan, column)
            if value is None:
                continue
            op_id = uuid.uuid5(OP_NAMESPACE, f"{gradebook_id}:{column['id']}:{student_id}")
            ops.append({"opId": str(op_id), "columnId": column["id"], "studentId": student_id,
                        "baseVersion": None, **value})
    return ops


def send(ctx: Context, gradebook_id: str, ops: list[dict]) -> dict[str, int]:
    """The ops in batches of ``BATCH_SIZE`` (non-atomic: each op on its own); counts by result status."""
    counts: dict[str, int] = {}
    problems: list[str] = []
    for start in range(0, len(ops), BATCH_SIZE):
        chunk = ops[start:start + BATCH_SIZE]
        answer = ctx.admin.post(f"/api/me/journal/gradebooks/{gradebook_id}/entries/batch",
                                {"atomic": False, "source": "GRID", "reason": REASON, "ops": chunk})
        for result in answer["results"]:
            counts[result["status"]] = counts.get(result["status"], 0) + 1
            if result["status"] in ("REJECTED", "CONFLICT"):
                problem = result.get("problem") or {}
                problems.append(f"{result['status']} {problem.get('code', '')}".strip())
    if problems:
        summary = ", ".join(f"{text} ×{problems.count(text)}" for text in sorted(set(problems)))
        raise SeedError(f"gradebook {gradebook_id}: not written: {summary}")
    return counts


def ensure_gradebooks(ctx: Context) -> None:
    created = ctx.admin.post(f"/api/admin/journal/semesters/{ctx.semester()['id']}/gradebooks")
    ctx.log(f"  gradebooks of the semester: {created.get('gradebooks')}")


def run(ctx: Context) -> None:
    semester = ctx.semester()
    today = ctx.today()
    plans_by_book = roster.by_record_book()
    plans: dict[str, roster.StudentPlan] = {}
    for student in client.all_pages(ctx.admin, "/api/admin/students?q=demo.rozklad.local"):
        plan = plans_by_book.get(student.get("recordBookNo") or "")
        if plan is not None:
            plans[student["id"]] = plan
    if not plans:
        raise SeedError("Немає демо-студентів: спершу крок w0b_7_students.")
    ensure_gradebooks(ctx)
    groups = {group["code"]: group["id"] for group in ctx.admin.get("/api/public/groups")}
    total: dict[str, int] = {}
    for group in roster.GROUPS:
        summaries = ctx.admin.get(
            f"/api/admin/journal/gradebooks?semesterId={semester['id']}&groupId={groups[group.code]}")
        if not summaries:
            raise SeedError(f"{group.code}: немає журналів у семестрі (немає опублікованих пар?).")
        written = 0
        for summary in summaries:
            gradebook = ctx.admin.get(f"/api/me/journal/gradebooks/{summary['id']}")
            ops = plan_ops(gradebook, plans, today)
            if not ops:
                continue
            counts = send(ctx, summary["id"], ops)
            written += counts.get("APPLIED", 0)
            for status, count in counts.items():
                total[status] = total.get(status, 0) + count
        ctx.log(f"  {group.code}: {len(summaries)} gradebooks, {written} cells written")
    ctx.log(f"journal: ok ({', '.join(f'{k} {v}' for k, v in sorted(total.items())) or 'nothing to write'})")
