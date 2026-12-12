package ua.vtc.rozklad.core.curator;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * Read API of the curator module for other modules (rating, reports, cabinet, notification internals): curated
 * groups, excuse ranges and the curator rule set. Callers do their own access checks: these methods answer for any
 * id. Each call is one statement.
 */
public interface CuratorQueries {

    /** Active groups the teacher curates, by code; empty for an unknown teacher. */
    List<CuratedGroup> curatedGroups(UUID teacherId);

    /**
     * Excuses of the students who belonged to the group on any day of {@code [from, to]} that share a day with the
     * range, by student and start date. An excuse follows the student: one entered in another group is listed too.
     *
     * @throws IllegalArgumentException {@code to} before {@code from}
     */
    List<ExcuseRange> excuseRanges(UUID groupId, LocalDate from, LocalDate to);

    /** The current rule set. */
    CuratorRules ruleSet();
}
