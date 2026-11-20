package ua.vtc.rozklad.core.journal;

/** {@code LESSON} columns come from the timetable; the others are the teacher's own columns with a title. */
public enum ColumnKind {
    LESSON,
    CONTROL_PERIOD,
    MODULE,
    CONTROL,
    LAB,
    COURSE_PROJECT,
    OTHER
}
