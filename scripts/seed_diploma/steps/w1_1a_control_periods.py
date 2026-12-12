"""Wave 1, lane 1-1a: the first control period (КП1, J-01) of the demo semester and one hand-set value.

- Calendar: one period of the builtin kind «Контрольний період» for every course of the demo groups, from the
  semester start to the Friday of the eighth week (or the stand date, if earlier), unless the semester already has
  a period of that kind (someone made КП by hand: left alone).
- Columns: core makes the «КП1» column of every gradebook from the calendar (the ``schedule.changed`` listener);
  the step asks for a sync of each demo group that has no КП yet, so it does not race the listener.
- Override: the first demo gradebook of 4КІ1 gets one hand-set КП value with a reason, written by the admin with
  the reason «демо-дані», unless a hand-set КП value already exists in any demo gradebook.
"""
from __future__ import annotations

from datetime import date, timedelta

from framework import Context, SeedError

AFTER = ("w0b_7_journal",)

CONTROL_PERIOD_KIND = "a1000000-0000-4000-8000-000000000016"
TITLE = "Контрольний період 1"
REASON = "демо-дані"
OVERRIDE_REASON = "Перескладання модуля (демо-дані)"
WEEKS = 8
SCALE_MAX = {"FIVE": 5, "TWELVE": 12, "HUNDRED": 100}


def period_end(start: date, today: date) -> date:
    """The Friday of the eighth week from the start, or the stand date if that comes first; never a weekend."""
    friday = start + timedelta(weeks=WEEKS)
    friday -= timedelta(days=(friday.weekday() - 4) % 7)
    end = min(friday, today)
    while end.weekday() > 4 and end > start:
        end -= timedelta(days=1)
    return end


def ensure_period(ctx: Context, courses: list[int]) -> tuple[dict | None, bool]:
    """(the semester's first КП period, whether the step created it)."""
    semester = ctx.semester()
    periods = ctx.admin.get(f"/api/admin/calendar-periods?semesterId={semester['id']}")
    existing = sorted((p for p in periods if p.get("kindId") == CONTROL_PERIOD_KIND),
                      key=lambda p: (p["startsOn"], p["endsOn"]))
    if existing:
        return existing[0], False
    start = ctx.semester_start()
    created = ctx.admin.post("/api/admin/calendar-periods", {
        "semesterId": semester["id"], "kindId": CONTROL_PERIOD_KIND, "title": TITLE,
        "startsOn": start.isoformat(), "endsOn": period_end(start, ctx.today()).isoformat(),
        "scope": "COURSES", "courses": sorted(courses)})
    return created, True


def demo_gradebooks(ctx: Context, groups: dict[str, str]) -> dict[str, list[str]]:
    """Gradebook ids of every demo group, in the order core lists them."""
    import roster
    semester_id = ctx.semester()["id"]
    return {group.code: [summary["id"] for summary in ctx.admin.get(
        f"/api/admin/journal/gradebooks?semesterId={semester_id}&groupId={groups[group.code]}")]
        for group in roster.GROUPS}


def ensure_columns(ctx: Context, books: dict[str, list[str]]) -> dict[str, dict]:
    """Every demo gradebook read with its КП columns; one sync per group that has none yet."""
    reads: dict[str, dict] = {}
    synced = 0
    for code, ids in books.items():
        group_reads = {book: ctx.admin.get(f"/api/me/journal/gradebooks/{book}") for book in ids}
        if any(not read.get("controlPeriods") for read in group_reads.values()):
            # синхронізація журналу йде на всю групу: одного запиту досить
            ctx.admin.post(f"/api/admin/journal/gradebooks/{ids[0]}/sync")
            synced += 1
            group_reads = {book: ctx.admin.get(f"/api/me/journal/gradebooks/{book}") for book in ids}
        lacking = [book for book, read in group_reads.items() if not read.get("controlPeriods")]
        if lacking:
            raise SeedError(f"У журналах групи {code} немає стовпця КП після синхронізації: перевірте, що період "
                            f"«{TITLE}» стосується {code[0]} курсу.")
        reads.update(group_reads)
    ctx.log(f"  синхронізовано груп: {synced}")
    return reads


def pick_override(read: dict) -> tuple[str, str, int] | None:
    """(КП column, student, computed value) of the first student, in grid order, with a computed КП1 value."""
    first = min(read["controlPeriods"], key=lambda ref: ref["number"])
    computed = {item["studentId"]: item for item in read.get("derived") or []
                if item["columnId"] == first["columnId"] and item["status"] == "COMPUTED"}
    for row in read["students"]:
        student_id = row["student"]["id"]
        if student_id in computed:
            return first["columnId"], student_id, round(float(computed[student_id]["value"]))
    return None


def override_grade(value: int, scale: str) -> int:
    """One point above the computed value, or one below at the top of the scale."""
    top = SCALE_MAX.get(scale, 5)
    return value + 1 if value < top else value - 1


def write_override(ctx: Context, read: dict) -> str:
    picked = pick_override(read)
    if picked is None:
        return "ручне значення: у журналі немає жодного обчисленого КП, пропущено"
    column_id, student_id, value = picked
    computation = ctx.admin.get(f"/api/me/journal/columns/{column_id}/computation")
    if not computation.get("editable") or student_id not in computation.get("overridable", []):
        return "ручне значення: КП недоступний для змін, пропущено"
    cell = next((s for s in computation["students"] if s["studentId"] == student_id), {})
    grade = override_grade(value, computation["scale"])
    ctx.admin.put(f"/api/me/journal/columns/{column_id}/computation", {
        "version": computation["version"], "mode": computation["mode"],
        "includeKinds": computation["includeKinds"], "rounding": computation["rounding"],
        "decimals": computation["decimals"], "minGrades": computation["minGrades"],
        "marked": [{"columnId": c["id"], "included": c["ticked"]} for c in computation["columns"]
                   if c.get("ticked") is not None],
        "overrides": [{"studentId": student_id, "grade": grade, "reason": OVERRIDE_REASON,
                       "baseVersion": cell.get("entryVersion")}],
        "reason": REASON})
    return f"ручне значення: {value} → {grade} («{OVERRIDE_REASON}»)"


def run(ctx: Context) -> None:
    import roster
    groups = {group["code"]: group["id"] for group in ctx.admin.get("/api/public/groups")}
    missing = [group.code for group in roster.GROUPS if group.code not in groups]
    if missing:
        raise SeedError(f"Немає груп {missing}: спершу scripts/dev-stack.sh seed.")
    period, created = ensure_period(ctx, sorted({int(group.code[0]) for group in roster.GROUPS}))
    ctx.log(f"  період «{period['title']}» {period['startsOn']} – {period['endsOn']}"
            f"{' створено' if created else ' вже є'}")
    books = demo_gradebooks(ctx, groups)
    if not any(books.values()):
        raise SeedError("Журналів демо-груп немає: спершу scripts/dev-stack.sh seed-diploma w0b_7_journal.")
    reads = ensure_columns(ctx, books)
    if any(item.get("overridden") for read in reads.values() for item in read.get("derived") or []):
        ctx.log("  ручне значення КП уже є, не змінюю")
    else:
        first = next((book for book in books[roster.GROUPS[0].code]), None)
        ctx.log(f"  {write_override(ctx, reads[first]) if first else 'ручне значення: журналів 4КІ1 немає'}")
    ctx.log("control periods 1-1a: ok")
