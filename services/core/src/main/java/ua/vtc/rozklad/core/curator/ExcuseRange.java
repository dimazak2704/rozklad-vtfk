package ua.vtc.rozklad.core.curator;

import java.time.LocalDate;
import java.util.Objects;
import java.util.UUID;

/**
 * A curator's excuse (довідка) for other modules: ids and dates only, never the note. Dates are inclusive. An absence
 * of the student on a covered date is excused (DEC-14), whatever group the student was in.
 *
 * @param groupId the group the excuse was entered in (its curator may change it)
 */
public record ExcuseRange(UUID id, UUID studentId, UUID groupId, LocalDate from, LocalDate to, ExcuseReason reason) {

    public ExcuseRange {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(studentId, "studentId");
        Objects.requireNonNull(groupId, "groupId");
        Objects.requireNonNull(from, "from");
        Objects.requireNonNull(to, "to");
        Objects.requireNonNull(reason, "reason");
        if (to.isBefore(from)) {
            throw new IllegalArgumentException("Excuse ends before it starts: " + from + " – " + to);
        }
    }

    public boolean covers(UUID student, LocalDate date) {
        return studentId.equals(student) && !date.isBefore(from) && !date.isAfter(to);
    }
}
