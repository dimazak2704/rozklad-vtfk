package ua.vtc.rozklad.core.contingent;

import java.time.LocalDate;
import java.util.UUID;

/**
 * One subgroup assignment of a student within a semester: {@code disciplineId} {@code null} = the default for
 * every split discipline; {@code validTo} {@code null} = to the end of the semester.
 */
public record SubgroupSpan(UUID studentId, UUID disciplineId, int subgroupNumber, LocalDate validFrom,
                           LocalDate validTo) {

    public boolean covers(LocalDate date) {
        return !date.isBefore(validFrom) && (validTo == null || !date.isAfter(validTo));
    }
}
