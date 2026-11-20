package ua.vtc.rozklad.core.reports;

/**
 * What a report is about, for {@code ReportAccess}: admin builds everything; a curator the reports of own groups;
 * a teacher the reports about themselves; a student documents about themselves. A gradebook scope («teacher own
 * gradebooks») is added together with the first gradebook-wide report, through {@code JournalQueries.readersOf}.
 */
public enum ReportScope {
    /** The whole college (department lists, registers): ADMIN only. */
    COLLEGE,
    /** One student group: ADMIN or the group's curator. */
    GROUP,
    /** One teacher (timesheet): ADMIN or that teacher. */
    TEACHER,
    /** One student: ADMIN or that student (student channel). */
    STUDENT
}
