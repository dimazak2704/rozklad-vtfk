package ua.vtc.rozklad.core.journal.internal;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.shared.error.ProblemTypes;

/** Journal errors the shared handler has no exception for; rendered as ProblemDetail with a stable {@code code}. */
public final class JournalProblems {

    /** 403: the caller may read but not change this (a college dictionary entry, someone else's gradebook). */
    public static final String NOT_OWNER = "JOURNAL_NOT_OWNER";

    private JournalProblems() {
    }

    public static ErrorResponseException notOwner(String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, detail);
        body.setType(ProblemTypes.FORBIDDEN);
        body.setTitle("Доступ заборонено");
        body.setProperty("code", NOT_OWNER);
        return new ErrorResponseException(HttpStatus.FORBIDDEN, body, null);
    }
}
