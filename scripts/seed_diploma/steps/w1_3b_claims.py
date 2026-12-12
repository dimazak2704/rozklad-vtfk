"""One open claim code for a demo student without an account (lane 1-3b, DEC-21/DEC-34).

The admin's «Код доступу» page then shows a student with a valid code, and the demo of the first student sign-in
(``/claim`` → «Це ви?» → Google) has a student who is not linked yet. The student is the first one of 4КІ1 in the
roster plan who has no demo account and stays enrolled.

The code itself is not written to the log: core returns it once and keeps only its hash. For the walk-through the
admin opens ``/admin/students/<id>/claim`` and presses «Створити новий код», which prints a fresh slip and stops
this one. A second run issues nothing while the student has a valid or a used code.
"""
from __future__ import annotations

import client
import names
import roster
from framework import Context, SeedError

AFTER = ("w0b_7_students",)
GROUP = "4КІ1"


def claim_student() -> roster.StudentPlan:
    """The first 4КІ1 student of the plan without an account who is neither expelled nor on leave."""
    group = next(group for group in roster.GROUPS if group.code == GROUP)
    for plan in roster.plan_group(group):
        if plan.account is None and not plan.expel and not plan.leave:
            return plan
    raise SeedError(f"У плані {GROUP} немає студента без облікового запису: перевірте roster.py.")


def find(ctx: Context, plan: roster.StudentPlan) -> dict:
    for student in client.all_pages(ctx.admin, f"/api/admin/students?q={names.DEMO_EMAIL_DOMAIN}"):
        if student.get("recordBookNo") == plan.record_book_no:
            return student
    raise SeedError(f"Студента {plan.record_book_no} немає: спершу крок w0b_7_students "
                    "(scripts/dev-stack.sh seed-diploma).")


def run(ctx: Context) -> None:
    plan = claim_student()
    student = find(ctx, plan)
    path = f"/api/admin/students/{student['id']}/claim-code"
    claim = ctx.admin.get(path).get("claim") or {}
    if claim.get("state") in ("OPEN", "USED"):
        ctx.log(f"Коди доступу: {plan.name.full_name} ({plan.record_book_no}) уже має код ({claim['state']}).")
        return
    issued = ctx.admin.post(path)
    ctx.log(f"Коди доступу: видано код для {plan.name.full_name} ({plan.record_book_no}), діє до "
            f"{issued['expiresAt']}. Листок: /admin/students/{student['id']}/claim → «Створити новий код».")
