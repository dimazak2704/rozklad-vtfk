"""An in-memory stand-in for the core endpoints the diploma seed calls, for the offline tests (``test_steps.py``).

It keeps the rules the seed relies on, as core implements them: paged student search over name, record book number
and e-mail; status on a date derived from membership spans (EXPEL/LEAVE end the span the day before); the default
subgroup assignment only for members; group PUT with optimistic ``version``; the account link with ``version`` and
the 409/422 cases of lane 0b-2b; lane 1-7a: rating coefficients per semester × specialty × course with a version
per row; gradebook columns writable only from their date on; batch ops with ``opId``
dedup, ``baseVersion: null`` conflicts and the reason required for ADMIN; lane 1-5a: curator excuses that refuse
overlapping dates and students outside the group; lane 2-5a: the college's journal labels, group-wide student
labels and curator notes of group members; wave 1f: the pair topic PUT with the row
``version``, the colour-only column PUT with the column ``version`` and the discipline default scale (stored rows
only, pinning counted for gradebooks with grades); lane 1-1a: calendar periods of the control period (КП) kind, the
gradebook sync that makes «КП<n>» columns for the groups of the period's courses, the read's ``controlPeriods`` and
``derived`` (a half-up mean of the period's pair grades, or the hand-set value) and the computation GET/PUT with its
``version``, ``baseVersion`` and reason rules; lane 3-1a (``fake_finals``): the finals, the close and the retake;
lane 3-8a: the Classroom settings' provider and, for the demo teachers
``TEACHER`` (curator of 4КІ1) and ``TEACHER2`` (owner of every 4КІ1 gradebook here), «Мої класи» with an idempotent
create. Every write is recorded in ``writes`` so a test can assert that a
second run writes nothing.
"""
from __future__ import annotations

import copy
import re
import uuid
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal
from urllib.parse import parse_qs, urlsplit

from client import ApiError
from fake_finals import FakeFinals
from fake_topics import FakeTopics

SEMESTER_START = date(2026, 9, 1)
SEMESTER_END = date(2026, 12, 30)
TODAY = date(2026, 11, 20)
MARKS = {"н": "b1000000-0000-4000-8000-000000000001", "в": "b1000000-0000-4000-8000-000000000002"}
STUDENT_ACCOUNTS = {"STUDENT1": "a0000000-0000-4000-8000-000000000101",
                    "STUDENT2": "a0000000-0000-4000-8000-000000000102",
                    "STUDENT3": "a0000000-0000-4000-8000-000000000103"}
STAFF_ACCOUNT = "a0000000-0000-4000-8000-000000000001"
ASSIST_PURPOSES = ("STUDENT_LIST_LAYOUT", "PROGRAM_TOPICS", "SHEETS_COLUMN_ALIGN", "NL_QUERY", "REPORT_INTENT",
                   "GROUP_SUMMARY", "TEXT_DRAFT", "PED_COUNCIL_NARRATIVE")
DISCIPLINES = (("СТП", "PRACTICE", False), ("НДКС", "LECTURE", False), ("Ін. мова", "PRACTICE", True))
ASSIST_DEFAULT_ON = {"STUDENT_LIST_LAYOUT", "PROGRAM_TOPICS", "SHEETS_COLUMN_ALIGN", "REPORT_INTENT"}
CONTROL_PERIOD_KIND = "a1000000-0000-4000-8000-000000000016"
# lane 3-8a: the demo teachers; TEACHER2 owns the 4КІ1 gradebooks, TEACHER is the group's curator (reads only)
TEACHER_ACCOUNTS = ("TEACHER", "TEACHER2")
CLASSROOM_OWNER = "TEACHER2"


def _id() -> str:
    return str(uuid.uuid4())


def _day(value: str | None) -> date | None:
    return date.fromisoformat(value) if value else None


@dataclass
class Span:
    group_id: str
    valid_from: date
    valid_to: date | None = None
    end_reason: str | None = None

    def covers(self, day: date) -> bool:
        return self.valid_from <= day and (self.valid_to is None or day <= self.valid_to)


@dataclass
class Student:
    id: str
    last_name: str
    first_name: str
    middle_name: str | None
    record_book_no: str | None
    email: str | None
    spans: list[Span] = field(default_factory=list)
    funding: str | None = None
    account_id: str | None = None
    version: int = 0

    def status(self, day: date) -> str:
        if any(span.covers(day) for span in self.spans):
            return "STUDYING"
        earlier = [span for span in self.spans if span.valid_to is not None and span.valid_to < day]
        if not earlier:
            return "NOT_ENROLLED"
        return {"LEAVE": "ACADEMIC_LEAVE", "EXPEL": "EXPELLED"}.get(earlier[-1].end_reason, "GRADUATED")


class FakeCore(FakeFinals, FakeTopics):
    """``get``/``post``/``put`` like ``seed_demo.Client``; ``account(key)`` gives the client of a demo account."""

    def __init__(self, today: date = TODAY, groups: tuple[str, ...] = ("4КІ1", "4КІ2", "3КІ1", "1КІ1"),
                 lessons_per_day: int = 2, split_discipline: bool = True,
                 disciplines: tuple[tuple[str, str, bool], ...] = DISCIPLINES):
        self.today = today
        self.semester = {"id": _id(), "name": "I семестр 2026/2027", "startsOn": SEMESTER_START.isoformat(),
                         "endsOn": SEMESTER_END.isoformat(), "active": True}
        self.teachers = [{"id": _id(), "shortName": name, "displayName": name}
                         for name in ("Кренцін", "Непийвода", "Ганза")]
        self.groups: dict[str, dict] = {}
        for index, code in enumerate(groups):
            self.groups[code] = {"id": _id(), "code": code, "course": int(code[0]), "specialtyId": _id(),
                                 "number": index + 1, "size": 25, "shift": 1, "curator": None, "homeRoom": None,
                                 "active": True, "subgroups": [], "version": 0}
        self.students: dict[str, Student] = {}
        self.assignments: list[dict] = []
        self.gradebooks: dict[str, dict] = {}
        self.gradebooks_created = False
        self.lessons_per_day = lessons_per_day
        self.split_discipline = split_discipline
        self.disciplines = disciplines
        self.discipline_ids = {name: _id() for name, _, _ in disciplines}
        self.discipline_scales: dict[str, dict] = {}         # discipline id -> stored default row
        self.entries: dict[tuple[str, str, str], dict] = {}   # (gradebook, column, student) -> entry
        self.ops: set[str] = set()
        self.writes: list[tuple[str, str]] = []
        self.account_groups: dict[str, str | None] = {}
        self.staff_accounts = {STAFF_ACCOUNT}
        self.reject_codes: dict[str, str] = {}               # column id -> problem code for every op on it
        self.batch_sizes: list[int] = []
        self.groups_without_gradebooks: set[str] = set()     # codes the timetable has no pairs for
        # AI purpose switches with core's DEC-10 defaults; the list version is the sum of (row version + 1)
        self.claims: dict[str, dict] = {}                     # student id -> latest claim (lane 1-3b), as core keeps
        self.assist_purposes: dict[str, dict] = {
            purpose: {"enabled": purpose in ASSIST_DEFAULT_ON, "version": 0} for purpose in ASSIST_PURPOSES}
        self.calendar_periods: list[dict] = []
        self.syncs: list[str] = []                            # gradebook ids a sync was asked for
        # hand-set КП values: (gradebook, КП column, student) -> {"grade", "overrideReason", "version"}; core keeps
        # them as cells of the КП column, the fake apart so the journal step's cell checks stay about pairs
        self.control_overrides: dict[tuple[str, str, str], dict] = {}
        # lane 1-5a: curator excuses (довідки) by id
        self.excuses: dict[str, dict] = {}
        # lane 1-7a: rating coefficients by (semester, specialty, course, discipline id)
        self.coefficients: dict[tuple[str, str, int, str], dict] = {}
        # lane 2-5a: the college's journal labels, group-wide student labels and curator notes by id
        self.journal_labels: dict[str, dict] = {}
        self.group_labels: dict[str, dict] = {}
        self.notes: dict[str, dict] = {}
        # lane 3-8a: the provider of the Classroom settings and the demo classes by gradebook id
        self.classroom_provider = "FAKE"
        self.classroom_links: dict[str, dict] = {}

    # ------------------------------------------------------------------ the client interface
    def account(self, key: str) -> "AccountClient | TeacherClient":
        if key in TEACHER_ACCOUNTS:
            return TeacherClient(self, key)
        return AccountClient(self, STUDENT_ACCOUNTS[key])

    def get(self, path: str):
        return self._route("GET", path, None)

    def post(self, path: str, body=None):
        return self._route("POST", path, body if body is not None else {})

    def put(self, path: str, body):
        return self._route("PUT", path, body)

    # ------------------------------------------------------------------ helpers for tests
    def group_id(self, code: str) -> str:
        return self.groups[code]["id"]

    def student_by_book(self, record_book_no: str) -> Student:
        return next(s for s in self.students.values() if s.record_book_no == record_book_no)

    def add_student(self, group_code: str, last_name: str, first_name: str, email: str | None = None,
                    record_book_no: str | None = None) -> Student:
        student = Student(_id(), last_name, first_name, None, record_book_no, email,
                          [Span(self.group_id(group_code), SEMESTER_START)])
        self.students[student.id] = student
        return student

    # ------------------------------------------------------------------ routing
    def _route(self, method: str, path: str, body):
        parts = urlsplit(path)
        query = {key: values[0] for key, values in parse_qs(parts.query).items()}
        url = parts.path
        if method != "GET":
            self.writes.append((method, url))
        for pattern, handler in self._routes():
            if pattern[0] != method:
                continue
            match = re.fullmatch(pattern[1], url)
            if match:
                return copy.deepcopy(handler(*match.groups(), query=query, body=body))
        raise ApiError(method, path, 404, '{"status":404}')

    def _routes(self):
        uid = r"([0-9a-f-]{36})"
        return (
            (("GET", "/api/public/meta"), lambda query, body: {"today": self.today.isoformat()}),
            (("GET", "/api/admin/semesters"), lambda query, body: [self.semester]),
            (("GET", "/api/public/groups"),
             lambda query, body: [{"id": g["id"], "code": g["code"]} for g in self.groups.values()]),
            (("GET", "/api/public/teachers"), lambda query, body: self.teachers),
            (("GET", f"/api/admin/groups/{uid}"), self._group),
            (("PUT", f"/api/admin/groups/{uid}"), self._update_group),
            (("POST", f"/api/admin/groups/{uid}/subgroups"), self._create_subgroup),
            (("POST", f"/api/admin/groups/{uid}/students"), self._create_student),
            (("GET", f"/api/admin/groups/{uid}/student-subgroups"), self._list_assignments),
            (("PUT", f"/api/admin/groups/{uid}/student-subgroups"), self._assign),
            (("GET", "/api/admin/students"), self._list_students),
            (("GET", f"/api/admin/students/{uid}"), self._student_detail),
            (("POST", f"/api/admin/students/{uid}/memberships"), self._change_membership),
            (("PUT", f"/api/admin/students/{uid}/account"), self._link_account),
            (("GET", f"/api/admin/students/{uid}/claim-code"), self._claim_status),
            (("POST", f"/api/admin/students/{uid}/claim-code"), self._issue_claim),
            (("POST", f"/api/admin/journal/semesters/{uid}/gradebooks"), self._create_gradebooks),
            (("GET", "/api/admin/journal/gradebooks"), self._list_gradebooks),
            (("GET", f"/api/me/journal/gradebooks/{uid}"), self._read_gradebook),
            (("POST", f"/api/me/journal/gradebooks/{uid}/entries/batch"), self._batch),
            (("PUT", f"/api/me/journal/gradebooks/{uid}/columns/{uid}"), self._paint_column),
            (("PUT", f"/api/me/journal/columns/{uid}/log"), self._write_topic),
            (("GET", "/api/admin/journal/discipline-grade-scales"), self._discipline_scales),
            (("PUT", f"/api/admin/journal/discipline-grade-scales/{uid}"), self._set_discipline_scale),
            (("GET", "/api/admin/calendar-periods"), self._list_periods),
            (("POST", "/api/admin/calendar-periods"), self._create_period),
            (("POST", f"/api/admin/journal/gradebooks/{uid}/sync"), self._sync),
            (("GET", f"/api/me/journal/columns/{uid}/computation"), self._computation),
            (("PUT", f"/api/me/journal/columns/{uid}/computation"), self._update_computation),
            (("GET", "/api/admin/assist/purposes"), self._assist_purposes),
            (("PUT", "/api/admin/assist/purposes"), self._update_assist_purposes),
            (("GET", f"/api/me/curator/groups/{uid}/excuses"), self._list_excuses),
            (("POST", f"/api/me/curator/groups/{uid}/excuses"), self._create_excuse),
            (("GET", "/api/admin/journal/labels"), lambda query, body: list(self.journal_labels.values())),
            (("POST", "/api/admin/journal/labels"), self._create_journal_label),
            (("GET", f"/api/me/curator/groups/{uid}/labels"), self._list_group_labels),
            (("POST", f"/api/me/curator/groups/{uid}/labels"), self._create_group_label),
            (("GET", f"/api/me/curator/groups/{uid}/students/{uid}/notes"), self._list_notes),
            (("POST", f"/api/me/curator/groups/{uid}/students/{uid}/notes"), self._create_note),
            (("GET", "/api/admin/rating/coefficients"), self._coefficients),
            (("PUT", "/api/admin/rating/coefficients"), self._update_coefficients),
            (("GET", "/api/admin/classroom/settings"),
             lambda query, body: {"provider": self.classroom_provider, "version": 0}),
            *self._topic_routes(uid),
            *self._finals_routes(uid),
        )

    # ------------------------------------------------------------------ assist
    def _assist_version(self) -> int:
        return sum(row["version"] + 1 for row in self.assist_purposes.values())

    def _assist_purposes(self, query, body):
        return {"version": self._assist_version(), "providerMode": "DEMO",
                "purposes": [{"purpose": purpose, "enabled": row["enabled"]}
                             for purpose, row in self.assist_purposes.items()]}

    def _update_assist_purposes(self, query, body):
        if body.get("version") != self._assist_version():
            self._fail(409, "ASSIST_PURPOSES_CHANGED")
        for item in body["purposes"]:
            row = self.assist_purposes[item["purpose"]]
            if row["enabled"] != item["enabled"]:
                row["enabled"] = item["enabled"]
                row["version"] += 1
        return self._assist_purposes(query, None)

    # ------------------------------------------------------------------ curator excuses (lane 1-5a)
    def _list_excuses(self, group_id, query, body):
        self._group_by_id(group_id)
        members = {s.id for s in self.students.values() if any(span.group_id == group_id for span in s.spans)}
        return {"group": {"id": group_id}, "semester": {"id": self.semester["id"]},
                "items": [e for e in self.excuses.values() if e["student"]["id"] in members]}

    def _create_excuse(self, group_id, query, body):
        self._group_by_id(group_id)
        student = self._student(body["studentId"])
        first, last = date.fromisoformat(body["from"]), date.fromisoformat(body["to"])
        if last < first:
            self._fail(400)
        if not any(span.group_id == group_id and span.valid_from <= last
                   and (span.valid_to is None or span.valid_to >= first) for span in student.spans):
            self._fail(422, "EXCUSE_STUDENT_NOT_IN_GROUP")
        for other in self.excuses.values():
            if other["student"]["id"] == student.id and date.fromisoformat(other["from"]) <= last \
                    and date.fromisoformat(other["to"]) >= first:
                self._fail(422, "EXCUSE_OVERLAP")
        excuse = {"id": _id(), "student": {"id": student.id}, "groupId": group_id, "from": body["from"],
                  "to": body["to"], "reason": body["reason"], "note": body.get("note"), "editable": True,
                  "version": 0}
        self.excuses[excuse["id"]] = excuse
        return excuse
    # ------------------------------------------------------------------ labels and notes (lane 2-5a)
    def _create_journal_label(self, query, body):
        if any(label["name"].lower() == body["name"].lower() and label["target"] == body["target"]
               for label in self.journal_labels.values()):
            self._fail(409)
        label = {"id": _id(), "scope": "COLLEGE", "target": body["target"], "name": body["name"],
                 "meaning": body["meaning"], "colorToken": body.get("colorToken"),
                 "visibleToStudent": bool(body.get("visibleToStudent")), "active": True, "position": 0,
                 "version": 0}
        self.journal_labels[label["id"]] = label
        return label

    def _member(self, group_id: str, student_id: str) -> Student:
        self._group_by_id(group_id)
        student = self._student(student_id)
        if not any(span.group_id == group_id for span in student.spans):
            self._fail(404)
        return student

    def _list_group_labels(self, group_id, query, body):
        self._group_by_id(group_id)
        return {"group": {"id": group_id}, "semester": {"id": self.semester["id"]},
                "options": [label for label in self.journal_labels.values()
                            if label["target"] == "STUDENT" and label["active"]],
                "items": [label for label in self.group_labels.values() if label["groupId"] == group_id]}

    def _create_group_label(self, group_id, query, body):
        student = self._member(group_id, body["studentId"])
        label = self.journal_labels.get(body["labelId"])
        if label is None or label["target"] != "STUDENT" or not label["active"]:
            self._fail(400)
        if self.gradebooks_created and not any(g.get("groupId") == group_id for g in self.gradebooks.values()):
            self._fail(422, "GROUP_LABEL_NO_GRADEBOOKS")
        placed = {"id": _id(), "student": {"id": student.id}, "groupId": group_id, "labelId": label["id"],
                  "name": label["name"], "groupWide": True, "editable": True,
                  "validFrom": body.get("validFrom") or self.semester["startsOn"], "validTo": body.get("validTo"),
                  "version": 0}
        self.group_labels[placed["id"]] = placed
        return placed

    def _list_notes(self, group_id, student_id, query, body):
        student = self._member(group_id, student_id)
        return {"student": {"id": student.id}, "group": {"id": group_id},
                "items": [note for note in self.notes.values()
                          if note["groupId"] == group_id and note["studentId"] == student.id]}

    def _create_note(self, group_id, student_id, query, body):
        student = self._member(group_id, student_id)
        text = (body.get("body") or "").strip()
        if not text or len(text) > 2000:
            self._fail(400)
        note = {"id": _id(), "studentId": student.id, "groupId": group_id, "body": text,
                "createdBy": "Адміністратор", "mine": True, "version": 0}
        self.notes[note["id"]] = note
        return note

    # ------------------------------------------------------------------ rating coefficients (lane 1-7a)
    def _cohort(self, query) -> tuple[str, str, int]:
        if query.get("semesterId") != self.semester["id"]:
            self._fail(404)
        course = int(query["course"])
        if not any(g["specialtyId"] == query["specialtyId"] for g in self.groups.values()):
            self._fail(404)
        return query["semesterId"], query["specialtyId"], course

    def _coefficients(self, query, body):
        semester, specialty, course = self._cohort(query)
        groups = {g["id"] for g in self.groups.values() if g["specialtyId"] == specialty and g["course"] == course}
        taught = {self.discipline_ids[g["discipline"]]: g["discipline"] for g in self.gradebooks.values()
                  if g["groupId"] in groups}
        names = {discipline_id: name for name, discipline_id in self.discipline_ids.items()}
        stored = {key[3]: row for key, row in self.coefficients.items() if key[:3] == (semester, specialty, course)}
        rows = []
        for discipline_id in sorted(set(taught) | set(stored), key=lambda d: names[d]):
            row = stored.get(discipline_id)
            rows.append({"discipline": {"id": discipline_id, "name": names[discipline_id]},
                         "coefficient": 1.0 if row is None else row["coefficient"], "stored": row is not None,
                         "version": None if row is None else row["version"],
                         "inGradebooks": discipline_id in taught})
        return {"semester": {"id": semester}, "specialty": {"id": specialty}, "course": course,
                "defaultCoefficient": 1.0, "rows": rows}

    def _update_coefficients(self, query, body):
        semester, specialty, course = self._cohort(query)
        if len(body["rows"]) > 300:
            self._fail(400)
        for change in body["rows"]:
            key = (semester, specialty, course, change["disciplineId"])
            row = self.coefficients.get(key)
            if (None if row is None else row["version"]) != change.get("version"):
                self._fail(409, "RATING_COEFFICIENT_CHANGED")
            value = change.get("coefficient")
            if value is not None and not 0 < value <= 10:
                self._fail(400)
        for change in body["rows"]:
            key = (semester, specialty, course, change["disciplineId"])
            row = self.coefficients.get(key)
            if change.get("coefficient") is None:
                self.coefficients.pop(key, None)
            elif row is None:
                self.coefficients[key] = {"coefficient": change["coefficient"], "version": 0}
            elif row["coefficient"] != change["coefficient"]:
                row.update(coefficient=change["coefficient"], version=row["version"] + 1)
        return self._coefficients(query, None)

    @staticmethod
    def _fail(status: int, code: str = ""):
        raise ApiError("FAKE", "", status, f'{{"status":{status},"code":"{code}"}}')

    # ------------------------------------------------------------------ catalog
    def _group_by_id(self, group_id: str) -> dict:
        for group in self.groups.values():
            if group["id"] == group_id:
                return group
        self._fail(404)

    def _group(self, group_id, query, body):
        return self._group_by_id(group_id)

    def _update_group(self, group_id, query, body):
        group = self._group_by_id(group_id)
        if body.get("version") != group["version"]:
            self._fail(409, "VERSION_CONFLICT")
        teacher = next((t for t in self.teachers if t["id"] == body.get("curatorTeacherId")), None)
        group["curator"] = None if teacher is None else {"id": teacher["id"], "shortName": teacher["shortName"]}
        group["version"] += 1
        return group

    def _create_subgroup(self, group_id, query, body):
        group = self._group_by_id(group_id)
        if any(s["number"] == body["number"] for s in group["subgroups"]):
            self._fail(409, "SUBGROUP_EXISTS")
        subgroup = {"id": _id(), "number": body["number"], "version": 0}
        group["subgroups"].append(subgroup)
        return subgroup

    # ------------------------------------------------------------------ contingent
    def _dto(self, student: Student, day: date | None = None) -> dict:
        day = day or self.today
        span = next((s for s in student.spans if s.covers(day)), None)
        group = None if span is None else self._group_by_id(span.group_id)
        return {"id": student.id, "lastName": student.last_name, "firstName": student.first_name,
                "middleName": student.middle_name, "recordBookNo": student.record_book_no, "email": student.email,
                "status": student.status(day), "group": None if group is None else {"id": group["id"],
                                                                                    "code": group["code"]},
                "funding": student.funding, "accountId": student.account_id, "version": student.version}

    def _detail(self, student: Student, day: date | None = None) -> dict:
        return {"student": self._dto(student, day), "memberships": [], "funding": [], "subgroups": []}

    def _create_student(self, group_id, query, body):
        self._group_by_id(group_id)
        if body["funding"] not in ("REGIONAL_ORDER", "CONTRACT", "OTHER"):
            self._fail(400)
        if body.get("recordBookNo") and any(s.record_book_no == body["recordBookNo"]
                                            for s in self.students.values()):
            self._fail(409, "RECORD_BOOK_TAKEN")
        student = Student(_id(), body["lastName"], body["firstName"], body.get("middleName"),
                          body.get("recordBookNo"), body.get("email"),
                          [Span(group_id, date.fromisoformat(body["enrolledOn"]))], body["funding"])
        self.students[student.id] = student
        return self._detail(student)

    def _list_students(self, query, body):
        needle = (query.get("q") or "").lower()
        rows = [s for s in self.students.values()
                if not needle or any(needle in (value or "").lower() for value in
                                     (s.last_name, s.first_name, s.record_book_no, s.email))]
        page, size = int(query.get("page", 0)), int(query.get("size", 20))
        if not 1 <= size <= 200:
            self._fail(400)
        items = rows[page * size:(page + 1) * size]
        return {"items": [self._dto(s) for s in items], "page": page, "size": size, "total": len(rows)}

    def _student(self, student_id: str) -> Student:
        if student_id not in self.students:
            self._fail(404)
        return self.students[student_id]

    def _student_detail(self, student_id, query, body):
        return self._detail(self._student(student_id), _day(query.get("on")))

    def _change_membership(self, student_id, query, body):
        student = self._student(student_id)
        when = date.fromisoformat(body["date"])
        span = next((s for s in student.spans if s.covers(when)), None)
        if body["action"] not in ("LEAVE", "EXPEL") or span is None:
            self._fail(422, "NOT_STUDYING")
        span.valid_to = when - timedelta(days=1)
        span.end_reason = body["action"]
        student.version += 1
        return self._detail(student)

    def _link_account(self, student_id, query, body):
        student = self._student(student_id)
        account = body["accountId"]
        if body.get("version") != student.version:
            self._fail(409, "VERSION_CONFLICT")
        if account in self.staff_accounts:
            self._fail(409, "ACCOUNT_IS_STAFF")
        if account not in STUDENT_ACCOUNTS.values():
            self._fail(422, "ACCOUNT_NOT_STUDENT")
        if any(s.account_id == account and s.id != student.id for s in self.students.values()):
            self._fail(409, "ACCOUNT_LINKED_ELSEWHERE")
        if student.account_id != account:
            student.account_id = account
            student.version += 1
        return self._detail(student)

    # ------------------------------------------------------------------ claim codes (lane 1-3b)
    def _claim_status(self, student_id, query, body):
        student = self._student(student_id)
        group = next((g["code"] for g in self.groups.values()
                      if any(span.covers(self.today) and span.group_id == g["id"] for span in student.spans)), None)
        return {"studentId": student.id, "lastName": student.last_name, "firstName": student.first_name,
                "middleName": student.middle_name, "groupCode": group, "claim": self.claims.get(student.id)}

    def _issue_claim(self, student_id, query, body):
        status = self._claim_status(student_id, query, body)
        if status["groupCode"] is None:
            self._fail(422, "STUDENT_NOT_STUDYING")
        if (status["claim"] or {}).get("state") == "USED":
            self._fail(409, "STUDENT_ALREADY_SIGNED_IN")
        claim = {"claimId": _id(), "studentId": student_id, "state": "OPEN",
                 "expiresAt": f"{self.today + timedelta(days=3)}T08:00:00Z",
                 "createdAt": f"{self.today}T08:00:00Z", "createdBy": "admin", "version": 0, "usageChecked": True}
        self.claims[student_id] = claim
        return {"claimId": claim["claimId"], "studentId": student_id, "code": "7KD2MQX4PA",
                "formattedCode": "7KD2M-QX4PA", "studentName": f"{status['lastName']} {status['firstName']}",
                "groupCode": status["groupCode"], "expiresAt": claim["expiresAt"], "version": 0}

    def _list_assignments(self, group_id, query, body):
        if query.get("semesterId") != self.semester["id"]:
            self._fail(400)
        return [row for row in self.assignments if row["group"]["id"] == group_id]

    def _assign(self, group_id, query, body):
        group = self._group_by_id(group_id)
        start = date.fromisoformat(body.get("from") or self.semester["startsOn"])
        numbers = {s["number"] for s in group["subgroups"]}
        for item in body["items"]:
            student = self._student(item["studentId"])
            if item["subgroupNumber"] not in numbers:
                self._fail(400, "SUBGROUP_UNKNOWN")
            if not any(span.group_id == group_id and span.covers(start) for span in student.spans):
                self._fail(400, "NOT_A_MEMBER")
        for item in body["items"]:
            self.assignments = [row for row in self.assignments
                                if not (row["studentId"] == item["studentId"] and row["discipline"] is None)]
            self.assignments.append({"id": _id(), "studentId": item["studentId"], "group": {"id": group_id},
                                     "discipline": None, "subgroupNumber": item["subgroupNumber"],
                                     "validFrom": start.isoformat(), "validTo": None})
        return [row for row in self.assignments if row["group"]["id"] == group_id]

    # ------------------------------------------------------------------ journal
    def _create_gradebooks(self, semester_id, query, body):
        created = 0
        for group in self.groups.values():
            if group["code"] in self.groups_without_gradebooks or any(
                    g["groupId"] == group["id"] for g in self.gradebooks.values()):
                continue
            for discipline, kind, split in self.disciplines:
                gradebook_id = _id()
                self.gradebooks[gradebook_id] = {"id": gradebook_id, "groupId": group["id"],
                                                 "discipline": discipline, "log": {},
                                                 "columns": self._columns(kind, split and self.split_discipline)}
                created += 1
        return {"semesterId": semester_id, "gradebooks": len(self.gradebooks), "sync": {"created": created}}

    def _columns(self, kind: str, split: bool) -> list[dict]:
        """Weekday pairs from the semester start to a week after today (future ones exist but are not writable)."""
        columns = []
        day = SEMESTER_START
        while day <= self.today + timedelta(days=7):
            if day.weekday() < 5:
                for pair in range(1, self.lessons_per_day + 1):
                    for subgroup in ((1, 2) if split else (0,)):
                        columns.append({"id": _id(), "kind": "LESSON", "state": "ACTIVE", "date": day.isoformat(),
                                        "pair": pair, "subgroupNumber": subgroup, "lesson": {"lessonKind": kind},
                                        "version": 0, "colour": None, "colourMeaning": None})
            day += timedelta(days=1)
        # an orphaned pair and an own column: the seed never writes them
        columns.append({"id": _id(), "kind": "LESSON", "state": "ORPHANED", "date": SEMESTER_START.isoformat(),
                        "pair": 7, "subgroupNumber": 0, "lesson": {"lessonKind": kind}})
        columns.append({"id": _id(), "kind": "CUSTOM", "state": "ACTIVE", "date": SEMESTER_START.isoformat(),
                        "pair": None, "subgroupNumber": 0, "lesson": None})
        return columns

    def _list_gradebooks(self, query, body):
        return [{"id": g["id"], "discipline": {"id": self.discipline_ids[g["discipline"]], "name": g["discipline"],
                                               "shortName": g["discipline"]}}
                for g in self.gradebooks.values() if query.get("groupId") in (None, g["groupId"])]

    def _subgroup_periods(self, student: Student) -> list[dict]:
        return [{"number": row["subgroupNumber"], "validFrom": row["validFrom"], "validTo": row["validTo"]}
                for row in self.assignments if row["studentId"] == student.id]

    def _read_gradebook(self, gradebook_id, query, body):
        gradebook = self.gradebooks.get(gradebook_id) or self._fail(404)
        members = [s for s in self.students.values() if any(span.group_id == gradebook["groupId"]
                                                            for span in s.spans)]
        columns = [dict(column, writable=self._writable(column)) for column in gradebook["columns"]]
        return {"gradebook": {"id": gradebook_id},
                "students": [{"student": {"id": s.id},
                              "memberships": [{"from": span.valid_from.isoformat(),
                                               "to": span.valid_to and span.valid_to.isoformat()}
                                              for span in s.spans if span.group_id == gradebook["groupId"]],
                              "subgroups": self._subgroup_periods(s)} for s in members],
                "columns": columns,
                "log": [dict(item) for item in gradebook["log"].values()],
                "entries": [dict(entry) for key, entry in self.entries.items() if key[0] == gradebook_id],
                "controlPeriods": [{"columnId": c["id"], "number": c["number"], "title": c["title"],
                                    "startsOn": c["startsOn"], "endsOn": c["date"]}
                                   for c in self._control_columns(gradebook)],
                "derived": self._derived(gradebook_id, gradebook, members)}

    # ------------------------------------------------------------------ lane 1-1a: control periods
    def _list_periods(self, query, body):
        return [dict(p) for p in self.calendar_periods if query.get("semesterId") in (None, p["semesterId"])]

    def _create_period(self, query, body):
        if body.get("semesterId") != self.semester["id"]:
            self._fail(400)
        if body.get("kindId") == CONTROL_PERIOD_KIND and body.get("orderNote"):
            self._fail(400)
        if not body.get("title") or body["startsOn"] > body["endsOn"]:
            self._fail(400)
        period = {"id": _id(), "semesterId": body["semesterId"], "kindId": body.get("kindId"),
                  "title": body["title"], "startsOn": body["startsOn"], "endsOn": body["endsOn"],
                  "scope": body.get("scope") or "ALL", "courses": list(body.get("courses") or []), "version": 0}
        self.calendar_periods.append(period)
        return dict(period)

    def _applies(self, period: dict, group: dict) -> bool:
        return period["scope"] == "ALL" or period["scope"] == "COURSES" and group["course"] in period["courses"]

    def _sync(self, gradebook_id, query, body):
        gradebook = self.gradebooks.get(gradebook_id) or self._fail(404)
        self.syncs.append(gradebook_id)
        group = self._group_by_id(gradebook["groupId"])
        periods = sorted((p for p in self.calendar_periods if p["kindId"] == CONTROL_PERIOD_KIND
                          and self._applies(p, group)), key=lambda p: (p["startsOn"], p["endsOn"], p["id"]))
        inserted = 0
        for book in (g for g in self.gradebooks.values() if g["groupId"] == gradebook["groupId"]):
            have = {c.get("periodId") for c in book["columns"]}
            for number, period in enumerate(periods, start=1):
                if period["id"] not in have:
                    book["columns"].append({
                        "id": _id(), "kind": "CONTROL_PERIOD", "state": "ACTIVE", "date": period["endsOn"],
                        "pair": None, "subgroupNumber": 0, "lesson": None, "title": f"КП{number}",
                        "number": number, "periodId": period["id"], "startsOn": period["startsOn"],
                        "version": 0, "colour": None, "colourMeaning": None,
                        "config": {"version": 0, "mode": "PERIOD_AUTO", "rounding": "HALF_UP", "decimals": 0,
                                   "minGrades": 1, "marked": {},
                                   "includeKinds": ["LESSON", "MODULE", "CONTROL", "LAB", "COURSE_PROJECT",
                                                    "OTHER"]}})
                    inserted += 1
        return {"groups": 1, "inserted": inserted}

    @staticmethod
    def _control_columns(gradebook: dict) -> list[dict]:
        return sorted((c for c in gradebook["columns"] if c["kind"] == "CONTROL_PERIOD"),
                      key=lambda c: c["number"])

    def _computed(self, gradebook_id: str, gradebook: dict, column: dict, student_id: str) -> dict:
        """The КП value of one student: the half-up mean of the period's pair grades, or the hand-set value."""
        start, end = column["startsOn"], column["date"]
        pairs = {c["id"] for c in gradebook["columns"] if c["kind"] == "LESSON" and start <= c["date"] <= end}
        grades = [entry["grade"] for key, entry in self.entries.items()
                  if key[0] == gradebook_id and key[1] in pairs and key[2] == student_id
                  and entry["grade"] is not None]
        computed = int(Decimal(sum(grades)) / Decimal(len(grades)) + Decimal("0.5")) if grades else None
        override = self.control_overrides.get((gradebook_id, column["id"], student_id))
        if override is not None:
            return {"status": "OVERRIDDEN", "value": override["grade"], "computed": computed,
                    "override": override}
        return {"status": "COMPUTED" if grades else "NO_GRADES", "value": computed, "computed": computed,
                "override": None}

    def _derived(self, gradebook_id: str, gradebook: dict, members: list[Student]) -> list[dict]:
        derived = []
        for column in self._control_columns(gradebook):
            for student in members:
                result = self._computed(gradebook_id, gradebook, column, student.id)
                if result["status"] == "NO_GRADES":
                    continue
                override = result["override"]
                derived.append({"columnId": column["id"], "studentId": student.id, "value": result["value"],
                                "status": result["status"], "overridden": override is not None,
                                "reason": override and override["overrideReason"]})
        return derived

    def _control_column(self, column_id: str) -> tuple[str, dict, dict]:
        gradebook, column = self._column_anywhere(column_id)
        if column["kind"] != "CONTROL_PERIOD":
            self._fail(422, "COLUMN_NOT_CONTROL_PERIOD")
        return gradebook["id"], gradebook, column

    def _computation(self, column_id, query, body):
        gradebook_id, gradebook, column = self._control_column(column_id)
        members = [s for s in self.students.values() if any(span.group_id == gradebook["groupId"]
                                                            for span in s.spans)]
        students = []
        for student in members:
            result = self._computed(gradebook_id, gradebook, column, student.id)
            override = result["override"]
            students.append({"studentId": student.id, "status": result["status"], "value": result["value"],
                             "computed": result["computed"],
                             "override": override and {"grade": override["grade"],
                                                       "reason": override["overrideReason"]},
                             "entryVersion": override and override["version"]})
        config = column["config"]
        return {"columnId": column_id, "gradebookId": gradebook_id, "number": column["number"],
                "title": column["title"], "detached": False, "mode": config["mode"],
                "includeKinds": list(config["includeKinds"]), "rounding": config["rounding"],
                "decimals": config["decimals"], "minGrades": config["minGrades"], "scale": "FIVE",
                "editable": True, "writeNeedsReason": True, "overridable": [s.id for s in members],
                "version": config["version"],
                "columns": [{"id": c["id"], "kind": c["kind"], "ticked": config["marked"].get(c["id"])}
                            for c in gradebook["columns"] if c["kind"] != "CONTROL_PERIOD"],
                "students": students}

    def _update_computation(self, column_id, query, body):
        gradebook_id, gradebook, column = self._control_column(column_id)
        if not (body.get("reason") or "").strip():
            self._fail(400, "REASON_REQUIRED")
        config = column["config"]
        if body.get("version") != config["version"]:
            self._fail(409, "stale-data")
        for change in body.get("overrides") or []:
            key = (gradebook_id, column_id, change["studentId"])
            if change.get("grade") is not None:
                if not (change.get("reason") or "").strip():
                    self._fail(422, "OVERRIDE_REASON_REQUIRED")
                if not 1 <= change["grade"] <= 5:
                    self._fail(422, "GRADE_OUT_OF_SCALE")
            current = self.control_overrides.get(key)
            if change.get("baseVersion") != (None if current is None else current["version"]):
                self._fail(409, "stale-data")
        settings = {name: body[name] for name in ("mode", "includeKinds", "rounding", "decimals", "minGrades")}
        marked = {item["columnId"]: item["included"] for item in body.get("marked") or []}
        if any(config[name] != value for name, value in settings.items()) or config["marked"] != marked:
            config.update(settings, marked=marked, version=config["version"] + 1)
        for change in body.get("overrides") or []:
            key = (gradebook_id, column_id, change["studentId"])
            current = self.control_overrides.get(key)
            if change.get("grade") is None:
                self.control_overrides.pop(key, None)
            else:
                self.control_overrides[key] = {"grade": change["grade"], "overrideReason": change["reason"],
                                               "version": 0 if current is None else current["version"] + 1}
        return self._computation(column_id, query, None)

    # ------------------------------------------------------------------ wave 1f: topic, colour, scale
    def _column_anywhere(self, column_id: str) -> tuple[dict, dict]:
        for gradebook in self.gradebooks.values():
            for column in gradebook["columns"]:
                if column["id"] == column_id:
                    return gradebook, column
        self._fail(404)

    def _write_topic(self, column_id, query, body):
        gradebook, column = self._column_anywhere(column_id)
        if column["kind"] != "LESSON":
            self._fail(422, "COLUMN_NOT_LESSON")
        if not (body.get("reason") or "").strip():
            self._fail(400, "REASON_REQUIRED")
        current = gradebook["log"].get(column_id)
        if body.get("version") != (None if current is None else current["version"]):
            self._fail(409, "stale-data")
        if len(body.get("topic") or "") > 500:
            self._fail(400)
        item = {"columnId": column_id, "topic": (body.get("topic") or "").strip() or None,
                "version": 0 if current is None else current["version"] + 1}
        gradebook["log"][column_id] = item
        return item

    def _paint_column(self, gradebook_id, column_id, query, body):
        gradebook = self.gradebooks.get(gradebook_id) or self._fail(404)
        column = next((c for c in gradebook["columns"] if c["id"] == column_id), None) or self._fail(404)
        if not (body.get("reason") or "").strip():
            self._fail(400, "REASON_REQUIRED")
        if body.get("kind") != column["kind"] or any(key in body for key in ("title", "date", "subgroupNumber")):
            self._fail(400)
        if body.get("version") != column["version"]:
            self._fail(409, "stale-data")
        if body.get("colour") is not None:
            column["colour"] = body["colour"] or None
        if body.get("colourMeaning") is not None:
            column["colourMeaning"] = body["colourMeaning"] or None
        if column["colour"] is None:
            column["colourMeaning"] = None
        column["version"] += 1
        return dict(column)

    def _discipline_scales(self, query, body):
        names = {value: key for key, value in self.discipline_ids.items()}
        return [dict(row, discipline={"id": discipline_id, "name": names[discipline_id]})
                for discipline_id, row in self.discipline_scales.items()]

    def _set_discipline_scale(self, discipline_id, query, body):
        name = next((key for key, value in self.discipline_ids.items() if value == discipline_id), None)
        if name is None:
            self._fail(404)
        current = self.discipline_scales.get(discipline_id)
        if body.get("version") != (None if current is None else current["version"]):
            self._fail(409, "stale-data")
        graded = {key[0] for key, entry in self.entries.items() if entry.get("grade") is not None}
        pinned = sum(1 for g in self.gradebooks.values() if g["discipline"] == name and g["id"] in graded)
        row = {"gradeScale": body.get("gradeScale"), "version": 0 if current is None else current["version"] + 1}
        self.discipline_scales[discipline_id] = row
        return dict(row, discipline={"id": discipline_id, "name": name}, pinnedGradebooks=pinned)

    def _writable(self, column: dict) -> bool:
        return column["state"] == "ACTIVE" and date.fromisoformat(column["date"]) <= self.today

    def _in_column(self, student: Student, gradebook: dict, column: dict) -> bool:
        day = date.fromisoformat(column["date"])
        if not any(span.group_id == gradebook["groupId"] and span.covers(day) for span in student.spans):
            return False
        if not column["subgroupNumber"]:
            return True
        return any(row["subgroupNumber"] == column["subgroupNumber"] for row in self.assignments
                   if row["studentId"] == student.id and date.fromisoformat(row["validFrom"]) <= day)

    def _batch(self, gradebook_id, query, body):
        gradebook = self.gradebooks.get(gradebook_id) or self._fail(404)
        if not (body.get("reason") or "").strip():
            self._fail(400, "REASON_REQUIRED")
        if not 1 <= len(body["ops"]) <= 500:
            self._fail(400)
        self.batch_sizes.append(len(body["ops"]))
        columns = {column["id"]: column for column in gradebook["columns"]}
        results = []
        for op in body["ops"]:
            results.append(self._apply(gradebook_id, gradebook, columns, op))
        return {"revision": 1, "results": results}

    def _apply(self, gradebook_id: str, gradebook: dict, columns: dict, op: dict) -> dict:
        def rejected(code: str) -> dict:
            return {"opId": op["opId"], "status": "REJECTED", "problem": {"code": code, "detail": "…"}}

        if op["opId"] in self.ops:
            return {"opId": op["opId"], "status": "DUPLICATE"}
        column = columns.get(op["columnId"])
        if column is None:
            return rejected("COLUMN_NOT_FOUND")
        if column["id"] in self.reject_codes:
            return rejected(self.reject_codes[column["id"]])
        if not self._writable(column):
            return rejected("PAIR_NOT_STARTED")
        student = self.students.get(op["studentId"])
        if student is None or not self._in_column(student, gradebook, column):
            return rejected("STUDENT_NOT_IN_GRADEBOOK")
        key = (gradebook_id, op["columnId"], op["studentId"])
        if "baseVersion" in op and op["baseVersion"] is None and key in self.entries:
            return {"opId": op["opId"], "status": "CONFLICT", "problem": {"code": "ENTRY_CHANGED"}}
        grade = op.get("grade")
        if grade is not None and not 1 <= grade <= 5:
            return rejected("GRADE_OUT_OF_SCALE")
        mark = op.get("markCode")
        if mark is not None and mark not in MARKS:
            return rejected("MARK_UNKNOWN")
        self.entries[key] = {"columnId": op["columnId"], "studentId": op["studentId"], "grade": grade,
                             "markId": MARKS.get(mark), "version": 0}
        self.ops.add(op["opId"])
        return {"opId": op["opId"], "status": "APPLIED"}

    # ------------------------------------------------------------------ /api/me of a demo account
    def me(self, account_id: str) -> dict:
        student = next((s for s in self.students.values() if s.account_id == account_id), None)
        if student is None:
            return {"id": account_id, "roles": ["STUDENT"]}
        if account_id in self.account_groups:
            code = self.account_groups[account_id]
        else:
            group = self._dto(student)["group"]
            code = group and group["code"]
        return {"id": account_id, "roles": ["STUDENT"],
                "extensions": {"student": {"id": student.id, "groupCode": code}}}


class AccountClient:
    def __init__(self, core: FakeCore, account_id: str):
        self.core = core
        self.account_id = account_id

    def get(self, path: str):
        if path != "/api/me":
            raise ApiError("GET", path, 403, '{"status":403}')
        return self.core.me(self.account_id)


class TeacherClient:
    """A demo teacher (lane 3-8a): only «Мої класи» and its create, the way core answers them on the fake provider."""

    def __init__(self, core: FakeCore, key: str):
        self.core = core
        self.key = key

    def _rows(self) -> list[dict]:
        group = self.core.groups["4КІ1"]
        return [{"gradebookId": gid, "group": {"id": group["id"], "code": group["code"]},
                 "role": "OWNER" if self.key == CLASSROOM_OWNER else "CURATOR",
                 "canManage": self.key == CLASSROOM_OWNER, "link": copy.deepcopy(self.core.classroom_links.get(gid))}
                for gid, gradebook in self.core.gradebooks.items() if gradebook["groupId"] == group["id"]]

    def get(self, path: str):
        if urlsplit(path).path != "/api/me/classroom":
            raise ApiError("GET", path, 403, '{"status":403}')
        return {"provider": self.core.classroom_provider, "demo": True, "rows": self._rows()}

    def post(self, path: str, body=None):
        if path != "/api/me/classroom/create" or self.key != CLASSROOM_OWNER:
            raise ApiError("POST", path, 403, '{"status":403}')
        self.core.writes.append(("POST", path))
        results = []
        for gid in body["gradebookIds"]:
            if gid in self.core.classroom_links:
                results.append({"gradebookId": gid, "status": "ALREADY_LINKED"})
                continue
            self.core.classroom_links[gid] = {"courseId": str(100000000000 + len(self.core.classroom_links)),
                                              "demo": True}
            results.append({"gradebookId": gid, "status": "CREATED"})
        count = {status: sum(r["status"] == status for r in results) for status in ("CREATED", "ALREADY_LINKED")}
        return {"created": count["CREATED"], "linked": 0, "alreadyLinked": count["ALREADY_LINKED"], "failed": 0,
                "results": results}
