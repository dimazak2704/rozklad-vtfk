package ua.vtc.rozklad.core.reports;

/** Type of one report parameter: how the value is parsed and which picker the web form shows. */
public enum ReportParamType {
    /** Id of a student group (UUID). */
    GROUP,
    /** Id of a teacher (UUID). */
    TEACHER,
    /** Id of a student (UUID). */
    STUDENT,
    /** Id of a semester (UUID). */
    SEMESTER,
    /** ISO date {@code 2026-11-20}. */
    DATE,
    /** ISO month {@code 2026-11}. */
    MONTH,
    /** Free text, at most 200 characters. */
    TEXT
}
