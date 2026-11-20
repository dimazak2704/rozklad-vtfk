"""A semester of journal entries for the demo students (lane 0b-7), written by the admin through the batch API.

Every gradebook of the demo groups gets, in each held pair (an active LESSON column the admin may write, up to
the stand date): «н» for a student who skipped the pair or the whole day, «в» for a late one, grades 1..5 around
the student's own level (the at-risk ones get many «н» and 2s). Only demo students are written, only empty cells
(``baseVersion: null``: a cell someone filled meanwhile is a conflict, never overwritten), with the audited reason
«демо-дані». Op ids are derived from gradebook, column and student, so a repeated op is a server-side DUPLICATE.
"""
from __future__ import annotations

import hashlib
import math
import uuid
from datetime import date

import client
import names
import roster
from framework import Context, SeedError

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


def _uniforms(key: str) -> list[float]:
    """Eight deterministic numbers in [0, 1) from a key (a hash, not ``random.Random(str)``: a semester has tens of
    thousands of cells and seeding a generator per cell is slow)."""
    digest = hashlib.blake2b(f"{roster.SEED}:{key}".encode("utf-8"), digest_size=64).digest()
    return [int.from_bytes(digest[i:i + 8], "big") / 2 ** 64 for i in range(0, 64, 8)]


def cell(plan: roster.StudentPlan, column: dict) -> dict | None:
    """The planned value of one cell (``grade``/``markCode``), or ``None`` for an empty cell. Pure: the same
    student and pair always give the same answer; a skipped day is the same day in every discipline."""
    habits = plan.habits
    if _uniforms(f"{plan.record_book_no}:{column['date']}")[0] < habits.skip_day:
        return {"markCode": ABSENT}
    skip, late, graded, u1, u2, *_ = _uniforms(
        f"{plan.record_book_no}:{column['date']}:{column.get('pair')}:{column['id']}")
    if skip < habits.skip_pair:
        return {"markCode": ABSENT}
    value: dict = {}
    if late < habits.late:
        value["markCode"] = LATE
    kind = (column.get("lesson") or {}).get("lessonKind")
    if graded < GRADE_CHANCE.get(kind, DEFAULT_GRADE_CHANCE):
        normal = math.sqrt(-2.0 * math.log(1.0 - u1)) * math.cos(2.0 * math.pi * u2)   # Box-Muller
        grade = round(habits.grade_mean + habits.grade_spread * normal)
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


def gradebooks_of(ctx: Context, group_id: str) -> list[dict]:
    return ctx.admin.get(f"/api/admin/journal/gradebooks?semesterId={ctx.semester()['id']}&groupId={group_id}")


def ensure_gradebooks(ctx: Context, group_ids: dict[str, str]) -> dict[str, list[dict]]:
    """The gradebooks of every demo group; when a group has none yet, the admin creates the semester's gradebooks
    (idempotent on the server: it adds the missing ones and syncs their columns with the timetable)."""
    found = {code: gradebooks_of(ctx, group_id) for code, group_id in group_ids.items()}
    if all(found.values()):
        return found
    created = ctx.admin.post(f"/api/admin/journal/semesters/{ctx.semester()['id']}/gradebooks")
    ctx.log(f"  gradebooks of the semester: {created.get('gradebooks')}")
    found = {code: gradebooks_of(ctx, group_id) for code, group_id in group_ids.items()}
    empty = [code for code, summaries in found.items() if not summaries]
    if empty:
        raise SeedError(f"{', '.join(empty)}: немає журналів у семестрі (немає опублікованих пар?).")
    return found


def demo_plans(admin) -> dict[str, roster.StudentPlan]:
    """The plans of the demo students on the server by student id, matched as the students step matches them:
    by record book number, then by e-mail."""
    plans_by_book = roster.by_record_book()
    plans_by_email = {plan.email.lower(): plan for plan in plans_by_book.values()}
    plans: dict[str, roster.StudentPlan] = {}
    for student in client.all_pages(admin, f"/api/admin/students?q={names.DEMO_EMAIL_DOMAIN}"):
        plan = plans_by_book.get(student.get("recordBookNo") or "")             or plans_by_email.get((student.get("email") or "").lower())
        if plan is not None:
            plans[student["id"]] = plan
    return plans


def run(ctx: Context) -> None:
    ctx.semester()  # fails early outside an active semester
    today = ctx.today()
    plans = demo_plans(ctx.admin)
    if not plans:
        raise SeedError("Немає демо-студентів: спершу крок w0b_7_students.")
    groups = {group["code"]: group["id"] for group in ctx.admin.get("/api/public/groups")}
    missing = [group.code for group in roster.GROUPS if group.code not in groups]
    if missing:
        raise SeedError(f"Немає груп {missing}: спершу scripts/dev-stack.sh seed.")
    gradebooks = ensure_gradebooks(ctx, {group.code: groups[group.code] for group in roster.GROUPS})
    total: dict[str, int] = {}
    for group in roster.GROUPS:
        summaries = gradebooks[group.code]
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
