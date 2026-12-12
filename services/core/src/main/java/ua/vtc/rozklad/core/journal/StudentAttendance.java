package ua.vtc.rozklad.core.journal;

import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * The student's absences in a date range ({@link StudentJournalQueries#studentAttendance}) with the groups the student
 * belonged to on some day of it (the curator's excuses are looked up by group and follow the student).
 *
 * @param groupIds  the groups of the student in the range, latest membership first; empty when there are no absences
 * @param absences  as {@link JournalQueries#studentAbsences}: one row per (date, pair), {@code excused} from the mark
 */
public record StudentAttendance(List<UUID> groupIds, List<StudentAbsence> absences) {

    public StudentAttendance {
        Objects.requireNonNull(groupIds, "groupIds");
        Objects.requireNonNull(absences, "absences");
        groupIds = List.copyOf(groupIds);
        absences = List.copyOf(absences);
    }
}
