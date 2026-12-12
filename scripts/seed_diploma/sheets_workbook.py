#!/usr/bin/env python3
"""A messy «old Google Sheets journal» of one demo gradebook, for the Sheets migration walk (A-01, lanes 3-5a/3-5b).

The committed workbooks in ``testdata/sheets`` carry their own generated names, so on the stand their students come
back unmatched. This tool reads a seeded gradebook through the API and writes a CSV of the same group with the habits
of a hand-kept Sheets journal:

- a «№» column, the student column, then one column per held pair with dates written as «24.вер.», «01.Жов»,
  «09.13» or «07.10»;
- one pair left unwritten, one header written a day off (a swapped pair: the timetable step places it), one column
  nobody can place («Л.р.?»), a «КП1» column and an average «Сер.»;
- one surname with a typo, one row as «Прізвище І. П.», a repeated row at the end and one name not in the group
  (a generated one).

Nothing is written to the stand. Names are the stand's synthetic demo students. The file is meant for the session's
temp directory, not the repository.

Usage (stand running and seeded):
  python scripts/seed_diploma/sheets_workbook.py --out /tmp/journal-4ki1.csv            # 4КІ1, first gradebook
  python scripts/seed_diploma/sheets_workbook.py --group 4КІ1 --discipline СТП --out …
"""
from __future__ import annotations

import argparse
import csv
import random
import sys
from datetime import date, timedelta
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

import names  # noqa: E402

SEED = 3_505
MONTHS_SHORT = ("січ", "лют", "бер", "кві", "тра", "чер", "лип", "сер", "вер", "жов", "лис", "гру")
UNKNOWN_HEADER = "Л.р.?"
BLANK_SHARE = 0.55
ABSENT_SHARE = 0.08


def header_for(day: date, style: int) -> str:
    """The date the way teachers type it in Sheets, four habits in turn."""
    month = MONTHS_SHORT[day.month - 1]
    if style == 0:
        return f"{day.day}.{month}."
    if style == 1:
        return f"{day.day:02d}.{month.capitalize()}"
    if style == 2:
        return f"{day.month:02d}.{day.day:02d}"
    return f"{day.day:02d}.{day.month:02d}"


def held_lessons(gradebook: dict, today: date) -> list[dict]:
    """Active whole-group or subgroup pairs up to the stand date, oldest first, one per date and pair."""
    seen: set[tuple[str, int]] = set()
    lessons = []
    columns = sorted((c for c in gradebook["columns"] if c["kind"] == "LESSON" and c["state"] == "ACTIVE"
                      and date.fromisoformat(c["date"]) <= today),
                     key=lambda c: (c["date"], c.get("pair") or 0, c.get("subgroupNumber") or 0))
    for column in columns:
        key = (column["date"], column.get("pair") or 0)
        if key not in seen:
            seen.add(key)
            lessons.append(column)
    return lessons


def initials(student: dict) -> str:
    middle = student.get("middleName") or ""
    return f"{student['lastName']} {student['firstName'][:1]}. {middle[:1]}.".replace(" .", "").strip()


def typo(word: str) -> str:
    """Two inner letters swapped: «Коваленко» -> «Ковлаенко»."""
    if len(word) < 5:
        return word + word[-1]
    return word[:3] + word[4] + word[3] + word[5:]


def build_rows(gradebook: dict, today: date, seed: int = SEED) -> list[list[str]]:
    """The sheet as rows of text, the header first."""
    rng = random.Random(seed)
    # students still in the group: a sheet kept by hand drops the ones who left
    students = [row["student"] for row in sorted(gradebook["students"], key=lambda r: r["position"])
                if row.get("memberTo") is None]
    if len(students) < 4:
        raise ValueError("У журналі замало студентів для зразка (потрібно хоча б 4).")
    lessons = held_lessons(gradebook, today)
    if len(lessons) < 4:
        raise ValueError("У журналі замало проведених пар до дати стенда (потрібно хоча б 4).")

    skipped = lessons[len(lessons) // 3]          # a pair the teacher never wrote down
    shifted = lessons[(2 * len(lessons)) // 3]    # written a day off: the timetable step has to move it
    header = ["№", "ПІБ"]
    dates: list[date | None] = []
    style = 0
    for lesson in lessons:
        if lesson is skipped:
            continue
        day = date.fromisoformat(lesson["date"])
        if lesson is shifted:
            day += timedelta(days=1)
        header.append(header_for(day, style % 4))
        dates.append(day)
        style += 1
    unknown_at = len(header) - 2
    header.insert(unknown_at, UNKNOWN_HEADER)
    dates.insert(unknown_at - 2, None)
    header += ["КП1", "Сер."]

    max_grade = ((gradebook.get("scale") or {}).get("max")) or 5
    names_in_sheet = [s["fullName"] for s in students]
    names_in_sheet[1] = f"{typo(students[1]['lastName'])} {students[1]['firstName']}"
    names_in_sheet[2] = initials(students[2])
    taken = {(s["lastName"], s["firstName"]) for s in students}
    stranger = next(p for p in (names.person(rng, rng.random() < 0.5) for _ in range(200))
                    if (p.last_name, p.first_name) not in taken)
    names_in_sheet.append(stranger.full_name)

    rows = [header]
    for number, name in enumerate(names_in_sheet, start=1):
        cells = []
        for _ in dates:
            roll = rng.random()
            cells.append("" if roll < BLANK_SHARE else "н" if roll < BLANK_SHARE + ABSENT_SHARE
                         else str(rng.randint(max(2, max_grade - 3), max_grade)))
        numbers = [int(v) for v in cells if v.isdigit()]
        average = f"{sum(numbers) / len(numbers):.1f}".replace(".", ",") if numbers else ""
        kp = str(round(sum(numbers) / len(numbers))) if numbers else ""
        rows.append([str(number), name, *cells, kp, average])
    # the same student again at the bottom: its values fill the first row's gaps
    first = rows[1]
    repeat = [str(len(rows)), first[1]] + ["" if value else str(rng.randint(3, max_grade)) if rng.random() < 0.2 else ""
                                           for value in first[2:-2]] + ["", ""]
    rows.append(repeat)
    return rows


def write_csv(rows: list[list[str]], out: Path) -> None:
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", encoding="utf-8", newline="") as handle:
        csv.writer(handle).writerows(rows)


def find_gradebook(client, group_code: str, discipline: str | None) -> dict:
    groups = {group["code"]: group["id"] for group in client.get("/api/public/groups")}
    if group_code not in groups:
        raise SystemExit(f"Групи {group_code} немає: спершу scripts/dev-stack.sh seed.")
    semesters = client.get("/api/admin/semesters")
    semesters = semesters["items"] if isinstance(semesters, dict) else semesters
    active = [s for s in semesters if s.get("active")]
    if not active:
        raise SystemExit("Немає активного семестру: спершу scripts/dev-stack.sh seed.")
    summaries = client.get(f"/api/admin/journal/gradebooks?semesterId={active[0]['id']}&groupId={groups[group_code]}")
    if discipline:
        summaries = [s for s in summaries if discipline.lower() in (s["discipline"]["shortName"].lower(),
                                                                   s["discipline"]["name"].lower())]
    if not summaries:
        raise SystemExit(f"Журналу {discipline or ''} групи {group_code} немає: спершу scripts/dev-stack.sh seed-diploma.")
    return client.get(f"/api/me/journal/gradebooks/{summaries[0]['id']}")


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="A messy Sheets journal CSV of one demo gradebook")
    parser.add_argument("--group", default="4КІ1")
    parser.add_argument("--discipline", help="short or full discipline name; the first gradebook when empty")
    parser.add_argument("--out", required=True, type=Path, help="CSV path (use a temp directory)")
    args = parser.parse_args(argv)

    import client as seed_client
    values = seed_client.credentials()
    admin = seed_client.admin_client(values)
    today = date.fromisoformat(admin.get("/api/public/meta")["today"])
    gradebook = find_gradebook(admin, args.group, args.discipline)
    rows = build_rows(gradebook, today)
    write_csv(rows, args.out)
    summary = gradebook["gradebook"]
    print(f"{args.out}: {summary['discipline']['shortName']} {summary['group']['code']}, "
          f"{len(rows) - 1} рядків, {len(rows[0])} стовпців (журнал {summary['id']})")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
