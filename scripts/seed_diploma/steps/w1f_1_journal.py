"""Wave 1f journal demo (OWNER-FEEDBACK-2026-11-20): pair topics, a coloured column and a 12-point discipline.

- Topics (D-F3): the last held pairs of every gradebook of the demo groups get a topic, written by the admin with
  the reason «демо-дані»; a pair that already has a log row (someone wrote or cleared its topic) is left alone.
- Column colour (owner point 4): the last held pair of each such gradebook is a «контрольне опитування», tinted
  violet with that meaning for the legend, unless the gradebook already has a coloured column.
- Grade scale (D-F1): the first school-component discipline found among the semester's gradebooks gets the
  discipline default TWELVE, unless an admin already set a default for it. Gradebooks that hold grades (the demo
  groups) are pinned to their 5-point scale by core; the gradebooks of that discipline without grades become
  12-point, which is how a college would switch.
"""
from __future__ import annotations

from datetime import date

from framework import Context, SeedError

AFTER = ("w0b_7_journal",)

REASON = "демо-дані"
TOPICS_PER_GRADEBOOK = 6
QUIZ_TOPIC = "Контрольне опитування"
QUIZ_COLOUR = "violet"
QUIZ_MEANING = "контрольне опитування"
KIND_TITLE = {"LECTURE": "Лекція", "PRACTICE": "Практичне заняття", "LAB": "Лабораторна робота",
              "SEMINAR": "Семінар", "MIXED": "Заняття"}
TOPIC_TAILS = ("огляд теми", "розбір завдань", "самостійна робота", "повторення матеріалу")
# School-component disciplines (the owner's example of 12-point grading), in order of preference.
SCHOOL_DISCIPLINES = ("Українська мова", "Українська література", "Зарубіжна література", "Історія України",
                      "Всесвітня історія", "Математика", "Алгебра", "Геометрія", "Фізика", "Хімія", "Біологія",
                      "Географія", "Іноземна мова", "Англійська мова", "Фізична культура", "Інформатика")


def held_lessons(gradebook: dict, today: date) -> list[dict]:
    """Active pairs up to the stand date that the admin may write, oldest first."""
    columns = [column for column in gradebook["columns"]
               if column["kind"] == "LESSON" and column["state"] == "ACTIVE" and column.get("writable")
               and date.fromisoformat(column["date"]) <= today]
    return sorted(columns, key=lambda c: (c["date"], c.get("pair") or 0, c.get("subgroupNumber") or 0))


def topic_for(column: dict, ordinal: int) -> str:
    kind = (column.get("lesson") or {}).get("lessonKind")
    return f"{KIND_TITLE.get(kind, 'Заняття')} {ordinal}: {TOPIC_TAILS[ordinal % len(TOPIC_TAILS)]}"


def plan_topics(gradebook: dict, today: date) -> list[tuple[dict, str]]:
    """(column, topic) for the last held pairs without a log row; the very last pair is the quiz."""
    held = held_lessons(gradebook, today)
    logged = {item["columnId"] for item in gradebook.get("log") or []}
    plans = []
    for index, column in enumerate(held):
        if index < len(held) - TOPICS_PER_GRADEBOOK or column["id"] in logged:
            continue
        plans.append((column, QUIZ_TOPIC if index == len(held) - 1 else topic_for(column, index + 1)))
    return plans


def write_topics(ctx: Context, gradebook: dict, today: date) -> int:
    written = 0
    for column, topic in plan_topics(gradebook, today):
        ctx.admin.put(f"/api/me/journal/columns/{column['id']}/log",
                      {"topic": topic, "version": None, "reason": REASON})
        written += 1
    return written


def colour_quiz(ctx: Context, gradebook: dict, today: date) -> bool:
    held = held_lessons(gradebook, today)
    if not held or any(column.get("colour") for column in gradebook["columns"]):
        return False
    quiz = held[-1]
    ctx.admin.put(f"/api/me/journal/gradebooks/{gradebook['gradebook']['id']}/columns/{quiz['id']}",
                  {"kind": "LESSON", "colour": QUIZ_COLOUR, "colourMeaning": QUIZ_MEANING,
                   "version": quiz["version"], "reason": REASON})
    return True


def school_discipline(summaries: list[dict]) -> dict | None:
    """The most preferred school-component discipline among the gradebooks (by name prefix)."""
    disciplines = {}
    for summary in summaries:
        discipline = summary.get("discipline") or {}
        if discipline.get("id"):
            disciplines.setdefault(discipline["id"], discipline)
    for prefix in SCHOOL_DISCIPLINES:
        # «Іноземна мова (за професійним спрямуванням)» старших курсів — не шкільний компонент
        found = sorted((d for d in disciplines.values() if (d.get("name") or "").startswith(prefix)
                        and "професійн" not in (d.get("name") or "")),
                       key=lambda d: d.get("name") or "")
        if found:
            return found[0]
    return None


def twelve_point_discipline(ctx: Context) -> str:
    summaries = ctx.admin.get(f"/api/admin/journal/gradebooks?semesterId={ctx.semester()['id']}")
    discipline = school_discipline(summaries)
    if discipline is None:
        return "шкала: дисципліни шкільного компонента на стенді немає, пропущено"
    stored = {row["discipline"]["id"]: row for row in ctx.admin.get("/api/admin/journal/discipline-grade-scales")}
    if discipline["id"] in stored:
        return f"шкала: для «{discipline['name']}» типову шкалу вже задано, не змінюю"
    answer = ctx.admin.put(f"/api/admin/journal/discipline-grade-scales/{discipline['id']}",
                           {"gradeScale": "TWELVE", "version": None})
    pinned = answer.get("pinnedGradebooks") or 0
    return f"шкала: «{discipline['name']}» — 12 балів (журнали з оцінками лишились 5-бальними: {pinned})"


def run(ctx: Context) -> None:
    import roster
    today = ctx.today()
    groups = {group["code"]: group["id"] for group in ctx.admin.get("/api/public/groups")}
    missing = [group.code for group in roster.GROUPS if group.code not in groups]
    if missing:
        raise SeedError(f"Немає груп {missing}: спершу scripts/dev-stack.sh seed.")
    topics = coloured = 0
    for group in roster.GROUPS:
        for summary in ctx.admin.get(f"/api/admin/journal/gradebooks?semesterId={ctx.semester()['id']}"
                                     f"&groupId={groups[group.code]}"):
            gradebook = ctx.admin.get(f"/api/me/journal/gradebooks/{summary['id']}")
            topics += write_topics(ctx, gradebook, today)
            if colour_quiz(ctx, ctx.admin.get(f"/api/me/journal/gradebooks/{summary['id']}"), today):
                coloured += 1
    ctx.log(f"  теми пар: {topics}, зафарбовані стовпці: {coloured}")
    ctx.log(f"  {twelve_point_discipline(ctx)}")
    ctx.log("journal 1f: ok")
