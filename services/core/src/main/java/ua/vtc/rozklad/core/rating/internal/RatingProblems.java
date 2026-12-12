package ua.vtc.rozklad.core.rating.internal;

import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.rating.RatingScheme;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.ProblemTypes;

/**
 * Errors of the rating module as ProblemDetails with a stable {@code code} and a Ukrainian {@code detail}; they
 * are {@link ErrorResponseException}s, so the shared handler renders them and adds {@code requestId}.
 */
public final class RatingProblems {

    /** 409: another admin changed the formula after it was read. */
    public static final String SCHEME_CHANGED = "RATING_SCHEME_CHANGED";
    /** 409: another admin changed a coefficient row after it was read; {@code disciplineId} names it. */
    public static final String COEFFICIENT_CHANGED = "RATING_COEFFICIENT_CHANGED";

    private RatingProblems() {
    }

    static ErrorResponseException schemeChanged() {
        return stale(SCHEME_CHANGED,
                "Формулу рейтингу щойно змінив інший адміністратор. Оновіть сторінку та повторіть дію.", null);
    }

    static ErrorResponseException coefficientChanged(UUID disciplineId) {
        return stale(COEFFICIENT_CHANGED,
                "Коефіцієнт дисципліни щойно змінив інший адміністратор. Оновіть сторінку та повторіть дію.",
                disciplineId);
    }

    /** The scheme's problems as 400 field errors under {@code scheme.}. */
    static void throwIfInvalid(RatingScheme scheme) {
        List<RatingScheme.Problem> problems = scheme.problems();
        FieldErrors errors = new FieldErrors();
        problems.forEach(problem -> errors.add("scheme." + problem.field(), problem.message()));
        errors.throwIfAny();
    }

    private static ErrorResponseException stale(String code, String detail, UUID disciplineId) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail);
        body.setType(ProblemTypes.STALE_DATA);
        body.setTitle("Дані змінилися");
        body.setProperty("code", code);
        if (disciplineId != null) {
            body.setProperty("disciplineId", disciplineId);
        }
        return new ErrorResponseException(HttpStatus.CONFLICT, body, null);
    }
}
