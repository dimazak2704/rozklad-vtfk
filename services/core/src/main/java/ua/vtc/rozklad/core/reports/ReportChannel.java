package ua.vtc.rozklad.core.reports;

/**
 * The API family a report is asked through; each has its own path prefix and security rule (ROADMAP §5.3) and
 * a job is read back only through the family that made it.
 */
public enum ReportChannel {
    /** {@code /api/admin/reports/**}: ADMIN, every report of the college. */
    ADMIN,
    /** {@code /api/me/reports/**}: TEACHER or ADMIN; a teacher only within own scope (curated groups, self). */
    STAFF,
    /** {@code /api/student/me/documents/**}: STUDENT, documents about themselves only. */
    STUDENT
}
