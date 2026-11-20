package ua.vtc.rozklad.core.contingent;

/**
 * Status of a student on a date, derived from the membership history (it is never stored):
 * a span covers the date → {@code STUDYING}; otherwise the end reason of the latest earlier span
 * ({@code LEAVE} → {@code ACADEMIC_LEAVE}, {@code EXPEL} → {@code EXPELLED}, {@code GRADUATE} →
 * {@code GRADUATED}); no earlier span → {@code NOT_ENROLLED}.
 */
public enum StudentStatus {
    STUDYING,
    ACADEMIC_LEAVE,
    EXPELLED,
    GRADUATED,
    NOT_ENROLLED
}
