"""Offline checks of the messy Sheets journal generator: python -m unittest discover -s scripts/seed_diploma."""
from __future__ import annotations

import csv
import sys
import tempfile
import unittest
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import sheets_workbook as sw  # noqa: E402

TODAY = date(2026, 11, 19)
STUDENTS = [("Бондаренко", "Андрій", "Олексійович"), ("Гончаренко", "Ірина", "Петрівна"),
            ("Гуменюк", "Богдан", "Юрійович"), ("Дячук", "Софія", "Іванівна"), ("Ковальчук", "Оксана", "Сергіївна")]


def gradebook(lessons: int = 9, left: bool = False) -> dict:
    start = date(2026, 9, 1)
    students = []
    for position, (last, first, middle) in enumerate(STUDENTS, start=1):
        students.append({"position": position, "memberTo": "2026-10-01" if left and position == 5 else None,
                         "student": {"id": f"s{position}", "lastName": last, "firstName": first, "middleName": middle,
                                     "fullName": f"{last} {first} {middle}"}})
    columns = [{"id": f"c{i}", "kind": "LESSON", "state": "ACTIVE", "date": (start + timedelta(days=7 * i)).isoformat(),
                "pair": 2, "subgroupNumber": 0} for i in range(lessons)]
    columns.append({"id": "future", "kind": "LESSON", "state": "ACTIVE", "date": "2026-12-20", "pair": 1, "subgroupNumber": 0})
    columns.append({"id": "kp", "kind": "CONTROL_PERIOD", "state": "ACTIVE", "date": "2026-10-20", "pair": None, "subgroupNumber": 0})
    return {"gradebook": {}, "students": students, "columns": columns, "scale": {"max": 5}}


class SheetsWorkbookTest(unittest.TestCase):

    def test_header_habits(self):
        day = date(2026, 9, 24)
        self.assertEqual([sw.header_for(day, s) for s in range(4)], ["24.вер.", "24.Вер", "09.24", "24.09"])

    def test_the_sheet_has_the_messy_habits(self):
        rows = sw.build_rows(gradebook(), TODAY)
        header = rows[0]
        self.assertEqual(header[:2], ["№", "ПІБ"])
        self.assertEqual(header[-2:], ["КП1", "Сер."])
        self.assertIn(sw.UNKNOWN_HEADER, header)
        # one pair unwritten: 9 held pairs → 8 dated columns + the unknown one; the future pair is not there
        self.assertEqual(len(header), 2 + 8 + 1 + 2)
        self.assertTrue(all(len(row) == len(header) for row in rows))
        names = [row[1] for row in rows[1:]]
        self.assertEqual(names[0], "Бондаренко Андрій Олексійович")
        self.assertNotIn("Гончаренко", names[1])             # the typo
        self.assertEqual(names[2], "Гуменюк Б. Ю.")           # initials
        self.assertEqual(names[-1], names[0])                  # the repeated row
        self.assertNotIn(names[-2].split(" ")[0], {s[0] for s in STUDENTS})  # a stranger
        values = {cell for row in rows[1:] for cell in row[2:-2]}
        self.assertTrue(values <= {"", "н", "2", "3", "4", "5"})

    def test_the_same_seed_gives_the_same_sheet(self):
        self.assertEqual(sw.build_rows(gradebook(), TODAY), sw.build_rows(gradebook(), TODAY))

    def test_students_who_left_are_not_in_the_sheet(self):
        rows = sw.build_rows(gradebook(left=True), TODAY)
        self.assertFalse(any(row[1].startswith("Ковальчук") for row in rows[1:]))

    def test_too_few_pairs_is_refused_in_ukrainian(self):
        with self.assertRaisesRegex(ValueError, "замало проведених пар"):
            sw.build_rows(gradebook(lessons=3), TODAY)

    def test_csv_round_trip(self):
        rows = sw.build_rows(gradebook(), TODAY)
        with tempfile.TemporaryDirectory() as tmp:
            out = Path(tmp) / "journal.csv"
            sw.write_csv(rows, out)
            with out.open(encoding="utf-8", newline="") as handle:
                self.assertEqual(list(csv.reader(handle)), rows)


if __name__ == "__main__":
    unittest.main()
