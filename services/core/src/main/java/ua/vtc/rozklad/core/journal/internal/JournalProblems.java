package ua.vtc.rozklad.core.journal.internal;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.shared.error.ProblemTypes;

/**
 * Journal error codes (ProblemDetail {@code code}, design §5 «Errors») and the problems the shared handler has no
 * exception for. Codes of one cell op travel in the batch result ({@code problem.code}); the same codes are the
 * {@code readOnlyReason} of a column.
 */
public final class JournalProblems {

    /** 403: the caller may read but not change this (a college dictionary entry, someone else's gradebook). */
    public static final String NOT_OWNER = "JOURNAL_NOT_OWNER";

    /** A LESSON column before its pair starts (writes open at the start of the pair, §4). */
    public static final String PAIR_NOT_STARTED = "PAIR_NOT_STARTED";
    /** The column's pair is gone: read-only until the owner moves or deletes it. */
    public static final String COLUMN_ORPHANED = "COLUMN_ORPHANED";
    public static final String COLUMN_HIDDEN = "COLUMN_HIDDEN";
    /** A column the caller can see but not write: the curator's, another teacher's pair for a substitute. */
    public static final String READ_ONLY_ROLE = "READ_ONLY_ROLE";
    /** A substitute's column more than {@code app.journal.substitute-access-days} after the pair. */
    public static final String SUBSTITUTE_EXPIRED = "SUBSTITUTE_EXPIRED";
    /**
     * A cell or a pair of a subgroup the caller does not teach: an owner whose load (and scheduled pairs) cover only
     * some subgroups writes only their students (OWNER-FEEDBACK D-F2).
     */
    public static final String OTHER_SUBGROUP = "OTHER_SUBGROUP";
    public static final String COLUMN_NOT_FOUND = "COLUMN_NOT_FOUND";
    /** Not in the group on the column's date, or in another subgroup (§11.1). */
    public static final String STUDENT_NOT_IN_GRADEBOOK = "STUDENT_NOT_IN_GRADEBOOK";
    public static final String MARK_UNKNOWN = "MARK_UNKNOWN";
    public static final String LABEL_UNKNOWN = "LABEL_UNKNOWN";
    public static final String GRADE_OUT_OF_SCALE = "GRADE_OUT_OF_SCALE";
    public static final String COMMENT_TOO_LONG = "COMMENT_TOO_LONG";
    /** An override reason belongs to a control period (КП) column only (phase 1b). */
    public static final String OVERRIDE_NOT_ALLOWED = "OVERRIDE_NOT_ALLOWED";
    /** {@code baseVersion} differs from the stored cell: the batch result carries the current cell. */
    public static final String ENTRY_CHANGED = "ENTRY_CHANGED";
    /** 422: an atomic batch (a paste) with a rejected or conflicting op; nothing saved, {@code results} attached. */
    public static final String BATCH_REJECTED = "GRADEBOOK_BATCH_REJECTED";
    /** 409: deleting a column that holds entries without {@code withEntries=true}. */
    public static final String COLUMN_HAS_ENTRIES = "COLUMN_HAS_ENTRIES";
    /** 422: LESSON columns are made and changed by the timetable. */
    public static final String COLUMN_NOT_CUSTOM = "COLUMN_NOT_CUSTOM";
    /** 422: control period columns come with phase 1b (§11.7). */
    public static final String COLUMN_KIND_NOT_SUPPORTED = "COLUMN_KIND_NOT_SUPPORTED";
    /** 422: subgroups of a discipline that is not split. */
    public static final String NOT_SPLIT = "GRADEBOOK_NOT_SPLIT";
    /** 422: only a cell change of the audit can be restored. */
    public static final String AUDIT_NOT_RESTORABLE = "AUDIT_NOT_RESTORABLE";

    /** 422: the gradebook holds grades, so its owner can no longer change its scale (ADMIN can, with a reason). */
    public static final String SCALE_LOCKED = "GRADE_SCALE_LOCKED";
    /** 422: the scale is above the system's upper bound ({@code app.journal.grade-max}). */
    public static final String SCALE_NOT_ALLOWED = "GRADE_SCALE_NOT_ALLOWED";
    /** 422: grades already in the gradebook do not fit the new scale. */
    public static final String GRADES_OUT_OF_NEW_SCALE = "GRADES_OUT_OF_NEW_SCALE";
    /** 422: a lesson log (topic) belongs to a LESSON column only. */
    public static final String COLUMN_NOT_LESSON = "COLUMN_NOT_LESSON";
    /** 409: the statement is closed (lane 3-1a): cells, columns, the formula, the scale and subgroups are locked. */
    public static final String FINALS_LOCKED = "FINALS_LOCKED";
    static final String FINALS_LOCKED_DETAIL =
            "Відомість закрито: змінити оцінки можна лише після того, як адміністратор її відкриє.";

    private JournalProblems() {
    }

    public static ErrorResponseException notOwner(String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, detail);
        body.setType(ProblemTypes.FORBIDDEN);
        body.setTitle("Доступ заборонено");
        body.setProperty("code", NOT_OWNER);
        return new ErrorResponseException(HttpStatus.FORBIDDEN, body, null);
    }

    /** 403 with a journal code other than {@code JOURNAL_NOT_OWNER} ({@code SUBSTITUTE_EXPIRED}, …). */
    public static ErrorResponseException forbidden(String code, String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, detail);
        body.setType(ProblemTypes.FORBIDDEN);
        body.setTitle("Доступ заборонено");
        body.setProperty("code", code);
        return new ErrorResponseException(HttpStatus.FORBIDDEN, body, null);
    }

    /**
     * 409 {@code FINALS_LOCKED}: the statement of the gradebook is closed (J-03, DEC-23); an admin reopens it with a
     * reason.
     */
    public static ErrorResponseException finalsLocked() {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, FINALS_LOCKED_DETAIL);
        body.setType(ProblemTypes.CONFLICT);
        body.setTitle("Конфлікт");
        body.setProperty("code", FINALS_LOCKED);
        return new ErrorResponseException(HttpStatus.CONFLICT, body, null);
    }

    /** 409 with a journal code (the closing of a statement: already closed, not closed). */
    public static ErrorResponseException conflict(String code, String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail);
        body.setType(ProblemTypes.CONFLICT);
        body.setTitle("Конфлікт");
        body.setProperty("code", code);
        return new ErrorResponseException(HttpStatus.CONFLICT, body, null);
    }

    /** 409 {@code COLUMN_HAS_ENTRIES}: the client asks again with {@code withEntries=true}. */
    public static ErrorResponseException columnHasEntries(long entries) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT,
                "У стовпці є записи (%d): видаліть його разом із ними.".formatted(entries));
        body.setType(ProblemTypes.CONFLICT);
        body.setTitle("Конфлікт");
        body.setProperty("code", COLUMN_HAS_ENTRIES);
        body.setProperty("entries", entries);
        return new ErrorResponseException(HttpStatus.CONFLICT, body, null);
    }
}
