#!/usr/bin/env python3
"""API timing of the running stand per hop (docs/diploma/PERFORMANCE.md). Read-only: GET requests only.

  python scripts/perf/api_timing.py [--runs 15] [--json out.json] [--only me,admin]

For every endpoint the pages of the owner's complaint call (page-load.mjs prints the list), it measures:

  edge    browser path: nginx of the web container (:8088) -> gateway -> service
  direct  the service itself (core :8081, notification :8084), no nginx and no gateway
  hops    edge - direct = nginx + gateway (+ its Redis rate limiter)
  first   the very first edge call of the run (after a restart of the stand: the cold JVM)
  scans   table and index scans per request in the core database (pg_stat_user_tables delta over --runs calls,
          divided by the number of calls; read-only, an upper bound of the SQL statements of one request:
          one statement may scan several tables, background jobs add a little noise)

Medians and p90 in milliseconds over --runs runs after two warm-up calls. Tokens come from the real sign-in
flow of the demo users (scripts/rozklad_auth.py, infra/dev/demo-users.env). The machine load is printed with
the result: other builds on the machine move the numbers, so compare runs taken under the same load.
"""
from __future__ import annotations

import argparse
import json
import os
import statistics
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import rozklad_auth  # noqa: E402  (scripts/rozklad_auth.py)

EDGE = os.environ.get("PERF_EDGE_URL", "http://127.0.0.1:8088")
DIRECT = {
    "core": os.environ.get("PERF_CORE_URL", "http://127.0.0.1:8081"),
    "notification": os.environ.get("PERF_NOTIFICATION_URL", "http://127.0.0.1:8084"),
}
PG_CONTAINER = os.environ.get("PERF_PG_CONTAINER", "rozklad-diploma-postgres-1")

# (page, user, path, service). `{semester}` and `{gradebook}` are resolved from the stand's own data.
ENDPOINTS = [
    ("public", None, "/api/public/meta", "core"),
    ("public", None, "/api/public/groups", "core"),
    ("public", None, "/api/public/teachers", "core"),
    ("public", None, "/api/public/rooms", "core"),
    ("public", None, "/api/public/changes", "core"),
    ("public", None, "/api/public/bells", "core"),
    ("me", "TEACHER", "/api/me", "core"),
    ("me", "TEACHER", "/api/me/changes", "core"),
    ("me", "TEACHER", "/api/me/schedule", "core"),
    ("me", "TEACHER", "/api/notify/bindings/me", "notification"),
    ("me", "TEACHER", "/api/capabilities", "core"),
    ("journal", "TEACHER", "/api/me/journal/gradebooks", "core"),
    ("gradebook", "TEACHER", "/api/me/journal/gradebooks/{gradebook}", "core"),
    ("admin", "ADMIN", "/api/admin/dashboard", "core"),
    ("admin", "ADMIN", "/api/admin/absences", "core"),
    ("admin", "ADMIN", "/api/admin/changes", "core"),
    ("admin", "ADMIN", "/api/admin/orders", "core"),
    ("admin", "ADMIN", "/api/admin/teachers", "core"),
    ("admin", "ADMIN", "/api/admin/semesters/{semester}/weeks", "core"),
    ("admin", "ADMIN", "/api/notify/bot", "notification"),
    ("admin-students", "ADMIN", "/api/admin/students", "core"),
    ("admin-students", "ADMIN", "/api/admin/groups", "core"),
    ("admin-students", "ADMIN", "/api/admin/semesters", "core"),
]


def get(url: str, token: str | None) -> tuple[int, float, int]:
    """(status, milliseconds, bytes) of one GET; the body is read completely."""
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    started = time.perf_counter()
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            body = response.read()
            status = response.status
    except urllib.error.HTTPError as error:
        body = error.read()
        status = error.code
    return status, (time.perf_counter() - started) * 1000, len(body)


def get_json(url: str, token: str | None):
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(request, timeout=30) as response:
        return json.loads(response.read())


def core_scans() -> int | None:
    """Sum of sequential and index scans of all user tables of the core database (None without docker)."""
    try:
        out = subprocess.run(
            ["docker", "exec", PG_CONTAINER, "psql", "-U", "postgres", "-d", "core", "-Atc",
             "select sum(seq_scan + coalesce(idx_scan, 0)) from pg_stat_user_tables"],
            capture_output=True, text=True, timeout=30, check=True,
        ).stdout.strip()
        return int(out)
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def stats_settle() -> None:
    # backends flush their table statistics when idle, at most once a second (PostgreSQL 15+)
    time.sleep(1.5)


def p90(values: list[float]) -> float:
    ordered = sorted(values)
    return ordered[min(len(ordered) - 1, round(0.9 * (len(ordered) - 1)))]


def machine() -> dict:
    info = {"cpus": os.cpu_count()}
    try:
        out = subprocess.run(["docker", "stats", "--no-stream", "--format", "{{.Name}} {{.CPUPerc}}"],
                             capture_output=True, text=True, timeout=60).stdout
        busy = [line for line in out.splitlines() if line and float(line.split()[-1].rstrip("%") or 0) > 20]
        info["busyContainers"] = busy
    except (OSError, subprocess.SubprocessError, ValueError):
        pass
    return info


def measure(path: str, service: str, token: str | None, runs: int) -> dict:
    edge_url, direct_url = EDGE + path, DIRECT[service] + path
    # the first call is kept apart: right after a restart of the stand it shows the cold JVM (JIT, pools, caches)
    _, first_ms, _ = get(edge_url, token)
    get(direct_url, token)
    get(edge_url, token)  # warm-up
    get(direct_url, token)
    edge, direct, sizes, statuses = [], [], [], set()
    for _ in range(runs):
        status, ms, size = get(edge_url, token)
        edge.append(ms)
        sizes.append(size)
        statuses.add(status)
        status, ms, _ = get(direct_url, token)
        direct.append(ms)
        statuses.add(status)
    scans = None
    if service == "core":
        stats_settle()
        before = core_scans()
        for _ in range(runs):
            get(direct_url, token)
        stats_settle()
        after = core_scans()
        if before is not None and after is not None:
            scans = round((after - before) / runs, 1)
    edge_median, direct_median = statistics.median(edge), statistics.median(direct)
    return {
        "status": sorted(statuses),
        "firstEdgeMs": round(first_ms, 1),
        "edgeMs": round(edge_median, 1),
        "edgeP90Ms": round(p90(edge), 1),
        "directMs": round(direct_median, 1),
        "directP90Ms": round(p90(direct), 1),
        "hopsMs": round(edge_median - direct_median, 1),
        "bytes": int(statistics.median(sizes)),
        "scansPerRequest": scans,
    }


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--runs", type=int, default=15)
    parser.add_argument("--json")
    parser.add_argument("--only", help="comma-separated page ids (public,me,journal,gradebook,admin,admin-students)")
    args = parser.parse_args(argv)
    pages = set(args.only.split(",")) if args.only else None

    tokens = {}
    for role in {user for _, user, _, _ in ENDPOINTS if user}:
        username, password = rozklad_auth.demo_user(role)
        tokens[role] = rozklad_auth.login(username, password)["access_token"]

    meta = get_json(EDGE + "/api/public/meta", None)
    semester = (meta.get("semester") or {}).get("id") if isinstance(meta.get("semester"), dict) else meta.get("semesterId")
    gradebooks = get_json(EDGE + "/api/me/journal/gradebooks", tokens["TEACHER"])
    gradebook = gradebooks[0]["id"] if gradebooks else None

    result = {"startedAt": time.strftime("%Y-%m-%dT%H:%M:%S"), "runs": args.runs, "machine": machine(), "endpoints": []}
    print(f"{'page':15} {'endpoint':48} {'edge':>7} {'direct':>7} {'hops':>6} {'p90':>7} {'first':>7} {'scans':>6} {'KB':>6}")
    for page, user, path, service in ENDPOINTS:
        if pages and page not in pages:
            continue
        if "{semester}" in path and not semester or "{gradebook}" in path and not gradebook:
            print(f"{page:15} {path:48} skipped: no data on the stand")
            continue
        resolved = path.replace("{semester}", str(semester)).replace("{gradebook}", str(gradebook))
        row = measure(resolved, service, tokens.get(user) if user else None, args.runs)
        row.update(page=page, path=path, service=service)
        result["endpoints"].append(row)
        scans = "-" if row["scansPerRequest"] is None else row["scansPerRequest"]
        print(f"{page:15} {path:48} {row['edgeMs']:7.1f} {row['directMs']:7.1f} {row['hopsMs']:6.1f} "
              f"{row['edgeP90Ms']:7.1f} {row['firstEdgeMs']:7.1f} {scans!s:>6} {row['bytes'] / 1024:6.1f}  {row['status']}")
    result["machineAfter"] = machine()
    print("machine:", json.dumps(result["machine"]), "->", json.dumps(result["machineAfter"]))
    if args.json:
        Path(args.json).write_text(json.dumps(result, indent=2), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
