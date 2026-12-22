package ua.vtc.rozklad.notification.core;

import java.util.Set;

/**
 * core or importer answered 4xx. {@code detail} is the Ukrainian ProblemDetail text meant for the
 * user (may be {@code null} when the body was not a ProblemDetail); {@code code} is the ProblemDetail's
 * {@code code} when it has one ({@code HISTORY_NOT_PUBLIC}, the codes of 422); {@code type} is its type URI
 * ({@code null} when the body was not a ProblemDetail).
 */
public class UpstreamRejectedException extends RuntimeException {

    /** core's 404 for a date before the public history window. */
    public static final String HISTORY_NOT_PUBLIC = "HISTORY_NOT_PUBLIC";

    /** core's 409 types that say nothing about the state of the change: it may still wait for an answer. */
    private static final String STALE_DATA = "urn:rozklad:problem:stale-data";
    private static final Set<String> PASSING_CONFLICTS = Set.of(STALE_DATA, "urn:rozklad:problem:schedule-conflict",
            "urn:rozklad:problem:data-integrity");

    private final int status;
    private final String detail;
    private final String code;
    private final String type;

    public UpstreamRejectedException(int status, String detail) {
        this(status, detail, null);
    }

    public UpstreamRejectedException(int status, String detail, String code) {
        this(status, detail, code, null);
    }

    public UpstreamRejectedException(int status, String detail, String code, String type) {
        super("HTTP " + status + (detail == null ? "" : ": " + detail));
        this.status = status;
        this.detail = detail;
        this.code = code;
        this.type = type;
    }

    public String code() {
        return code;
    }

    /** core refused a date before the public history window to a caller without the archive. */
    public boolean isHistoryNotPublic() {
        return status == 404 && HISTORY_NOT_PUBLIC.equals(code);
    }

    public int status() {
        return status;
    }

    public String detail() {
        return detail;
    }

    public boolean isNotFound() {
        return status == 404;
    }

    public boolean isConflict() {
        return status == 409;
    }

    /** 409 because the thing is already decided, not because the schedule or a parallel edit is in the way. */
    public boolean isDecidedConflict() {
        return isConflict() && (type == null || !PASSING_CONFLICTS.contains(type));
    }

    /** 409 because somebody edited the same thing at that moment: the same request may pass right away. */
    public boolean isStaleData() {
        return isConflict() && STALE_DATA.equals(type);
    }

    public boolean isForbidden() {
        return status == 403;
    }
}
