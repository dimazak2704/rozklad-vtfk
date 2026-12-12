"""Two curator excuses (довідки) in 4КІ1 for the demo (lane 1-5a, C-03).

The at-risk students ``4КІ1/02`` (``student2``) and ``4КІ1/03`` get one excuse each early in the semester: a medical
one for three school days and a family one for two, so «Моя група» shows excused hours next to unexcused ones. The
curator's own endpoint is called as the admin (ADMIN opens every group). An excuse that already exists with the same
dates is kept; one that overlaps an excuse someone entered meanwhile is skipped, never overwritten.
"""
from __future__ import annotations

from datetime import date, timedelta

import client
import names
from framework import Context, SeedError

AFTER = ("w0b_7_students", "w0b_7_journal")

GROUP = "4КІ1"
# (record book, school days after the semester start, length in school days, reason, note)
PLAN = (
    ("4КІ1/02", 14, 3, "MEDICAL", "Медична довідка (демо-дані)"),
    ("4КІ1/03", 35, 2, "FAMILY", "Заява батьків (демо-дані)"),
)


def school_day(start: date, offset: int) -> date:
    """The ``offset``-th weekday on or after ``start`` (0 = the first weekday)."""
    day = start
    while day.weekday() >= 5:
        day += timedelta(days=1)
    for _ in range(offset):
        day += timedelta(days=1)
        while day.weekday() >= 5:
            day += timedelta(days=1)
    return day


def planned(start: date) -> list[tuple[str, date, date, str, str]]:
    rows = []
    for book, offset, length, reason, note in PLAN:
        first = school_day(start, offset)
        rows.append((book, first, school_day(first, length - 1), reason, note))
    return rows


def run(ctx: Context) -> None:
    semester = ctx.semester()
    today = ctx.today()
    groups = {group["code"]: group["id"] for group in ctx.admin.get("/api/public/groups")}
    if GROUP not in groups:
        raise SeedError(f"Немає групи {GROUP}: спершу scripts/dev-stack.sh seed.")
    students = {student.get("recordBookNo"): student["id"]
                for student in client.all_pages(ctx.admin, f"/api/admin/students?q={names.DEMO_EMAIL_DOMAIN}")}
    path = f"/api/me/curator/groups/{groups[GROUP]}/excuses"
    existing = ctx.admin.get(f"{path}?semesterId={semester['id']}").get("items", [])
    written = 0
    for book, first, last, reason, note in planned(ctx.semester_start()):
        student = students.get(book)
        if student is None:
            raise SeedError(f"Немає демо-студента {book}: спершу крок w0b_7_students.")
        if last > today:
            ctx.log(f"Довідки: {book} — дати {first}…{last} ще не настали, пропущено.")
            continue
        own = [item for item in existing if item["student"]["id"] == student]
        if any(item["from"] == first.isoformat() and item["to"] == last.isoformat() for item in own):
            continue
        if any(date.fromisoformat(item["from"]) <= last and date.fromisoformat(item["to"]) >= first for item in own):
            ctx.log(f"Довідки: {book} уже має іншу довідку на ці дні, не змінюю.")
            continue
        ctx.admin.post(path, {"studentId": student, "from": first.isoformat(), "to": last.isoformat(),
                              "reason": reason, "note": note})
        written += 1
    ctx.log(f"Довідки: додано {written} у {GROUP}." if written else "Довідки: уже на місці.")
