"""Synthetic Ukrainian-looking student names for the diploma demo seed.

Every name is generated from the built-in lists below: a surname (with its feminine form where Ukrainian grammar
changes it), a first name and a patronymic built from a father's name, all agreeing in gender. The lists hold
common words, not people; nothing here is copied from a real roster. E-mails live in the reserved demo domain
``demo.rozklad.local`` so a demo student can never be confused with a real one.

Generation is deterministic: the same ``random.Random`` state gives the same names.
"""
from __future__ import annotations

import random
from dataclasses import dataclass

DEMO_EMAIL_DOMAIN = "demo.rozklad.local"

# (masculine, feminine): -енко, -ук, -ник and similar keep one form; adjectival surnames change the ending.
SURNAMES: tuple[tuple[str, str], ...] = (
    ("Бондаренко", "Бондаренко"), ("Гордієнко", "Гордієнко"), ("Даниленко", "Даниленко"),
    ("Демченко", "Демченко"), ("Зінченко", "Зінченко"), ("Карпенко", "Карпенко"), ("Кузьменко", "Кузьменко"),
    ("Литвиненко", "Литвиненко"), ("Мартиненко", "Мартиненко"), ("Нестеренко", "Нестеренко"),
    ("Онищенко", "Онищенко"), ("Пилипенко", "Пилипенко"), ("Руденко", "Руденко"), ("Сидоренко", "Сидоренко"),
    ("Тимошенко", "Тимошенко"), ("Харченко", "Харченко"), ("Яковенко", "Яковенко"), ("Гнатюк", "Гнатюк"),
    ("Данилюк", "Данилюк"), ("Гуменюк", "Гуменюк"), ("Кравчук", "Кравчук"), ("Мельничук", "Мельничук"),
    ("Остапчук", "Остапчук"), ("Павлюк", "Павлюк"), ("Савчук", "Савчук"), ("Семенюк", "Семенюк"),
    ("Тарасюк", "Тарасюк"), ("Юрчук", "Юрчук"), ("Яцюк", "Яцюк"), ("Олійник", "Олійник"),
    ("Мірошник", "Мірошник"), ("Бондар", "Бондар"), ("Гончар", "Гончар"), ("Коваль", "Коваль"),
    ("Мороз", "Мороз"), ("Кравець", "Кравець"), ("Шевчик", "Шевчик"), ("Лісовий", "Лісова"),
    ("Вишневський", "Вишневська"), ("Ковальський", "Ковальська"), ("Липовецький", "Липовецька"),
    ("Савицький", "Савицька"), ("Стрілецький", "Стрілецька"), ("Яворський", "Яворська"),
    ("Гладкий", "Гладка"), ("Білий", "Біла"), ("Зелений", "Зелена"), ("Соловйов", "Соловйова"),
    ("Комар", "Комар"), ("Вовк", "Вовк"),
)

MALE_FIRST_NAMES: tuple[str, ...] = (
    "Андрій", "Артем", "Богдан", "Владислав", "Віталій", "Данило", "Денис", "Дмитро", "Єгор", "Іван", "Ілля",
    "Кирило", "Максим", "Марко", "Матвій", "Назар", "Олег", "Олександр", "Остап", "Павло", "Роман", "Сергій",
    "Тарас", "Юрій", "Ярослав",
)

FEMALE_FIRST_NAMES: tuple[str, ...] = (
    "Аліна", "Анастасія", "Анна", "Валерія", "Вікторія", "Дарина", "Діана", "Єлизавета", "Злата", "Ірина",
    "Карина", "Катерина", "Марія", "Мирослава", "Наталія", "Оксана", "Олена", "Поліна", "Софія", "Соломія",
    "Тетяна", "Христина", "Юлія", "Яна",
)

# A father's name -> (patronymic of a son, patronymic of a daughter); written out, not derived by rules.
PATRONYMICS: tuple[tuple[str, str], ...] = (
    ("Анатолійович", "Анатоліївна"), ("Андрійович", "Андріївна"), ("Богданович", "Богданівна"),
    ("Васильович", "Василівна"), ("Вікторович", "Вікторівна"), ("Віталійович", "Віталіївна"),
    ("Володимирович", "Володимирівна"), ("Дмитрович", "Дмитрівна"), ("Іванович", "Іванівна"),
    ("Ігорович", "Ігорівна"), ("Миколайович", "Миколаївна"), ("Михайлович", "Михайлівна"),
    ("Олегович", "Олегівна"), ("Олександрович", "Олександрівна"), ("Петрович", "Петрівна"),
    ("Романович", "Романівна"), ("Сергійович", "Сергіївна"), ("Степанович", "Степанівна"),
    ("Юрійович", "Юріївна"), ("Ярославович", "Ярославівна"),
)

# Ukrainian national transliteration (KMU 2010), simplified to lower-case ASCII for e-mail local parts.
_TRANSLIT = {
    "а": "a", "б": "b", "в": "v", "г": "h", "ґ": "g", "д": "d", "е": "e", "є": "ie", "ж": "zh", "з": "z",
    "и": "y", "і": "i", "ї": "i", "й": "i", "к": "k", "л": "l", "м": "m", "н": "n", "о": "o", "п": "p",
    "р": "r", "с": "s", "т": "t", "у": "u", "ф": "f", "х": "kh", "ц": "ts", "ч": "ch", "ш": "sh",
    "щ": "shch", "ь": "", "ю": "iu", "я": "ia", "'": "", "’": "",
}


@dataclass(frozen=True)
class PersonName:
    last_name: str
    first_name: str
    middle_name: str
    female: bool

    @property
    def full_name(self) -> str:
        return f"{self.last_name} {self.first_name} {self.middle_name}"


def transliterate(text: str) -> str:
    """Lower-case ASCII of a Ukrainian word or group code («Кравчук» -> kravchuk, «4КІ1» -> 4ki1)."""
    result = []
    for char in text.lower():
        if char in _TRANSLIT:
            result.append(_TRANSLIT[char])
        elif char.isascii() and char.isalnum():
            result.append(char)
    return "".join(result)


def person(rng: random.Random, female: bool) -> PersonName:
    masculine, feminine = rng.choice(SURNAMES)
    son, daughter = rng.choice(PATRONYMICS)
    if female:
        return PersonName(feminine, rng.choice(FEMALE_FIRST_NAMES), daughter, True)
    return PersonName(masculine, rng.choice(MALE_FIRST_NAMES), son, False)


def group_names(rng: random.Random, count: int, female_share: float = 0.45) -> list[PersonName]:
    """``count`` people with distinct full names and distinct surname + first name pairs (so the short names
    «Кравчук О.» stay readable); raises when the lists cannot give that many."""
    if count < 0:
        raise ValueError("count must not be negative")
    if count > len(SURNAMES) * (len(MALE_FIRST_NAMES) + len(FEMALE_FIRST_NAMES)):
        raise ValueError(f"cannot generate {count} distinct names")
    names: list[PersonName] = []
    seen_full: set[str] = set()
    seen_short: set[tuple[str, str]] = set()
    attempts = 0
    while len(names) < count:
        attempts += 1
        if attempts > count * 200:
            raise ValueError(f"cannot generate {count} distinct names")
        candidate = person(rng, rng.random() < female_share)
        short = (candidate.last_name, candidate.first_name)
        if candidate.full_name in seen_full or short in seen_short:
            continue
        seen_full.add(candidate.full_name)
        seen_short.add(short)
        names.append(candidate)
    return names


def demo_email(name: PersonName, group_code: str, index: int) -> str:
    """``kravchuk.olena.4ki1-07@demo.rozklad.local``: unique by group and roster index."""
    local = f"{transliterate(name.last_name)}.{transliterate(name.first_name)}.{transliterate(group_code)}-{index:02d}"
    return f"{local}@{DEMO_EMAIL_DOMAIN}"


def is_demo_email(email: str | None) -> bool:
    return bool(email) and email.lower().endswith("@" + DEMO_EMAIL_DOMAIN)
