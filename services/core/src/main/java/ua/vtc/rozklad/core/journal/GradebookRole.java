package ua.vtc.rozklad.core.journal;

/**
 * The caller's role in one gradebook, resolved per request (design §11.2): the owner teacher, a substitute on their
 * own pairs, the group's curator (read-only), an administrator (reads all, writes with a reason).
 */
public enum GradebookRole {
    OWNER,
    SUBSTITUTE,
    CURATOR,
    ADMIN
}
