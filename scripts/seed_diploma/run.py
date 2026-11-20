#!/usr/bin/env python3
"""Synthetic demo data of the diploma stand (ROADMAP F-08, DEC-43), through the system's own REST API.

Runs after the coursework seed (``scripts/dev-stack.sh seed``), which brings groups, teachers, the semester and the
published timetable. Each lane adds its data as a step file ``steps/w<wave>_<lane>_<area>.py`` with

    AFTER = ("w0b_7_students",)    # optional: steps that must run first (by file stem)
    def run(ctx: Context) -> None: ...

Steps run in file-name order, moved after the steps they name in ``AFTER``. Every step is idempotent: it rebuilds
its deterministic plan and writes only what the server does not have yet, so a second run writes nothing. Names are
generated (``names.py``), never real; every demo e-mail is ``…@demo.rozklad.local``.

Usage (stand running):
  python scripts/seed_diploma/run.py            # every step
  python scripts/seed_diploma/run.py --list     # the steps in run order
  python scripts/seed_diploma/run.py w0b_7_journal [...]   # only these steps
Credentials come from infra/dev/demo-users.env (test values only); API_URL and AUTH_URL override the addresses.
"""
from __future__ import annotations

import argparse
import importlib.util
import sys
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from types import ModuleType
from typing import Callable

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

STEPS_DIR = HERE / "steps"


class SeedError(RuntimeError):
    """The stand is not in the state a step needs; the message says what to do."""


@dataclass
class Context:
    """What a step works with. ``admin`` and the clients from ``account`` (``"STUDENT1"`` …) have
    ``get/post/put/call``; ``credentials`` is infra/dev/demo-users.env (ids, user names; never print it)."""
    admin: object
    account: Callable[[str], object]
    credentials: dict[str, str] = field(default_factory=dict)
    log: Callable[[str], None] = print
    _meta: dict | None = field(default=None, repr=False)
    _semester: dict | None = field(default=None, repr=False)

    def meta(self) -> dict:
        if self._meta is None:
            self._meta = self.admin.get("/api/public/meta")
        return self._meta

    def today(self) -> date:
        """The stand's date (``ROZKLAD_STAND_TIME`` moves it), not the host's."""
        return date.fromisoformat(self.meta()["today"])

    def semester(self) -> dict:
        """The active semester; it must contain the stand's date."""
        if self._semester is None:
            semesters = self.admin.get("/api/admin/semesters")
            semesters = semesters["items"] if isinstance(semesters, dict) else semesters
            active = [s for s in semesters if s.get("active")]
            if not active:
                raise SeedError("Немає активного семестру: спершу scripts/dev-stack.sh seed.")
            semester = active[0]
            today = self.today()
            if not date.fromisoformat(semester["startsOn"]) <= today <= date.fromisoformat(semester["endsOn"]):
                raise SeedError(f"Дата стенда {today} поза активним семестром «{semester['name']}» "
                                f"({semester['startsOn']} – {semester['endsOn']}).")
            self._semester = semester
        return self._semester

    def semester_start(self) -> date:
        return date.fromisoformat(self.semester()["startsOn"])


@dataclass(frozen=True)
class Step:
    name: str
    module: ModuleType
    after: tuple[str, ...]

    def run(self, ctx: Context) -> None:
        self.module.run(ctx)


def load_steps(directory: Path = STEPS_DIR) -> list[Step]:
    """Step modules of ``directory`` (``w*.py``) in run order."""
    steps = []
    for path in sorted(directory.glob("w*.py")):
        spec = importlib.util.spec_from_file_location(f"seed_diploma_step_{path.stem}", path)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        if not callable(getattr(module, "run", None)):
            raise SeedError(f"{path.name}: немає функції run(ctx)")
        steps.append(Step(path.stem, module, tuple(getattr(module, "AFTER", ()))))
    return order(steps)


def order(steps: list[Step]) -> list[Step]:
    """File-name order, each step moved after the steps in its ``AFTER``; unknown names and cycles fail."""
    by_name = {step.name: step for step in steps}
    for step in steps:
        unknown = [name for name in step.after if name not in by_name]
        if unknown:
            raise SeedError(f"{step.name}: AFTER names unknown steps {unknown}")
    result: list[Step] = []
    state: dict[str, str] = {}

    def visit(step: Step) -> None:
        if state.get(step.name) == "done":
            return
        if state.get(step.name) == "visiting":
            raise SeedError(f"cycle in AFTER at {step.name}")
        state[step.name] = "visiting"
        for name in step.after:
            visit(by_name[name])
        state[step.name] = "done"
        result.append(step)

    for step in sorted(steps, key=lambda s: s.name):
        visit(step)
    return result


def select(steps: list[Step], wanted: list[str]) -> list[Step]:
    if not wanted:
        return steps
    known = {step.name for step in steps}
    unknown = [name for name in wanted if name not in known]
    if unknown:
        raise SeedError(f"Невідомі кроки {unknown}; є: {', '.join(sorted(known))}")
    return [step for step in steps if step.name in wanted]


def run_steps(ctx: Context, steps: list[Step]) -> None:
    for step in steps:
        ctx.log(f"== {step.name}")
        step.run(ctx)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Diploma demo seed")
    parser.add_argument("--list", action="store_true", help="print the steps in run order and exit")
    parser.add_argument("steps", nargs="*", help="step names (file stems); all when empty")
    args = parser.parse_args(argv)
    steps = load_steps()
    if args.list:
        for step in steps:
            print(step.name)
        return 0
    import client  # the HTTP client only when the stand is really used

    values = client.credentials()
    ctx = Context(admin=client.admin_client(values), account=lambda key: client.account_client(values, key),
                  credentials=values, log=lambda message: print(message, flush=True))
    try:
        run_steps(ctx, select(steps, args.steps))
    except (SeedError, client.ApiError) as failed:
        print(f"seed-diploma: {failed}", file=sys.stderr)
        return 1
    print("seed-diploma: ok", flush=True)
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv[1:]))
