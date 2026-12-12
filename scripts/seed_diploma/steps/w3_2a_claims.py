"""Extra points for the demo (lane 3-2a, R-03, S-08).

1. The achievement catalogue gets four demo types when it has no active type yet (the official list is a question
   for the college, ROADMAP §11 item 7); a catalogue an admin filled is never touched.
2. ``student1`` (4КІ1) submits a claim with a small PDF certificate: it waits in the curator's queue
   («Заявки на бали» of ``krentsin``).
3. ``student2`` (4КІ1) submits a volunteering claim, which the admin approves, so «Мій рейтинг» shows approved
   extra points next to the forecast.

Claims are made through the student's own sign-in (the real path); the approval goes through the curator endpoint
with ``If-Match``. A claim with the same title that the student already has is kept, so a second run writes nothing.
Every text is marked «демо».
"""
from __future__ import annotations

import json
import urllib.error
import urllib.request
import uuid
from datetime import date, timedelta

from client import ApiError
from framework import Context, SeedError

AFTER = ("w0b_7_students", "w0b_7_journal")

TYPES = (
    {"name": "Призер олімпіади або конкурсу (обласний етап)", "points": 5, "evidenceRequired": True,
     "description": "Диплом чи грамота з печаткою організатора (демо)"},
    {"name": "Участь у науково-практичній конференції", "points": 2, "evidenceRequired": True,
     "description": "Програма конференції або сертифікат учасника (демо)"},
    {"name": "Призер спортивних змагань", "points": 3, "evidenceRequired": True,
     "description": "Протокол змагань або грамота (демо)"},
    {"name": "Волонтерство", "points": 1, "evidenceRequired": False,
     "description": "Підтверджує куратор (демо)"},
)
SUBMITTED_TITLE = "Друге місце в обласній олімпіаді з програмування (демо)"
APPROVED_TITLE = "Волонтерство: допомога бібліотеці коледжу (демо)"
APPROVAL_NOTE = "Підтверджено бібліотекою (демо)"
# найменший коректний PDF: сертифікат-заглушка для черги куратора
DEMO_PDF = (b"%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n"
            b"2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n"
            b"3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\n"
            b"trailer<</Root 1 0 R>>\n%%EOF\n")


def achieved_on(semester_start: date, today: date, offset_days: int) -> date:
    """A day inside the semester and not in the future."""
    return min(semester_start + timedelta(days=offset_days), today)


def multipart(fields: dict[str, str], file_name: str, content: bytes, mime: str) -> tuple[bytes, str]:
    boundary = uuid.uuid4().hex
    parts = [f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
             for name, value in fields.items()]
    parts.append((f'--{boundary}\r\nContent-Disposition: form-data; name="evidence"; filename="{file_name}"\r\n'
                  f"Content-Type: {mime}\r\n\r\n").encode())
    parts.append(content)
    parts.append(f"\r\n--{boundary}--\r\n".encode())
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def post_if_match(api, path: str, version: int, body: dict):
    """POST with ``If-Match`` (the seed client has no header argument): fakes answer ``post_if_match`` themselves."""
    if hasattr(api, "post_if_match"):
        return api.post_if_match(path, version, body)
    import seed_demo
    request = urllib.request.Request(seed_demo.url_for(path), data=json.dumps(body, ensure_ascii=False).encode(),
                                     method="POST", headers={"Authorization": f"Bearer {api.tokens.token()}",
                                                             "Accept": "application/json",
                                                             "Content-Type": "application/json",
                                                             "If-Match": f'"{version}"'})
    try:
        with urllib.request.urlopen(request, timeout=60) as response:
            return json.loads(response.read() or b"null")
    except urllib.error.HTTPError as failed:
        raise seed_demo.ApiError("POST", path, failed.code, failed.read().decode("utf-8", "replace")) from None


def ensure_types(ctx: Context) -> dict[str, dict] | None:
    """Active types by name, after the demo list is written into an empty catalogue; ``None`` without the API."""
    try:
        catalogue = ctx.admin.get("/api/admin/rating/extra-types")
    except ApiError as failed:
        if failed.status != 404:
            raise
        # ядро без хвилі 3-2a (або офлайн-фейк без цих маршрутів): крок нічого не пише й каже про це
        ctx.log("Додаткові бали: ядро не має /api/admin/rating/extra-types — крок пропущено.")
        return None
    active = [t for t in catalogue["types"] if t["active"]]
    if not active:
        keep = [{"id": t["id"], "name": t["name"], "points": t["points"], "active": False}
                for t in catalogue["types"]]
        catalogue = ctx.admin.put("/api/admin/rating/extra-types", {
            "version": catalogue["version"], "claimWindowDays": catalogue["claimWindowDays"],
            "types": [dict(t) for t in TYPES] + keep})
        ctx.log(f"Додаткові бали: каталог — {len(TYPES)} демо-видів.")
    return {t["name"]: t for t in catalogue["types"] if t["active"]}


def pick(types: dict[str, dict], wanted: str, evidence: bool) -> dict:
    if wanted in types:
        return types[wanted]
    for kind in types.values():
        if kind["evidenceRequired"] == evidence:
            return kind
    raise SeedError("У каталозі додаткових балів немає потрібного виду: перевірте /admin/rating.")


def claim(ctx: Context, key: str, kind: dict, title: str, day: date, pdf: bool) -> tuple[dict, bool]:
    """The student's claim with the title: the existing one, or a new one (``True`` when created)."""
    student = ctx.account(key)
    for existing in student.get("/api/student/me/rating/claims")["items"]:
        if existing["title"] == title:
            return existing, False
    fields = {"typeId": kind["id"], "title": title, "achievedOn": day.isoformat()}
    if pdf:
        raw, content_type = multipart(fields, "dyplom-demo.pdf", DEMO_PDF, "application/pdf")
    else:
        boundary = uuid.uuid4().hex
        raw = b"".join(f'--{boundary}\r\nContent-Disposition: form-data; name="{name}"\r\n\r\n{value}\r\n'.encode()
                       for name, value in fields.items()) + f"--{boundary}--\r\n".encode()
        content_type = f"multipart/form-data; boundary={boundary}"
    return student.call("POST", "/api/student/me/rating/claims", raw=raw, content_type=content_type), True


def run(ctx: Context) -> None:
    types = ensure_types(ctx)
    if types is None:
        return
    semester_start = ctx.semester_start()
    today = ctx.today()

    olympiad = pick(types, TYPES[0]["name"], True)
    submitted, created = claim(ctx, "STUDENT1", olympiad, SUBMITTED_TITLE, achieved_on(semester_start, today, 30),
                               olympiad["evidenceRequired"])
    ctx.log(f"Додаткові бали: student1 — заявка «{SUBMITTED_TITLE}» "
            f"{'подана' if created else 'вже є'} ({submitted['status']}).")

    volunteering = pick(types, TYPES[3]["name"], False)
    approved, created = claim(ctx, "STUDENT2", volunteering, APPROVED_TITLE, achieved_on(semester_start, today, 20),
                              volunteering["evidenceRequired"])
    if approved["status"] == "SUBMITTED":
        approved = post_if_match(ctx.admin, f"/api/me/curator/claims/{approved['id']}/approve", approved["version"],
                                 {"note": APPROVAL_NOTE})
    ctx.log(f"Додаткові бали: student2 — заявка «{APPROVED_TITLE}» {approved['status']} "
            f"({approved['points']} б.).")
