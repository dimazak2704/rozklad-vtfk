"""An in-memory stand-in for the core endpoints the diploma seed calls, for the offline tests (``test_steps.py``).

It keeps the rules the seed relies on, as core implements them: paged student search over name, record book number
and e-mail; status on a date derived from membership spans (EXPEL/LEAVE end the span the day before); the default
subgroup assignment only for members; group PUT with optimistic ``version``; the account link with ``version`` and
the 409/422 cases of lane 0b-2b; lane 1-7a: rating coefficients per semester × specialty × course with a version
per row; gradebook columns writable only from their date on; batch ops with ``opId``
dedup, ``baseVersion: null`` conflicts and the reason required for ADMIN; wave 1f: the pair topic PUT with the row
``version``, the colour-only column PUT with the column ``version`` and the discipline default scale (stored rows
only, pinning counted for gradebooks with grades). Every write is recorded in ``writes`` so a test can assert that a
second run writes nothing.
"""
from __future__ import annotations

import copy
import re
import uuid
from dataclasses import dataclass, field
from datetime import date, timedelta
from urllib.parse import parse_qs, urlsplit

from client import ApiError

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


class FakeCore:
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
        self.assist_purposes: dict[str, dict] = {
            purpose: {"enabled": purpose in ASSIST_DEFAULT_ON, "version": 0} for purpose in ASSIST_PURPOSES}
        # lane 1-7a: rating coefficients by (semester, specialty, course, discipline id)
        self.coefficients: dict[tuple[str, str, int, str], dict] = {}

    # ------------------------------------------------------------------ the client interface
    def account(self, key: str) -> "AccountClient":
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
            (("POST", f"/api/admin/journal/semesters/{uid}/gradebooks"), self._create_gradebooks),
            (("GET", "/api/admin/journal/gradebooks"), self._list_gradebooks),
            (("GET", f"/api/me/journal/gradebooks/{uid}"), self._read_gradebook),
            (("POST", f"/api/me/journal/gradebooks/{uid}/entries/batch"), self._batch),
            (("PUT", f"/api/me/journal/gradebooks/{uid}/columns/{uid}"), self._paint_column),
            (("PUT", f"/api/me/journal/columns/{uid}/log"), self._write_topic),
            (("GET", "/api/admin/journal/discipline-grade-scales"), self._discipline_scales),
            (("PUT", f"/api/admin/journal/discipline-grade-scales/{uid}"), self._set_discipline_scale),
            (("GET", "/api/admin/assist/purposes"), self._assist_purposes),
            (("PUT", "/api/admin/assist/purposes"), self._update_assist_purposes),
            (("GET", "/api/admin/rating/coefficients"), self._coefficients),
            (("PUT", "/api/admin/rating/coefficients"), self._update_coefficients),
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
                "entries": [dict(entry) for key, entry in self.entries.items() if key[0] == gradebook_id]}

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
