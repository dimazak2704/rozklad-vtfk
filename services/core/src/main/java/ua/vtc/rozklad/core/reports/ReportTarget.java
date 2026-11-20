package ua.vtc.rozklad.core.reports;

import java.util.Objects;
import java.util.UUID;

/** What one requested report is about: the scope and the id of the group, teacher or student ({@code null} for the college). */
public record ReportTarget(ReportScope scope, UUID id) {

    public ReportTarget {
        Objects.requireNonNull(scope, "scope");
        if ((scope == ReportScope.COLLEGE) != (id == null)) {
            throw new IllegalArgumentException("The college scope has no id, every other scope needs one: " + scope);
        }
    }

    public static ReportTarget college() {
        return new ReportTarget(ReportScope.COLLEGE, null);
    }

    public static ReportTarget group(UUID groupId) {
        return new ReportTarget(ReportScope.GROUP, Objects.requireNonNull(groupId, "groupId"));
    }

    public static ReportTarget teacher(UUID teacherId) {
        return new ReportTarget(ReportScope.TEACHER, Objects.requireNonNull(teacherId, "teacherId"));
    }

    public static ReportTarget student(UUID studentId) {
        return new ReportTarget(ReportScope.STUDENT, Objects.requireNonNull(studentId, "studentId"));
    }
}
