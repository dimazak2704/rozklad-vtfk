"""Wave 3, lane 3-1a: one closed statement of 4КІ1 with three academic debts, one of them liquidated (J-03, J-04).

ROADMAP asks for «4КІ1 closed with three debts». Memberships cannot be back-dated, so there is no earlier semester to
close: the step closes one finished-looking discipline of 4КІ1 in the active semester instead and leaves the rest of
the group's journal open.

- Gradebook: the first 4КІ1 gradebook (by discipline short name) that neither demo teacher (Кренцін, Непийвода)
  teaches, an exam discipline before a credit one, so the demo teachers' own grids stay writable. A 4КІ1 gradebook
  that is already closed is taken as it is. When the load has no control forms at all (the stand's imported load),
  the first such gradebook gets an exam on its own final formula (``PUT …/final-formula``, admin with a reason).
- Finals: the debtors ``4КІ1/02`` (``student2``), ``4КІ1/03`` and ``4КІ1/04`` get an unsatisfactory final (an
  unsatisfactory exam grade and, unless the final already fails, a hand-set final with a reason). Everyone else
  gets a satisfactory exam grade where it is missing; a final still missing or failing then is hand-set with a reason.
  Cells someone entered are never overwritten (``baseVersion: null``).
- Close: by the admin with the reason «демо-дані», warnings confirmed. Core opens the three debts.
- Retake: the debt of ``4КІ1/03`` (not ``student2``, whose cabinet shows an open debt) is liquidated by a retake
  on the stand date.
"""
from __future__ import annotations

import uuid

import client
import names
from framework import Context, SeedError

AFTER = ("w0b_7_students", "w0b_7_journal", "w1_1a_control_periods")

GROUP = "4КІ1"
DEMO_TEACHERS = ("Кренцін", "Непийвода")
DEBTORS = ("4КІ1/02", "4КІ1/03", "4КІ1/04")
LIQUIDATED = "4КІ1/03"
REASON = "демо-дані"
FAIL_REASON = "Не склав семестровий контроль (демо-дані)"
PASS_REASON = "Підсумкову погоджено з викладачем (демо-дані)"
# (unsatisfactory, satisfactory) grades of each scale
GRADES = {"FIVE": (2, 4), "TWELVE": (3, 9), "HUNDRED": (40, 80)}
CONTROL_ORDER = {"EXAM": 0, "CREDIT": 1, "NONE": 2}


def taught_by_demo_teacher(summary: dict) -> bool:
    return any(teacher.get("shortName", "").startswith(DEMO_TEACHERS) for teacher in summary.get("teachers") or [])


def pick_gradebook(ctx: Context, summaries: list[dict]) -> tuple[str, dict]:
    """(gradebook id, its finals): an already closed 4КІ1 gradebook, or the best open candidate."""
    finals = {summary["id"]: ctx.admin.get(f"/api/me/journal/gradebooks/{summary['id']}/finals")
              for summary in summaries}
    closed = [book for book, read in finals.items() if read["state"]["closed"]]
    if closed:
        return closed[0], finals[closed[0]]
    others = sorted((summary for summary in summaries if not taught_by_demo_teacher(summary)),
                    key=lambda summary: summary["discipline"]["shortName"])
    if not others:
        raise SeedError(f"У групі {GROUP} немає журналу, який веде не Кренцін і не Непийвода: перевірте "
                        "навантаження (scripts/dev-stack.sh seed).")
    candidates = [summary for summary in others if finals[summary["id"]]["state"]["control"] != "NONE"]
    if candidates:
        candidates.sort(key=lambda summary: (CONTROL_ORDER[finals[summary["id"]]["state"]["control"]],
                                             summary["discipline"]["shortName"]))
        return candidates[0]["id"], finals[candidates[0]["id"]]
    # the imported load carries no control forms: the gradebook's own formula sets the exam, as a teacher would
    book = others[0]["id"]
    formula = ctx.admin.get(f"/api/me/journal/gradebooks/{book}/final-formula")
    ctx.admin.put(f"/api/me/journal/gradebooks/{book}/final-formula",
                  {"preset": formula["preset"], "kpWeights": formula["kpWeights"],
                   "examWeight": formula["examWeight"], "rounding": formula["rounding"], "controlForm": "EXAM",
                   "version": formula["version"], "reason": REASON})
    ctx.log(f"  у навантаженні немає форм контролю: журналу {others[0]['discipline']['shortName']} задано іспит")
    return book, ctx.admin.get(f"/api/me/journal/gradebooks/{book}/finals")


def op(column: str, student: str, grade: int, reason: str | None = None) -> dict:
    item = {"opId": str(uuid.uuid4()), "columnId": column, "studentId": student, "grade": grade,
            "baseVersion": None}
    if reason:
        item["overrideReason"] = reason
    return item


def batch(ctx: Context, book: str, ops: list[dict]) -> int:
    """Writes the ops; the number applied (a cell someone entered stays: its op conflicts)."""
    if not ops:
        return 0
    result = ctx.admin.post(f"/api/me/journal/gradebooks/{book}/entries/batch",
                            {"atomic": False, "source": "GRID", "reason": REASON, "ops": ops})
    return sum(1 for item in result["results"] if item["status"] == "APPLIED")


def by_student(finals: dict) -> dict[str, dict]:
    return {item["studentId"]: item for item in finals["finals"]}


def fails(final: dict | None) -> bool:
    return final is not None and final["status"] != "INCOMPLETE" and final.get("passed") is False


def passes(final: dict | None) -> bool:
    return final is not None and final["status"] != "INCOMPLETE" and final.get("passed") is True


def prepare(ctx: Context, book: str, finals: dict, debtors: set[str]) -> dict:
    """Writes what the close needs (exam grades, then hand-set finals) and returns the finals read again."""
    state = finals["state"]
    low, high = GRADES.get(state["scale"], GRADES["FIVE"])
    exam = state.get("examColumnId")
    roster = [student["id"] for student in finals["students"]]
    current = by_student(finals)
    exams = []
    if exam:
        for student in roster:
            final = current.get(student)
            debtor = student in debtors
            if (debtor and not fails(final)) or (not debtor and not passes(final)):
                exams.append(op(exam, student, low if debtor else high))
    written = batch(ctx, book, exams)
    if written:
        finals = ctx.admin.get(f"/api/me/journal/gradebooks/{book}/finals")
        current = by_student(finals)
    hand_set = []
    for student in roster:
        final = current.get(student)
        if student in debtors and not fails(final):
            hand_set.append(op(state["finalColumnId"], student, low, FAIL_REASON))
        elif student not in debtors and not passes(final):
            hand_set.append(op(state["finalColumnId"], student, high, PASS_REASON))
    written += batch(ctx, book, hand_set)
    ctx.log(f"  записано оцінок: {written}")
    return ctx.admin.get(f"/api/me/journal/gradebooks/{book}/finals") if hand_set else finals


def close(ctx: Context, book: str, finals: dict) -> dict:
    result = ctx.admin.post(f"/api/me/journal/gradebooks/{book}/close",
                            {"version": finals["state"]["version"], "confirmWarnings": True, "reason": REASON})
    ctx.log(f"  відомість закрито, відкрито боргів: {result['debtsOpened']}")
    return ctx.admin.get(f"/api/me/journal/gradebooks/{book}/finals")


def liquidate(ctx: Context, book: str, finals: dict, student: str) -> bool:
    """Retakes the student's open debt with a satisfactory grade; whether it wrote."""
    debt = (by_student(finals).get(student) or {}).get("debt")
    if debt is None:
        raise SeedError(f"У {LIQUIDATED} немає боргу після закриття: перевірте підсумкові журналу.")
    if debt["status"] != "OPEN":
        return False
    _, high = GRADES.get(finals["state"]["scale"], GRADES["FIVE"])
    ctx.admin.post(f"/api/me/journal/gradebooks/{book}/debts/{debt['id']}/retake",
                   {"grade": high, "version": debt["version"], "reason": REASON})
    return True


def run(ctx: Context) -> None:
    semester = ctx.semester()
    groups = {group["code"]: group["id"] for group in ctx.admin.get("/api/public/groups")}
    if GROUP not in groups:
        raise SeedError(f"Немає групи {GROUP}: спершу scripts/dev-stack.sh seed.")
    students = {student.get("recordBookNo"): student["id"]
                for student in client.all_pages(ctx.admin, f"/api/admin/students?q={names.DEMO_EMAIL_DOMAIN}")}
    missing = [book for book in DEBTORS if book not in students]
    if missing:
        raise SeedError(f"Немає демо-студентів {missing}: спершу крок w0b_7_students.")
    summaries = ctx.admin.get(f"/api/admin/journal/gradebooks?semesterId={semester['id']}&groupId={groups[GROUP]}")
    if not summaries:
        raise SeedError(f"Журналів {GROUP} немає: спершу scripts/dev-stack.sh seed-diploma w0b_7_journal.")
    book, finals = pick_gradebook(ctx, summaries)
    discipline = next(s["discipline"]["shortName"] for s in summaries if s["id"] == book)
    ctx.log(f"  журнал {GROUP} × {discipline} ({finals['state']['control']})")
    debtors = {students[record] for record in DEBTORS}
    if not finals["state"]["closed"]:
        finals = close(ctx, book, prepare(ctx, book, finals, debtors))
    else:
        ctx.log("  відомість уже закрита, не змінюю")
    if liquidate(ctx, book, finals, students[LIQUIDATED]):
        ctx.log(f"  борг {LIQUIDATED} ліквідовано перескладанням")
    state = ctx.admin.get(f"/api/me/journal/gradebooks/{book}/finals")["state"]
    ctx.log(f"closed semester 3-1a: ok (боргів відкрито {state['openDebts']}, ліквідовано {state['liquidatedDebts']})")
