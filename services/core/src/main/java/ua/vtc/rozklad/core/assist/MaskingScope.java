package ua.vtc.rozklad.core.assist;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Collection;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;

/**
 * Whose names to remove from an AI request: the students of groups over a date range (read through
 * {@code ContingentQueries.members}) and/or explicit roster entries (for example with record books and e-mails the
 * caller holds). Masking only removes data, so the facade does not check access to the scope: the caller already
 * did, and a wider scope just masks more. {@link #none()} keeps the generic rules only (e-mails, phones, long digit
 * runs, name triples, initials).
 */
public record MaskingScope(Set<UUID> groupIds, LocalDate from, LocalDate to, List<RosterEntry> students) {

    public MaskingScope {
        groupIds = Set.copyOf(groupIds);
        students = List.copyOf(students);
        if (!groupIds.isEmpty()) {
            Objects.requireNonNull(from, "from");
            Objects.requireNonNull(to, "to");
            if (to.isBefore(from)) {
                throw new IllegalArgumentException("to must not be before from");
            }
        }
    }

    /** No roster: generic rules only (for inputs that never name students, such as programme topics). */
    public static MaskingScope none() {
        return new MaskingScope(Set.of(), null, null, List.of());
    }

    /** Everyone who was in the groups on any day of {@code [from, to]}. */
    public static MaskingScope groups(Collection<UUID> groupIds, LocalDate from, LocalDate to) {
        return new MaskingScope(new LinkedHashSet<>(groupIds), from, to, List.of());
    }

    /** Everyone who was in the group on the date. */
    public static MaskingScope group(UUID groupId, LocalDate on) {
        return groups(Set.of(groupId), on, on);
    }

    public static MaskingScope students(Collection<RosterEntry> students) {
        return new MaskingScope(Set.of(), null, null, List.copyOf(students));
    }

    /** This scope plus explicit entries. */
    public MaskingScope with(Collection<RosterEntry> more) {
        List<RosterEntry> all = new ArrayList<>(students);
        all.addAll(more);
        return new MaskingScope(groupIds, from, to, all);
    }
}
