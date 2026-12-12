package ua.vtc.rozklad.core.search;

import java.util.List;

/**
 * Read API of the search module (P-06, the private command palette). Search is a leaf module: nothing in core
 * depends on it, so this interface serves the module's own web layer and tests. Implementations live in
 * {@code search.internal}.
 *
 * <p>A query shorter than {@link #MIN_QUERY_LENGTH} characters (after trimming) finds nothing and reads nothing.
 * Matching is by the start of a word: the surname, first name or middle name of a person, the group code, a word of
 * the discipline name or its short name. Text typed in the English keyboard layout is tried as Ukrainian too
 * («rj» → «ко»), and Latin look-alikes in group codes are read as Cyrillic («4ki1» → «4КІ1»).
 */
public interface SearchQueries {

    int MIN_QUERY_LENGTH = 2;
    int MAX_QUERY_LENGTH = 100;
    int DEFAULT_LIMIT = 8;
    int MAX_LIMIT = 20;

    /**
     * Search for a staff caller (TEACHER or ADMIN), at most {@code limitPerType} hits of each type, by type
     * (gradebooks, students, teachers). Scope: an administrator finds every gradebook of the active semester and
     * every student; a teacher finds the gradebooks they own, substitute in or curate in the active semester
     * ({@code JournalQueries.gradebooksVisibleTo}) and only the students of those gradebooks' groups during the
     * semester. Teachers of the college are found by everyone on staff. At most five statements.
     */
    List<SearchHit> staffSearch(String query, int limitPerType);

    /**
     * Search for the signed-in student: only their own disciplines of the active semester (the gradebooks of the
     * groups they belonged to during it). Never other students, never teachers' private data. At most two
     * statements.
     *
     * @throws org.springframework.web.ErrorResponseException 403 {@code ACCOUNT_NOT_LINKED_TO_STUDENT} when the
     *         account is not linked to a student
     */
    List<SearchHit> studentSearch(String query, int limit);
}
