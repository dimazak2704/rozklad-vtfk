"""Wave 2, lane 2-1a: topic plans (J-02) of the demo groups' gradebooks.

- Program topics: every discipline of the demo groups' gradebooks gets synthetic program topics (generic titles,
  hours by kind), as the importer would send them from a program, unless the discipline already has some.
- Plans: every demo gradebook with an empty plan copies its discipline's program topics (admin, reason
  «демо-дані»); a gradebook whose plan has topics is left alone.
- Logs: in those freshly planned gradebooks the suggested topics are accepted for pairs up to three weeks before the
  stand date, leaving at least four suggestions, so the stand shows covered topics, a lag and «ghost topics» to
  accept by hand («Прийняти всі до сьогодні»).
"""
from __future__ import annotations

from datetime import date, timedelta

from framework import Context, SeedError

AFTER = ("w0b_7_journal", "w1f_1_journal")

REASON = "демо-дані"
ACCEPT_GAP_DAYS = 21
GHOSTS_LEFT = 4
SECTIONS = ("Розділ 1. Основи", "Розділ 2. Методи і засоби", "Розділ 3. Застосування")
TITLES = ("Вступ до дисципліни", "Основні поняття і терміни", "Класифікація і характеристики",
          "Історія та сучасний стан", "Нормативна база", "Базові методи", "Інструменти і середовища",
          "Типові задачі", "Аналіз прикладів", "Проєктування рішення", "Оцінювання якості",
          "Сучасні підходи", "Підсумкове заняття")
LAB_TITLES = ("Знайомство з середовищем", "Розв'язування типової задачі", "Дослідження прикладу",
              "Комплексне завдання")


def program_topics() -> list[dict]:
    """Synthetic program topics: lectures with a practice after every second one and a 4-hour lab every third."""
    topics = []
    for index, title in enumerate(TITLES):
        section = SECTIONS[min(index * len(SECTIONS) // len(TITLES), len(SECTIONS) - 1)]
        topics.append({"section": section, "title": f"Тема {index + 1}. {title}", "kind": "LECTURE", "hours": 2})
        if index % 2 == 1:
            topics.append({"section": section, "title": f"Практичне заняття {index // 2 + 1}. {title}",
                           "kind": "PRACTICE", "hours": 2})
        if index % 3 == 2:
            number = index // 3 + 1
            topics.append({"section": section, "title": f"Лабораторна робота {number}. "
                           f"{LAB_TITLES[(number - 1) % len(LAB_TITLES)]}", "kind": "LAB", "hours": 4})
    return topics


def demo_gradebooks(ctx: Context) -> list[dict]:
    import roster
    semester_id = ctx.semester()["id"]
    groups = {group["code"]: group["id"] for group in ctx.admin.get("/api/public/groups")}
    missing = [group.code for group in roster.GROUPS if group.code not in groups]
    if missing:
        raise SeedError(f"Немає груп {missing}: спершу scripts/dev-stack.sh seed.")
    books = []
    for group in roster.GROUPS:
        books.extend(ctx.admin.get(
            f"/api/admin/journal/gradebooks?semesterId={semester_id}&groupId={groups[group.code]}"))
    if not books:
        raise SeedError("Журналів демо-груп немає: спершу scripts/dev-stack.sh seed-diploma w0b_7_journal.")
    return books


def ensure_program(ctx: Context, discipline_id: str, plan: dict) -> bool:
    """Synthetic program topics for the discipline unless it has some (the plan read shows them)."""
    if plan.get("program"):
        return False
    ctx.admin.post(f"/api/admin/import/journal/disciplines/{discipline_id}/topic-plan", {"topics": program_topics()})
    return True


def plan_gradebook(ctx: Context, book_id: str) -> int:
    """Copies the program into an empty plan and accepts the suggestions of pairs up to the gap, leaving at least
    ``GHOSTS_LEFT`` suggestions to accept by hand; the number of accepted pairs."""
    plan = ctx.admin.get(f"/api/me/journal/gradebooks/{book_id}/topic-plan")
    ctx.admin.post(f"/api/me/journal/gradebooks/{book_id}/topic-plan/import-program?dryRun=false",
                   {"version": plan["version"], "mode": "REPLACE", "reason": REASON})
    suggestions = ctx.admin.get(f"/api/me/journal/gradebooks/{book_id}/topic-suggestions")
    until = ctx.today() - timedelta(days=ACCEPT_GAP_DAYS)
    due = [s["columnId"] for s in suggestions["suggestions"] if date.fromisoformat(s["date"]) <= until]
    chosen = due[:max(0, len(suggestions["suggestions"]) - GHOSTS_LEFT)]
    if not chosen:
        return 0
    accepted = ctx.admin.post(f"/api/me/journal/gradebooks/{book_id}/topic-suggestions/accept",
                              {"version": suggestions["planVersion"], "columnIds": chosen, "reason": REASON})
    return accepted["accepted"]


def run(ctx: Context) -> None:
    books = demo_gradebooks(ctx)
    programs = planned = accepted = 0
    seen_disciplines: set[str] = set()
    for book in books:
        plan = ctx.admin.get(f"/api/me/journal/gradebooks/{book['id']}/topic-plan")
        discipline_id = book["discipline"]["id"]
        if discipline_id not in seen_disciplines:
            seen_disciplines.add(discipline_id)
            programs += ensure_program(ctx, discipline_id, plan)
        if plan["items"]:
            continue
        accepted += plan_gradebook(ctx, book["id"])
        planned += 1
    ctx.log(f"  теми програм: {programs} дисциплін; плани тем: {planned} журналів; прийнято тем пар: {accepted}")
    ctx.log("topic plans 2-1a: ok")
