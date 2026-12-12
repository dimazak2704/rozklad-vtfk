package ua.vtc.rozklad.core.journal.internal.export;

import java.net.URI;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.shared.error.ProblemTypes;

/**
 * Errors of the gradebook exports (J-07) as ProblemDetails with a stable {@code code} and a Ukrainian
 * {@code detail}. The converter codes are the same as the reports module's, so the web shows them alike.
 */
public final class ExportProblems {

    /** 503: notification's converter is down, unreachable or refuses core's token. */
    public static final String CONVERTER_UNAVAILABLE = "CONVERTER_UNAVAILABLE";
    /** 502: the converter answered with an error or an empty body. */
    public static final String CONVERSION_FAILED = "CONVERSION_FAILED";
    /** 422: the file is over {@value #MAX_BYTES} bytes. */
    public static final String TOO_LARGE = "EXPORT_TOO_LARGE";
    /** 404: the group has no gradebook in the semester. */
    public static final String NO_GRADEBOOKS = "GRADEBOOKS_NOT_FOUND";

    /** The largest export (the converter's and the document store's limit, DEC-42). */
    public static final int MAX_BYTES = 20 * 1024 * 1024;

    static final String CONVERTER_UNAVAILABLE_DETAIL =
            "Конвертер PDF зараз недоступний. Завантажте Word або Excel чи спробуйте пізніше.";
    static final String CONVERSION_FAILED_DETAIL =
            "Не вдалося перетворити журнал на PDF. Завантажте Word або Excel чи спробуйте ще раз.";
    static final String TOO_LARGE_DETAIL = "Файл журналу завеликий (понад 20 МБ).";
    static final String NO_GRADEBOOKS_DETAIL = "У групи немає журналів у цьому семестрі.";
    static final String NOT_OWN_DETAIL =
            "Вивантажити можна лише журнали власних дисциплін; усі журнали групи — куратор або адміністратор.";

    private ExportProblems() {
    }

    public static ErrorResponseException converterUnavailable(Throwable cause) {
        return problem(HttpStatus.SERVICE_UNAVAILABLE, ProblemTypes.SERVICE_UNAVAILABLE,
                "Конвертер PDF недоступний", CONVERTER_UNAVAILABLE_DETAIL, CONVERTER_UNAVAILABLE, cause);
    }

    public static ErrorResponseException conversionFailed(Throwable cause) {
        return problem(HttpStatus.BAD_GATEWAY, URI.create("urn:rozklad:problem:document-rendering"),
                "Не вдалося сформувати PDF", CONVERSION_FAILED_DETAIL, CONVERSION_FAILED, cause);
    }

    public static ErrorResponseException tooLarge() {
        return problem(HttpStatus.UNPROCESSABLE_CONTENT, ProblemTypes.BUSINESS_RULE, "Завеликий файл",
                TOO_LARGE_DETAIL, TOO_LARGE, null);
    }

    public static ErrorResponseException noGradebooks() {
        return problem(HttpStatus.NOT_FOUND, ProblemTypes.NOT_FOUND, "Не знайдено", NO_GRADEBOOKS_DETAIL,
                NO_GRADEBOOKS, null);
    }

    private static ErrorResponseException problem(HttpStatus status, URI type, String title, String detail,
                                                  String code, Throwable cause) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setType(type);
        body.setTitle(title);
        body.setProperty("code", code);
        return new ErrorResponseException(status, body, cause);
    }
}
