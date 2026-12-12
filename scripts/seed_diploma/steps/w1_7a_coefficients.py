"""Lane 1-7a: rating coefficients of the demo cohorts (R-01).

For every specialty × course of the demo groups in the active semester, each discipline the cohort has a gradebook
of and no stored coefficient yet gets one, in the spirit of the college's examples: general (school-component)
disciplines weigh 0.4, professional ones 0.6. Rows an admin already stored are never touched (they are sent only
when missing, with ``version: null``), so a second run writes nothing.
"""
from __future__ import annotations

from framework import Context, SeedError

AFTER = ("w0b_7_journal",)

GENERAL = 0.4
PROFESSIONAL = 0.6
MAX_ROWS_PER_PUT = 300
# General education disciplines by name prefix; «…за професійним спрямуванням» is professional.
GENERAL_PREFIXES = ("Українська мова", "Українська література", "Зарубіжна література", "Історія",
                    "Всесвітня історія", "Математика", "Алгебра", "Геометрія", "Фізика", "Хімія", "Біологія", "Географія",
                    "Іноземна мова", "Англійська мова", "Фізична культура", "Захист України", "Громадянська освіта",
                    "Мистецтво", "Технології", "Філософія", "Правознавство", "Економіка")


def coefficient_for(name: str) -> float:
    """0.4 for a general discipline, 0.6 for a professional one."""
    name = name or ""
    if "професійн" in name:
        return PROFESSIONAL
    return GENERAL if name.startswith(GENERAL_PREFIXES) else PROFESSIONAL


def plan_rows(cohort: dict) -> list[dict]:
    """PUT rows for the cohort's gradebook disciplines that have no stored coefficient."""
    return [{"disciplineId": row["discipline"]["id"], "coefficient": coefficient_for(row["discipline"]["name"]),
             "version": None}
            for row in cohort["rows"] if row["inGradebooks"] and not row["stored"]]


def cohorts(ctx: Context) -> list[tuple[str, int, str]]:
    """(specialtyId, course, a group code for the log) of the demo groups, in roster order, without repeats."""
    import roster
    ids = {group["code"]: group["id"] for group in ctx.admin.get("/api/public/groups")}
    missing = [group.code for group in roster.GROUPS if group.code not in ids]
    if missing:
        raise SeedError(f"Немає груп {missing}: спершу scripts/dev-stack.sh seed.")
    seen: dict[tuple[str, int], str] = {}
    for group in roster.GROUPS:
        detail = ctx.admin.get(f"/api/admin/groups/{ids[group.code]}")
        key = (detail["specialtyId"], int(detail["course"]))
        seen.setdefault(key, group.code)
    return [(specialty, course, code) for (specialty, course), code in seen.items()]


def run(ctx: Context) -> None:
    semester = ctx.semester()["id"]
    written = 0
    for specialty, course, code in cohorts(ctx):
        query = f"semesterId={semester}&specialtyId={specialty}&course={course}"
        cohort = ctx.admin.get(f"/api/admin/rating/coefficients?{query}")
        rows = plan_rows(cohort)
        for start in range(0, len(rows), MAX_ROWS_PER_PUT):
            ctx.admin.put(f"/api/admin/rating/coefficients?{query}", {"rows": rows[start:start + MAX_ROWS_PER_PUT]})
        written += len(rows)
        ctx.log(f"  коефіцієнти: спеціальність групи {code}, {course} курс — нових {len(rows)} "
                f"з {len(cohort['rows'])}")
    ctx.log(f"rating coefficients 1-7a: ok ({written} written)")
