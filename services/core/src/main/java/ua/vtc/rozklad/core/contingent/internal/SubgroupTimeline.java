package ua.vtc.rozklad.core.contingent.internal;

import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

/**
 * Pure rule of a subgroup change of one student × semester × group × discipline from a date F: rows starting
 * on or after F are deleted, the row covering F ends on F − 1, and (unless the student leaves the split) a new
 * open row starts on F. Setting the subgroup that is already in effect from F to the end is a no-op, so a
 * repeated paste changes nothing.
 */
public final class SubgroupTimeline {

    private SubgroupTimeline() {
    }

    /** A stored row; {@code to} {@code null} = to the end of the semester. */
    public record Row(UUID id, int number, LocalDate from, LocalDate to) {

        boolean covers(LocalDate date) {
            return !date.isBefore(from) && (to == null || !date.isAfter(to));
        }
    }

    /**
     * @param delete rows to delete
     * @param endOn  rows to end on the given day
     * @param insert number of the new open row from F, {@code null} = none
     */
    public record Plan(List<UUID> delete, Map<UUID, LocalDate> endOn, Integer insert) {

        public boolean unchanged() {
            return delete.isEmpty() && endOn.isEmpty() && insert == null;
        }
    }

    /** @param number the subgroup from {@code from} on; {@code null} = no subgroup for this discipline from then */
    public static Plan plan(List<Row> rows, LocalDate from, Integer number) {
        Optional<Row> covering = rows.stream().filter(row -> row.covers(from)).findFirst();
        boolean later = rows.stream().anyMatch(row -> row.from().isAfter(from));
        if (!later) {
            if (number == null && covering.isEmpty()) {
                return new Plan(List.of(), Map.of(), null);
            }
            if (number != null && covering.isPresent() && covering.get().number() == number
                    && covering.get().to() == null) {
                return new Plan(List.of(), Map.of(), null);
            }
        }
        List<UUID> delete = new ArrayList<>();
        for (Row row : rows) {
            if (!row.from().isBefore(from)) {
                delete.add(row.id());
            }
        }
        Map<UUID, LocalDate> endOn = covering.filter(row -> row.from().isBefore(from))
                .map(row -> Map.of(row.id(), from.minusDays(1)))
                .orElse(Map.of());
        return new Plan(List.copyOf(delete), endOn, number);
    }
}
