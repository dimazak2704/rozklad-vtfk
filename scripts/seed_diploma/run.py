#!/usr/bin/env python3
"""Synthetic demo data of the diploma stand (ROADMAP F-08), through the system's own REST API.

Runs after the coursework seed (``scripts/dev-stack.sh seed``), which brings groups, teachers, the semester and the
published timetable. Each lane adds its data as a step file ``steps/w<wave>_<lane>_<area>.py`` with

    AFTER = ("w0b_7_students",)    # optional: steps that must run first (by file stem)
    def run(ctx: Context) -> None: ...   # Context and SeedError come from framework.py

Steps run in file-name order, moved after the steps they name in ``AFTER``. Every step is idempotent: it rebuilds
its deterministic plan and writes only what the server does not have yet, so a second run writes nothing. Names are
generated (``names.py``), never real; every demo e-mail is ``…@demo.rozklad.local``.

Usage (stand running):
  python scripts/seed_diploma/run.py            # every step
  python scripts/seed_diploma/run.py --list     # the steps in run order
  python scripts/seed_diploma/run.py w0b_7_journal [...]   # only these steps
Credentials come from infra/dev/demo-users.env (test values only, never printed); API_URL and AUTH_URL override
the addresses.
"""
from __future__ import annotations

import argparse
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from framework import Context, SeedError, load_steps, run_steps, select  # noqa: E402


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description="Diploma demo seed")
    parser.add_argument("--list", action="store_true", help="print the steps in run order and exit")
    parser.add_argument("steps", nargs="*", help="step names (file stems); all when empty")
    args = parser.parse_args(argv)
    try:
        steps = select(load_steps(), args.steps)
    except SeedError as failed:
        print(f"seed-diploma: {failed}", file=sys.stderr)
        return 2
    if args.list:
        for step in steps:
            print(step.name)
        return 0
    import client  # the HTTP client only when the stand is really used

    values = client.credentials()
    accounts: dict[str, object] = {}

    def account(key: str):
        if key not in accounts:
            accounts[key] = client.account_client(values, key)
        return accounts[key]

    ctx = Context(admin=client.admin_client(values), account=account, credentials=values,
                  log=lambda message: print(message, flush=True))
    try:
        run_steps(ctx, steps)
    except (SeedError, client.ApiError, client.AuthError) as failed:
        print(f"seed-diploma: {failed}", file=sys.stderr)
        return 1
    print("seed-diploma: ok", flush=True)
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.stderr.reconfigure(encoding="utf-8")
    sys.exit(main(sys.argv[1:]))
