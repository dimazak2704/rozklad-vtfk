"""Offline checks of the generated demo contingent: python -m unittest discover -s scripts/seed_diploma."""
from __future__ import annotations

import random
import sys
import unittest
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

import names  # noqa: E402
import roster  # noqa: E402

FEMALE_PATRONYMIC_ENDINGS = ("івна", "ївна")
MALE_PATRONYMIC_ENDINGS = ("ович", "йович")


class NamesTest(unittest.TestCase):

    def test_the_same_seed_gives_the_same_names(self):
        first = names.group_names(random.Random(7), 30)
        second = names.group_names(random.Random(7), 30)
        self.assertEqual(first, second)
        self.assertNotEqual(first, names.group_names(random.Random(8), 30))

    def test_a_group_has_no_duplicate_full_or_short_names(self):
        people = names.group_names(random.Random(1), 32)
        self.assertEqual(len({p.full_name for p in people}), 32)
        self.assertEqual(len({(p.last_name, p.first_name) for p in people}), 32)

    def test_every_part_of_a_name_agrees_in_gender(self):
        people = names.group_names(random.Random(3), 32, female_share=0.5)
        feminine = {pair[1] for pair in names.SURNAMES}
        masculine = {pair[0] for pair in names.SURNAMES}
        for person in people:
            if person.female:
                self.assertIn(person.first_name, names.FEMALE_FIRST_NAMES)
                self.assertTrue(person.middle_name.endswith(FEMALE_PATRONYMIC_ENDINGS), person)
                self.assertIn(person.last_name, feminine)
            else:
                self.assertIn(person.first_name, names.MALE_FIRST_NAMES)
                self.assertTrue(person.middle_name.endswith(MALE_PATRONYMIC_ENDINGS), person)
                self.assertIn(person.last_name, masculine)

    def test_adjectival_surnames_change_their_ending_for_women(self):
        self.assertIn(("Яворський", "Яворська"), names.SURNAMES)
        woman = names.PersonName("Яворська", "Олена", "Петрівна", True)
        self.assertEqual(woman.full_name, "Яворська Олена Петрівна")

    def test_too_many_names_for_the_lists_is_an_error(self):
        with self.assertRaises(ValueError):
            names.group_names(random.Random(1), 100_000)
        with self.assertRaises(ValueError):
            names.group_names(random.Random(1), -1)
        self.assertEqual(names.group_names(random.Random(1), 0), [])

    def test_transliteration_and_demo_e_mail(self):
        self.assertEqual(names.transliterate("Кравчук"), "kravchuk")
        self.assertEqual(names.transliterate("Щербак-Ющенко"), "shcherbakiushchenko")
        self.assertEqual(names.transliterate("4КІ1"), "4ki1")
        person = names.PersonName("Савчук", "Яна", "Ігорівна", True)
        email = names.demo_email(person, "4КІ1", 7)
        self.assertEqual(email, "savchuk.iana.4ki1-07@demo.rozklad.local")
        self.assertTrue(email.isascii())
        self.assertTrue(names.is_demo_email(email.upper()))
        self.assertFalse(names.is_demo_email("someone@vtc.edu.ua"))
        self.assertFalse(names.is_demo_email(None))


class RosterTest(unittest.TestCase):

    def setUp(self):
        self.plan = roster.plan_all()

    def test_the_plan_is_deterministic(self):
        self.assertEqual(self.plan, roster.plan_all())

    def test_groups_and_sizes_match_the_roadmap(self):
        self.assertEqual(roster.GROUPS[0].code, "4КІ1")
        self.assertTrue(3 <= len(roster.GROUPS) <= 4)
        sizes = Counter(student.group for student in self.plan)
        for group in roster.GROUPS:
            self.assertTrue(25 <= sizes[group.code] <= 32, group)

    def test_record_books_and_e_mails_are_unique_and_demo_only(self):
        self.assertEqual(len({s.record_book_no for s in self.plan}), len(self.plan))
        self.assertEqual(len({s.email for s in self.plan}), len(self.plan))
        self.assertTrue(all(names.is_demo_email(s.email) for s in self.plan))
        self.assertTrue(all(len(s.record_book_no) <= 32 and len(s.email) <= 254 for s in self.plan))

    def test_demo_accounts_sit_where_the_stand_expects_them(self):
        accounts = {s.account: s for s in self.plan if s.account}
        self.assertEqual(set(accounts), {"STUDENT1", "STUDENT2", "STUDENT3"})
        self.assertEqual((accounts["STUDENT1"].group, accounts["STUDENT1"].subgroup), ("4КІ1", 1))
        self.assertFalse(accounts["STUDENT1"].at_risk)
        self.assertGreaterEqual(accounts["STUDENT1"].habits.grade_mean, 4.0)
        self.assertEqual((accounts["STUDENT2"].group, accounts["STUDENT2"].subgroup), ("4КІ1", 2))
        self.assertTrue(accounts["STUDENT2"].at_risk)
        self.assertEqual(accounts["STUDENT3"].group, "3КІ1")
        self.assertTrue(all(not (s.expel or s.leave) for s in accounts.values()))

    def test_first_group_has_three_at_risk_one_expelled_and_one_on_leave(self):
        first = [s for s in self.plan if s.group == "4КІ1"]
        self.assertEqual(sum(s.at_risk for s in first), 3)
        self.assertEqual(sum(s.expel for s in first), 1)
        self.assertEqual(sum(s.leave for s in first), 1)
        self.assertFalse(any(s.expel and s.leave for s in first))
        self.assertFalse(any((s.expel or s.leave) for s in self.plan if s.group != "4КІ1"))

    def test_at_risk_students_skip_more_and_grade_lower(self):
        risky = [s.habits for s in self.plan if s.at_risk]
        steady = [s.habits for s in self.plan if not s.at_risk]
        self.assertLess(max(h.grade_mean for h in risky), min(h.grade_mean for h in steady))
        self.assertGreater(min(h.skip_day for h in risky), max(h.skip_day for h in steady))

    def test_funding_is_a_mix_and_subgroups_are_both_used(self):
        funding = Counter(s.funding for s in self.plan)
        self.assertGreater(funding[roster.FUNDING_REGIONAL], funding[roster.FUNDING_CONTRACT])
        self.assertGreater(funding[roster.FUNDING_CONTRACT], 0)
        for group in roster.GROUPS:
            self.assertEqual({s.subgroup for s in self.plan if s.group == group.code}, {1, 2})


if __name__ == "__main__":
    unittest.main()
