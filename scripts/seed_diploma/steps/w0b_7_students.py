"""Demo students of the diploma stand (lane 0b-7): 3 groups, 26–30 generated students each.

For each group of ``roster.GROUPS``: catalog subgroups 1 and 2 when missing, the students enrolled from the
semester start with their funding, the default subgroup of every student, the curator; then one student expelled
and one on academic leave (4КІ1) and the demo accounts ``student1..3`` linked and checked through ``/api/me``.
Existing data wins: a student is matched by record book number, then by e-mail, and nothing already set on a
student is overwritten. The curators are the exception: the demo needs ``krentsin`` as the curator of 4КІ1 (ROADMAP
§3), so a different curator of a demo group is replaced and the change is logged.
"""
from __future__ import annotations

import client
import names
import roster
from framework import Context, SeedError

def demo_students(admin) -> dict[str, dict]:
    """Demo students on the server by record book number (and by e-mail for rows without one)."""
    found: dict[str, dict] = {}
    for student in client.all_pages(admin, f"/api/admin/students?q={names.DEMO_EMAIL_DOMAIN}"):
        if student.get("recordBookNo"):
            found[student["recordBookNo"]] = student
        if student.get("email"):
            found[student["email"].lower()] = student
    return found


def groups_by_code(admin) -> dict[str, str]:
    return {group["code"]: group["id"] for group in admin.get("/api/public/groups")}


def teacher_id(admin, short_name: str) -> str:
    matches = [t for t in admin.get("/api/public/teachers") if t["shortName"] == short_name]
    if len(matches) != 1:
        raise SeedError(f"Викладач «{short_name}»: {len(matches)} збігів у каталозі (потрібен рівно один).")
    return matches[0]["id"]


def ensure_subgroups(ctx: Context, group_id: str, code: str, numbers: set[int]) -> None:
    group = ctx.admin.get(f"/api/admin/groups/{group_id}")
    present = {subgroup["number"] for subgroup in group.get("subgroups") or []}
    for number in sorted(numbers - present):
        ctx.admin.post(f"/api/admin/groups/{group_id}/subgroups", {"number": number})
        ctx.log(f"  {code}: subgroup {number} created")


def ensure_curator(ctx: Context, group_id: str, code: str, short_name: str) -> None:
    curator = teacher_id(ctx.admin, short_name)
    group = ctx.admin.get(f"/api/admin/groups/{group_id}")
    previous = (group.get("curator") or {}).get("id")
    if previous == curator:
        return
    ctx.admin.put(f"/api/admin/groups/{group_id}", {
        "code": group["code"], "course": group["course"], "specialtyId": group["specialtyId"],
        "number": group["number"], "size": group["size"], "shift": group["shift"], "curatorTeacherId": curator,
        "homeRoomId": (group.get("homeRoom") or {}).get("id"), "active": group["active"],
        "version": group["version"]})
    ctx.log(f"  {code}: curator {short_name}" + (" (replaced the previous one)" if previous else ""))


def ensure_students(ctx: Context, group_id: str, plans: list[roster.StudentPlan],
                    existing: dict[str, dict]) -> dict[str, dict]:
    """The plan's students by record book number, created when missing."""
    start = ctx.semester_start()
    result = {}
    created = 0
    for plan in plans:
        student = existing.get(plan.record_book_no) or existing.get(plan.email.lower())
        if student is None:
            detail = ctx.admin.post(f"/api/admin/groups/{group_id}/students", {
                "lastName": plan.name.last_name, "firstName": plan.name.first_name,
                "middleName": plan.name.middle_name, "recordBookNo": plan.record_book_no, "email": plan.email,
                "enrolledOn": start.isoformat(), "funding": plan.funding, "orderRef": "демо-дані"})
            student = detail["student"]
            created += 1
        result[plan.record_book_no] = student
    ctx.log(f"  {plans[0].group}: {len(plans)} students ({created} created)")
    return result


def ensure_default_subgroups(ctx: Context, group_id: str, plans: list[roster.StudentPlan],
                             students: dict[str, dict]) -> None:
    """The default subgroup (no discipline) from the semester start for every student who has none yet."""
    semester_id = ctx.semester()["id"]
    rows = ctx.admin.get(f"/api/admin/groups/{group_id}/student-subgroups?semesterId={semester_id}")
    has_default = {row["studentId"] for row in rows if row.get("discipline") is None}
    items = [{"studentId": students[plan.record_book_no]["id"], "disciplineId": None,
              "subgroupNumber": plan.subgroup}
             for plan in plans if students[plan.record_book_no]["id"] not in has_default]
    if items:
        ctx.admin.put(f"/api/admin/groups/{group_id}/student-subgroups?semesterId={semester_id}",
                      {"from": ctx.semester_start().isoformat(), "items": items})
        ctx.log(f"  {plans[0].group}: default subgroups of {len(items)} students")


def apply_status(ctx: Context, plan: roster.StudentPlan, student: dict) -> None:
    """Academic leave or expulsion on the planned date, when it is not after the stand date."""
    if not (plan.expel or plan.leave):
        return
    action, wanted, when = (("EXPEL", "EXPELLED", roster.expel_date(ctx.semester_start())) if plan.expel
                            else ("LEAVE", "ACADEMIC_LEAVE", roster.leave_date(ctx.semester_start())))
    if when > ctx.today():
        ctx.log(f"  {plan.record_book_no}: {action} on {when} is after the stand date, skipped")
        return
    current = ctx.admin.get(f"/api/admin/students/{student['id']}?on={when.isoformat()}")["student"]
    if current["status"] == wanted:
        return
    ctx.admin.post(f"/api/admin/students/{student['id']}/memberships",
                   {"action": action, "date": when.isoformat(), "orderRef": "демо-дані"})
    ctx.log(f"  {plan.record_book_no}: {action} from {when}")


def link_account(ctx: Context, plan: roster.StudentPlan, student: dict, values: dict[str, str]) -> None:
    account_id = values.get(f"{plan.account}_ID")
    if not account_id:
        raise SeedError(f"infra/dev/demo-users.env не має {plan.account}_ID (демо-студенти з'являються в лейні 0b-2a).")
    current = ctx.admin.get(f"/api/admin/students/{student['id']}")["student"]
    linked = current.get("accountId")
    if linked == account_id:
        return
    if linked:
        raise SeedError(f"{plan.record_book_no} уже прив'язаний до іншого облікового запису; перевірте стенд.")
    ctx.admin.put(f"/api/admin/students/{student['id']}/account",
                  {"accountId": account_id, "version": current["version"]})
    ctx.log(f"  {plan.record_book_no}: linked to {plan.account.lower()}")


def check_account(ctx: Context, plan: roster.StudentPlan) -> None:
    """The demo student signs in and ``/api/me`` names their group (``extensions.student``, lane 0b-2b)."""
    me = ctx.account(plan.account).get("/api/me")
    student = ((me or {}).get("extensions") or {}).get("student") or {}
    if student.get("groupCode") != plan.group:
        raise SeedError(f"/api/me of {plan.account.lower()}: група {student.get('groupCode')!r}, "
                        f"очікувалась {plan.group}")


def run(ctx: Context) -> None:
    ctx.semester()  # fails early outside an active semester
    values = ctx.credentials
    groups = groups_by_code(ctx.admin)
    missing = [group.code for group in roster.GROUPS if group.code not in groups]
    if missing:
        raise SeedError(f"Немає груп {missing}: спершу scripts/dev-stack.sh seed.")
    existing = demo_students(ctx.admin)
    linked = []
    for group in roster.GROUPS:
        group_id = groups[group.code]
        plans = roster.plan_group(group)
        ensure_subgroups(ctx, group_id, group.code, {plan.subgroup for plan in plans})
        students = ensure_students(ctx, group_id, plans, existing)
        ensure_default_subgroups(ctx, group_id, plans, students)
        if group.curator:
            ensure_curator(ctx, group_id, group.code, group.curator)
        for plan in plans:
            apply_status(ctx, plan, students[plan.record_book_no])
            if plan.account:
                link_account(ctx, plan, students[plan.record_book_no], values)
                linked.append(plan)
    for plan in linked:
        check_account(ctx, plan)
    ctx.log(f"students: ok ({sum(g.size for g in roster.GROUPS)} demo students, "
            f"{', '.join(p.account.lower() for p in linked)} linked)")
