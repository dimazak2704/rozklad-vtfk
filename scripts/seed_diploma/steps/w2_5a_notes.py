"""Curator notes and a group label in 4КІ1 for the demo (lane 2-5a, C-05).

The at-risk students ``4КІ1/02`` (``student2``) and ``4КІ1/03`` get one private curator note each, and ``4КІ1/01``
(``student1``) gets the college label «Староста» in every gradebook of the group, so «Моя група» shows notes on the
student card and the label in the gradebook legend. The college label is created once if the dictionary has no
STUDENT label of that name. The curator's own endpoints are called as the admin (ADMIN opens every group). A note
with the same text, or a group-wide label of the same kind already on the student, is kept; nothing is overwritten.
"""
from __future__ import annotations

import client
import names
from framework import Context, SeedError

AFTER = ("w0b_7_students", "w0b_7_journal")

GROUP = "4КІ1"
LABEL_NAME = "Староста"
LABEL = {"target": "STUDENT", "name": LABEL_NAME,
         "meaning": "Староста групи: тримає зв'язок групи з куратором (демо-дані)",
         "colorToken": "accent", "visibleToStudent": True}
LABELLED = "4КІ1/01"
# (record book, note text): synthetic, marked as demo data
NOTES = (
    ("4КІ1/02", "Демо-дані: розмова про пропуски, домовилися відпрацювати до кінця місяця."),
    ("4КІ1/03", "Демо-дані: батьків повідомлено про ризик, наступна зустріч після контрольного періоду."),
)


def college_label(ctx: Context) -> str:
    """The id of the college STUDENT label «Староста», created when missing."""
    for label in ctx.admin.get("/api/admin/journal/labels"):
        if label.get("target") == "STUDENT" and label.get("name", "").strip().lower() == LABEL_NAME.lower():
            if not label.get("active", True):
                raise SeedError(f"Мітка «{LABEL_NAME}» є в довіднику, але вимкнена: увімкніть її або перейменуйте.")
            return label["id"]
    created = ctx.admin.post("/api/admin/journal/labels", LABEL)
    ctx.log(f"Мітки: додано мітку коледжу «{LABEL_NAME}».")
    return created["id"]


def run(ctx: Context) -> None:
    semester = ctx.semester()
    groups = {group["code"]: group["id"] for group in ctx.admin.get("/api/public/groups")}
    if GROUP not in groups:
        raise SeedError(f"Немає групи {GROUP}: спершу scripts/dev-stack.sh seed.")
    group_id = groups[GROUP]
    students = {student.get("recordBookNo"): student["id"]
                for student in client.all_pages(ctx.admin, f"/api/admin/students?q={names.DEMO_EMAIL_DOMAIN}")}

    def student(book: str) -> str:
        found = students.get(book)
        if found is None:
            raise SeedError(f"Немає демо-студента {book}: спершу крок w0b_7_students.")
        return found

    label_id = college_label(ctx)
    labelled = student(LABELLED)
    labels_path = f"/api/me/curator/groups/{group_id}/labels"
    items = ctx.admin.get(f"{labels_path}?semesterId={semester['id']}").get("items", [])
    if any(item["student"]["id"] == labelled and item["labelId"] == label_id and item.get("groupWide")
           for item in items):
        ctx.log("Мітки: «Староста» вже стоїть.")
    else:
        ctx.admin.post(labels_path, {"studentId": labelled, "labelId": label_id, "semesterId": semester["id"]})
        ctx.log(f"Мітки: «{LABEL_NAME}» для {LABELLED} у всіх журналах {GROUP}.")

    written = 0
    for book, text in NOTES:
        sid = student(book)
        path = f"/api/me/curator/groups/{group_id}/students/{sid}/notes"
        if any(note["body"] == text for note in ctx.admin.get(path).get("items", [])):
            continue
        ctx.admin.post(path, {"body": text})
        written += 1
    ctx.log(f"Нотатки куратора: додано {written} у {GROUP}." if written else "Нотатки куратора: уже на місці.")
