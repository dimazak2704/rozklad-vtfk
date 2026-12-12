package ua.vtc.rozklad.core.journal;

import java.util.List;
import java.util.Objects;
import java.util.UUID;

/**
 * In-process event (ROADMAP §5.9): what several gradebooks show changed without a cell write: the column sync
 * added, moved, relinked, orphaned or deleted LESSON columns, a mark or label the gradebooks' cells use was
 * edited (an average or the hours of an absence may change), or their grade scale changed. Published inside the writer's transaction; never
 * with an empty list.
 *
 * @param gradebookIds the affected gradebooks, sorted
 */
public record JournalStructureChanged(List<UUID> gradebookIds, Reason reason) {

    public JournalStructureChanged {
        gradebookIds = List.copyOf(gradebookIds);
        Objects.requireNonNull(reason, "reason");
        if (gradebookIds.isEmpty()) {
            throw new IllegalArgumentException("gradebookIds must not be empty");
        }
    }

    /** Why the gradebooks changed. */
    public enum Reason {
        /** The column sync with the timetable. */
        COLUMN_SYNC,
        /** A mark used by the gradebooks' cells was edited. */
        MARK_EDITED,
        /** A label used by the gradebooks' cells, columns or student labels was edited. */
        LABEL_EDITED,
        /** The gradebooks' grade scale changed (their own, their discipline's or the college's default). */
        GRADE_SCALE,
        /**
         * The gradebooks' finals changed without a cell write: the final formula (their own or the college's), the
         * statement closed or reopened, a debt retaken or given a deadline (lane 3-1a).
         */
        FINALS
    }
}
