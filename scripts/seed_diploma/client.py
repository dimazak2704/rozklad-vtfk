"""The HTTP side of the diploma seed: the coursework seed's ``Client`` (real sign-in through auth, JSON calls through
the gateway) plus the demo credentials, including the diploma's demo students.

Steps receive a client object with ``get``, ``post`` and ``put`` (``seed_demo.Client``); tests pass an in-memory
fake with the same methods (``fake_core.FakeCore``).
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
AuthError = rozklad_auth.AuthError
Client = seed_demo.Client
all_pages = seed_demo.all_pages


def credentials() -> dict[str, str]:
    """infra/dev/demo-users.env as a dict (test values only; never printed)."""
    return rozklad_auth.demo_credentials()


def admin_client(values: dict[str, str]) -> Client:
    return Client(values["ADMIN_USERNAME"], values["ADMIN_PASSWORD"])


def account_client(values: dict[str, str], key: str) -> Client:
    """A client signed in as a demo account: ``TEACHER``, ``TEACHER2``, ``STUDENT1`` …"""
    return Client(values[f"{key}_USERNAME"], values[f"{key}_PASSWORD"])
