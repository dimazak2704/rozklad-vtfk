"""Demo Google Classroom links for 4КІ1 (lane 3-8a, I-01).

Each demo teacher (``TEACHER2`` then ``TEACHER``) runs «Створити відсутні» for the 4КІ1 gradebooks they own, so
«Мої класи» and the curator's «Класи групи» show classes with codes. Only on the fake provider («демо-Classroom»):
when the admin settings name another provider the step does nothing, so the seed never creates courses in a real
Google Classroom. Idempotent: rows that already have a class are skipped and core's own create is idempotent too.
"""
from __future__ import annotations

import client
from framework import Context, SeedError

AFTER = ("w0b_7_journal",)

GROUP = "4КІ1"
ACCOUNTS = ("TEACHER2", "TEACHER")
# core accepts at most 60 gradebooks per request
BATCH = 60


def missing(listing: dict) -> list[str]:
    """Gradebooks of the group the caller owns that have no class yet."""
    return [row["gradebookId"] for row in listing.get("rows", [])
            if row.get("group", {}).get("code") == GROUP and row.get("canManage") and row.get("link") is None]


def create(account, semester_id: str, gradebooks: list[str]) -> dict[str, int]:
    totals = {"created": 0, "linked": 0, "alreadyLinked": 0, "failed": 0}
    for start in range(0, len(gradebooks), BATCH):
        try:
            answer = account.post("/api/me/classroom/create",
                                  {"gradebookIds": gradebooks[start:start + BATCH], "semesterId": semester_id})
        except client.ApiError as error:
            if error.status in (429, 503):
                raise SeedError("Classroom тимчасово недоступний: повторіть крок w3_8a_classroom пізніше.") from error
            raise
        for key in totals:
            totals[key] += int(answer.get(key, 0))
    return totals


def run(ctx: Context) -> None:
    settings = ctx.admin.get("/api/admin/classroom/settings")
    if settings.get("provider") != "FAKE":
        ctx.log(f"Classroom: провайдер {settings.get('provider')}, а не демо: класи не створюю.")
        return
    semester = ctx.semester()
    created = failed = 0
    for key in ACCOUNTS:
        account = ctx.account(key)
        todo = missing(account.get(f"/api/me/classroom?semesterId={semester['id']}"))
        if not todo:
            continue
        totals = create(account, semester["id"], todo)
        created += totals["created"] + totals["linked"]
        failed += totals["failed"]
    if failed:
        raise SeedError(f"Classroom: {failed} клас(и) {GROUP} не створено, подробиці на сторінці «Мої класи».")
    ctx.log(f"Classroom: створено {created} демо-клас(и) для {GROUP}." if created
            else f"Classroom: демо-класи {GROUP} уже на місці.")
