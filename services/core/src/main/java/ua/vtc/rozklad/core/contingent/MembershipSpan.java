package ua.vtc.rozklad.core.contingent;

import java.time.LocalDate;
import java.util.UUID;

/**
 * Read model of one membership span, {@code [validFrom, validTo]} inclusive; {@code validTo} {@code null} = open.
 *
 * @param id {@code null} for a span that is only planned (not stored yet)
 */
public record MembershipSpan(UUID id, UUID studentId, UUID groupId, LocalDate validFrom, LocalDate validTo,
                             MembershipReason reason, MembershipEndReason endReason) {

    public boolean covers(LocalDate date) {
        return !date.isBefore(validFrom) && (validTo == null || !date.isAfter(validTo));
    }

    /** Whether the span shares at least one day with {@code [from, to]} ({@code to} {@code null} = open). */
    public boolean overlaps(LocalDate from, LocalDate to) {
        return (validTo == null || !validTo.isBefore(from)) && (to == null || !validFrom.isAfter(to));
    }
}
