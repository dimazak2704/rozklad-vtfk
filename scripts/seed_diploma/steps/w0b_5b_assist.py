"""Every AI purpose switched on for the diploma stand (lane 0b-5b, DEC-10).

The college default keeps the purposes that see student data off until it agrees; the stand runs on synthetic
students only, so the demo shows every purpose. Reads the list with its ``version`` and turns on only the switched
off purposes, so a second run writes nothing.
"""
from __future__ import annotations

from framework import Context, SeedError

PATH = "/api/admin/assist/purposes"


def run(ctx: Context) -> None:
    settings = ctx.admin.get(PATH)
    off = [item["purpose"] for item in settings.get("purposes", []) if not item.get("enabled")]
    if not settings.get("purposes"):
        raise SeedError("Core не повернув цілей ШІ: перевірте, що core зібрано з модулем assist (хвиля 0b).")
    if not off:
        ctx.log("ШІ: усі цілі вже увімкнені.")
        return
    ctx.admin.put(PATH, {"version": settings["version"],
                         "purposes": [{"purpose": purpose, "enabled": True} for purpose in off]})
    ctx.log(f"ШІ: увімкнено цілі {', '.join(off)} (на стенді лише синтетичні студенти).")
