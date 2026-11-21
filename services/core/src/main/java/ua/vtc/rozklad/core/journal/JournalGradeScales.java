package ua.vtc.rozklad.core.journal;

import java.util.Collection;
import java.util.Map;
import java.util.UUID;

/**
 * Read API of the journal's grade scales for other modules (the rating engine, 1-7a; reports). A gradebook's scale
 * is its own, otherwise its discipline's default, otherwise the college's (OWNER-FEEDBACK D-F1). Callers do their
 * own access checks.
 */
public interface JournalGradeScales {

    /** The college's default scale. */
    GradeScale collegeDefault();

    /** The effective scale of each known gradebook (unknown ids are left out); one statement. */
    Map<UUID, GradeScale> scalesOf(Collection<UUID> gradebookIds);

    /** The college's table that turns other scales into five points for the rating. */
    RatingConversion ratingConversion();
}
