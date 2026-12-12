package ua.vtc.rozklad.core.search;

/** What a {@link SearchHit} points at; the palette groups hits by it. */
public enum SearchHitType {
    /** A gradebook the caller may open (staff). */
    GRADEBOOK,
    /** A student in the caller's scope (staff with access to the student's group). */
    STUDENT,
    /** A teacher of the college (staff). */
    TEACHER,
    /** One of the signed-in student's own disciplines of the active semester (its gradebook). */
    DISCIPLINE
}
