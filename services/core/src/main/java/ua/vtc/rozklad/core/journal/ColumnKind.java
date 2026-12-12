package ua.vtc.rozklad.core.journal;

/**
 * {@code LESSON} columns come from the timetable; {@code CONTROL_PERIOD}, {@code SEMESTER_FINAL} and {@code EXAM} are
 * system columns (the calendar, the semester's end and its control form make them, lane 3-1a); the others are the
 * teacher's own columns with a title.
 */
public enum ColumnKind {
    LESSON,
    CONTROL_PERIOD,
    MODULE,
    CONTROL,
    LAB,
    COURSE_PROJECT,
    OTHER,
    /** The semester final: computed on read by the final formula; a hand-set value is a cell with a reason. */
    SEMESTER_FINAL,
    /** The exam of a discipline whose control form is an exam: the teacher writes the exam grades here. */
    EXAM;

    /** Columns the system makes and places: nobody creates, moves or deletes them by hand while they are attached. */
    public boolean system() {
        return this == CONTROL_PERIOD || this == SEMESTER_FINAL || this == EXAM;
    }
}
