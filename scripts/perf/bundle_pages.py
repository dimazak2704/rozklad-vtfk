#!/usr/bin/env python3
"""JS a page needs before it can render, from the build manifest (docs/diploma/PERFORMANCE.md).

  cd web && npx vite build --manifest --outDir /tmp/dist-manifest
  python scripts/perf/bundle_pages.py /tmp/dist-manifest

For the shell (what index.html loads) and for each measured page (its layout chunk + page chunk + their static
imports) it prints the number of JS files and their gzip size (level 6, as nginx). The browser fetches the
static imports of a lazy chunk in parallel, so «files» is the request count on a cold load and «KB» the bytes.
"""
from __future__ import annotations

import gzip
import json
import sys
from pathlib import Path

PAGES = {
    "/": ("src/pages/public/HomePage.tsx", None),
    "/me": ("src/pages/teacher/MyDayPage.tsx", "src/layouts/TeacherLayout.tsx"),
    "/me/journal": ("src/pages/teacher/MyGradebooksPage.tsx", "src/layouts/TeacherLayout.tsx"),
    "gradebook": ("src/pages/teacher/GradebookPage.tsx", "src/layouts/TeacherLayout.tsx"),
    "/admin": ("src/pages/admin/DashboardPage.tsx", "src/layouts/AdminLayout.tsx"),
    "/admin/students": ("src/pages/admin/StudentsPage.tsx", "src/layouts/AdminLayout.tsx"),
}


def main(dist: Path) -> int:
    manifest = json.loads((dist / ".vite" / "manifest.json").read_text(encoding="utf-8"))
    sizes: dict[str, int] = {}

    def gz(file: str) -> int:
        if file not in sizes:
            sizes[file] = len(gzip.compress((dist / file).read_bytes(), 6))
        return sizes[file]

    def closure(key: str, seen: set[str]) -> None:
        entry = manifest[key]
        if entry["file"] in seen:
            return
        seen.add(entry["file"])
        for imported in entry.get("imports", []):
            closure(imported, seen)

    def kb(files: set[str]) -> float:
        return sum(gz(file) for file in files if file.endswith(".js")) / 1024

    shell: set[str] = set()
    closure("index.html", shell)
    print(f"{'shell':16} {len(shell):3d} files {kb(shell):6.1f} KB")
    for page, (chunk, layout) in PAGES.items():
        files = set(shell)
        for key in (layout, chunk):
            if key and key in manifest:
                closure(key, files)
            elif key:
                print(f"{page}: {key} is not in the manifest", file=sys.stderr)
        print(f"{page:16} {len(files):3d} files {kb(files):6.1f} KB")
    return 0


if __name__ == "__main__":
    if len(sys.argv) != 2:
        print(__doc__)
        sys.exit(2)
    sys.exit(main(Path(sys.argv[1])))
