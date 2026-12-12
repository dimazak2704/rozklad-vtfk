package ua.vtc.rozklad.core.journal.internal.sheets;

import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.journal.ColumnKind;

/** The plain values the migration planner works with (no JPA, no Spring): gradebook columns and lesson slots. */
final class MigrationModel {

    private MigrationModel() {
    }

    /**
     * A column of the gradebook a sheet column may go to.
     *
     * @param date     the pair's date (LESSON) or the anchor date (own columns), may be {@code null}
     * @param pair     the pair number of a LESSON column, otherwise {@code null}
     * @param writable the column is active (not hidden, not orphaned); whether the caller may write it now is
     *                 checked per cell by the journal's batch
     */
    record Target(UUID id, ColumnKind kind, int subgroup, LocalDate date, Integer pair, LessonKind lessonKind,
                  String title, int position, boolean writable) {

        Target {
            Objects.requireNonNull(id, "id");
            Objects.requireNonNull(kind, "kind");
        }

        static final Comparator<Target> ORDER = Comparator
                .comparing(Target::date, Comparator.nullsLast(Comparator.naturalOrder()))
                .thenComparing(Target::pair, Comparator.nullsFirst(Comparator.naturalOrder()))
                .thenComparingInt(Target::position)
                .thenComparingInt(Target::subgroup);
    }

    /**
     * A lesson of the timetable as the gradebook holds it: one date and pair, with its column for the whole group
     * or one column per subgroup.
     */
    record Slot(LocalDate date, int pair, LessonKind kind, List<Target> columns) {

        Slot {
            Objects.requireNonNull(date, "date");
            columns = List.copyOf(columns);
            if (columns.isEmpty()) {
                throw new IllegalArgumentException("a slot has at least one column");
            }
        }

        /** The column shown for the slot: the whole group's, otherwise the first subgroup's. */
        Target representative() {
            return columns.stream().filter(c -> c.subgroup() == 0).findFirst().orElse(columns.getFirst());
        }

        boolean contains(UUID columnId) {
            return columns.stream().anyMatch(c -> c.id().equals(columnId));
        }

        String key() {
            return date + "#" + pair;
        }
    }
}
