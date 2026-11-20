package ua.vtc.rozklad.core.contingent;

import java.time.LocalDate;
import java.util.Objects;

/**
 * A student and one span of their studies in a group ({@code to} {@code null} = still in the group). A student
 * who left and came back appears once per span.
 */
public record GroupMember(StudentRef student, LocalDate from, LocalDate to) {

    public GroupMember {
        Objects.requireNonNull(student, "student");
        Objects.requireNonNull(from, "from");
    }

    public boolean covers(LocalDate date) {
        return !date.isBefore(from) && (to == null || !date.isAfter(to));
    }
}
