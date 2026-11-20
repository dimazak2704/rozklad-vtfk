"""The demo contingent as a pure, deterministic plan: which groups, which students, their roles and habits.

Steps never keep state between runs: each one rebuilds this plan from ``SEED`` and matches it against what the
server already holds (by record book number, then e-mail). That is what makes every step idempotent and lets a
step run alone (``run.py w0b_7_journal``).
"""
from __future__ import annotations

import random
from dataclasses import dataclass
from datetime import date, timedelta

import names

SEED = 20261120

FUNDING_REGIONAL = "REGIONAL_ORDER"
FUNDING_CONTRACT = "CONTRACT"
FUNDING_OTHER = "OTHER"

# Academic changes, as offsets from the semester start (applied only when the date is not after the stand date).
EXPEL_AFTER_DAYS = 41      # 12.10 for a semester starting on 01.09
LEAVE_AFTER_DAYS = 62      # 02.11


@dataclass(frozen=True)
class GroupPlan:
    code: str
    size: int
    curator: str | None        # teacher short name in the catalog
    at_risk: int               # how many students skip a lot and get 2s


# 4КІ1 first: the curator, student1 and student2 live there (ROADMAP §3, lane 0b-7).
GROUPS: tuple[GroupPlan, ...] = (
    GroupPlan("4КІ1", 30, "Кренцін", 3),
    GroupPlan("4КІ2", 27, "Непийвода", 2),
    GroupPlan("3КІ1", 26, None, 2),
)


@dataclass(frozen=True)
class Habits:
    """How a student's journal looks: the usual grade, how often they miss a pair or a whole day, are late."""
    grade_mean: float
    grade_spread: float
    skip_day: float
    skip_pair: float
    late: float


@dataclass(frozen=True)
class StudentPlan:
    group: str
    index: int                     # 1-based position in the generated roster; part of the record book number
    name: names.PersonName
    funding: str
    subgroup: int                  # default subgroup (1 or 2) when the group is split
    at_risk: bool
    expel: bool
    leave: bool
    account: str | None            # demo account key: STUDENT1, STUDENT2, STUDENT3
    habits: Habits

    @property
    def record_book_no(self) -> str:
        return f"{self.group}/{self.index:02d}"

    @property
    def email(self) -> str:
        return names.demo_email(self.name, self.group, self.index)


# student1 is the demo's good student: steady 4s and 5s, hardly ever absent.
STEADY = Habits(grade_mean=4.4, grade_spread=0.5, skip_day=0.01, skip_pair=0.01, late=0.01)


def _funding(rng: random.Random) -> str:
    roll = rng.random()
    if roll < 0.70:
        return FUNDING_REGIONAL
    return FUNDING_CONTRACT if roll < 0.95 else FUNDING_OTHER


def _habits(rng: random.Random, at_risk: bool) -> Habits:
    if at_risk:
        return Habits(grade_mean=rng.uniform(2.2, 2.8), grade_spread=0.7, skip_day=rng.uniform(0.14, 0.20),
                      skip_pair=rng.uniform(0.10, 0.16), late=rng.uniform(0.04, 0.08))
    return Habits(grade_mean=rng.uniform(3.0, 4.8), grade_spread=rng.uniform(0.4, 0.8),
                  skip_day=rng.uniform(0.0, 0.03), skip_pair=rng.uniform(0.01, 0.04), late=rng.uniform(0.0, 0.03))


def plan_group(group: GroupPlan) -> list[StudentPlan]:
    """The roster of one group. Roles by position: in 4КІ1 #1 is ``student1`` (subgroup 1, steady), #2 is
    ``student2`` (subgroup 2, at risk); the first group's last two are expelled and on academic leave; in 3КІ1
    #1 is ``student3``."""
    rng = random.Random(f"{SEED}:{group.code}")
    people = names.group_names(rng, group.size)
    first_group = group.code == GROUPS[0].code
    at_risk = set(range(2, 2 + group.at_risk)) if first_group else set(range(3, 3 + group.at_risk))
    result = []
    for position, person in enumerate(people, start=1):
        account = None
        subgroup = 1 if position <= (group.size + 1) // 2 else 2
        if first_group and position == 1:
            account = "STUDENT1"
        elif first_group and position == 2:
            account, subgroup = "STUDENT2", 2
        elif group.code == "3КІ1" and position == 1:
            account = "STUDENT3"
        risky = position in at_risk
        habits = STEADY if account == "STUDENT1" else _habits(rng, risky)
        expel = first_group and position == group.size - 1
        leave = first_group and position == group.size
        result.append(StudentPlan(group.code, position, person, _funding(rng), subgroup, risky, expel, leave,
                                  account, habits))
    return result


def plan_all() -> list[StudentPlan]:
    return [student for group in GROUPS for student in plan_group(group)]


def by_record_book() -> dict[str, StudentPlan]:
    return {student.record_book_no: student for student in plan_all()}


def expel_date(semester_start: date) -> date:
    return semester_start + timedelta(days=EXPEL_AFTER_DAYS)


def leave_date(semester_start: date) -> date:
    return semester_start + timedelta(days=LEAVE_AFTER_DAYS)
