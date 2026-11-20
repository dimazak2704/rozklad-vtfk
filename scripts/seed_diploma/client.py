"""The HTTP side of the diploma seed: the coursework seed's ``Client`` (real sign-in through auth, JSON calls through
the gateway) plus the demo credentials, including the diploma's demo students.

Steps receive a client object with ``get``, ``post``, ``put`` and ``call`` (``seed_demo.Client``); tests pass a
fake with the same methods (``fake_api.FakeApi``).
"""
from __future__ import annotations

import sys
from pathlib import Path

SCRIPTS = Path(__file__).resolve().parent.parent
if str(SCRIPTS) not in sys.path:
    sys.path.insert(0, str(SCRIPTS))

import rozklad_auth  # noqa: E402  (scripts/ on the path first)
import seed_demo  # noqa: E402

ApiError = seed_demo.ApiError
Client = seed_demo.Client

DEMO_STUDENT_KEYS = ("STUDENT1", "STUDENT2", "STUDENT3")


def credentials() -> dict[str, str]:
    """infra/dev/demo-users.env as a dict (test values only; never printed)."""
    return rozklad_auth.demo_credentials()


def admin_client(values: dict[str, str]) -> Client:
    return Client(values["ADMIN_USERNAME"], values["ADMIN_PASSWORD"])


def account_client(values: dict[str, str], key: str) -> Client:
    """A client signed in as a demo account: ``TEACHER``, ``TEACHER2``, ``STUDENT1`` …"""
    return Client(values[f"{key}_USERNAME"], values[f"{key}_PASSWORD"])


def all_pages(client, path: str) -> list:
    """Every item of a paged admin list (``{items, total}``), 200 per request."""
    separator = "&" if "?" in path else "?"
    result: list = []
    page = 0
    while True:
        answer = client.get(f"{path}{separator}page={page}&size=200")
        if not isinstance(answer, dict):
            return answer
        result.extend(answer["items"])
        if len(result) >= answer["total"] or not answer["items"]:
            return result
        page += 1
