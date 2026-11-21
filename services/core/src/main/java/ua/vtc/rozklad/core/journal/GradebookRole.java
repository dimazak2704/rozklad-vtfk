package ua.vtc.rozklad.core.journal;

/**
 * The caller's role in one gradebook, resolved per request (design §11.2): the owner teacher, a substitute on their
 * own pairs, the group's curator (read-only), an administrator (reads all, writes with a reason), and a viewer: a
 * teacher of the group in the gradebook's semester who reads the group's other gradebooks (OWNER-FEEDBACK D-F2,
 * setting {@code teachersSeeGroupJournals}; read-only).
 */
public enum GradebookRole {
    OWNER,
    SUBSTITUTE,
    CURATOR,
    ADMIN,
    VIEWER
}
