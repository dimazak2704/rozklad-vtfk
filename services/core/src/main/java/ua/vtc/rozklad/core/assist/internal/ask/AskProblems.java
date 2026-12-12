package ua.vtc.rozklad.core.assist.internal.ask;

import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.ProblemTypes;

/**
 * Error codes of the natural-language questions and drafts (ProblemDetail {@code code}, ROADMAP §4.3 rule 1).
 * Groups are public (the timetable names them), so a group the caller may not read is a 403 that names it; a student
 * outside the group is a 404, the same as an unknown id.
 */
public final class AskProblems {

    /** 403: the group (or the discipline in it) is outside what the caller reads. */
    public static final String SCOPE_FORBIDDEN = "ASSIST_SCOPE_FORBIDDEN";
    /** 404: the student was not in the group in the period, or does not exist. */
    public static final String STUDENT_NOT_FOUND = "ASSIST_STUDENT_NOT_FOUND";
    /** 422: no semester holds the date and none is active. */
    public static final String NO_SEMESTER = "ASSIST_NO_SEMESTER";
    /** 429: the caller's AI calls of the last hour are spent ({@code Retry-After}). */
    public static final String RATE_LIMITED = "ASSIST_RATE_LIMITED";

    private AskProblems() {
    }

    static ErrorResponseException groupForbidden(String groupCode) {
        return forbidden("Немає доступу до даних групи %s: питати можна лише про групи, де ви викладаєте або є "
                .formatted(groupCode) + "куратором.");
    }

    static ErrorResponseException noGroups() {
        return forbidden("У цьому семестрі у вас немає груп, про студентів яких можна писати.");
    }

    static ErrorResponseException disciplineForbidden() {
        return forbidden("Немає доступу до цієї дисципліни групи: вона не ваша, а ви не куратор групи.");
    }

    static ErrorResponseException studentNotFound() {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.NOT_FOUND,
                "Студента не знайдено в цій групі за обраний період.");
        body.setType(ProblemTypes.NOT_FOUND);
        body.setTitle("Не знайдено");
        body.setProperty("code", STUDENT_NOT_FOUND);
        return new ErrorResponseException(HttpStatus.NOT_FOUND, body, null);
    }

    static BusinessRuleException noSemester() {
        return new BusinessRuleException(NO_SEMESTER, "Немає семестру на цю дату: оберіть інший період.");
    }

    static ErrorResponseException rateLimited(long retryAfterSeconds) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.TOO_MANY_REQUESTS,
                "Забагато запитів до ШІ за останню годину. Спробуйте трохи пізніше.");
        body.setType(ProblemTypes.TOO_MANY_REQUESTS);
        body.setTitle("Забагато запитів");
        body.setProperty("code", RATE_LIMITED);
        body.setProperty("retryable", true);
        ErrorResponseException exception = new ErrorResponseException(HttpStatus.TOO_MANY_REQUESTS, body, null);
        exception.getHeaders().set(HttpHeaders.RETRY_AFTER, Long.toString(Math.max(1, retryAfterSeconds)));
        return exception;
    }

    private static ErrorResponseException forbidden(String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, detail);
        body.setType(ProblemTypes.FORBIDDEN);
        body.setTitle("Доступ заборонено");
        body.setProperty("code", SCOPE_FORBIDDEN);
        return new ErrorResponseException(HttpStatus.FORBIDDEN, body, null);
    }
}
