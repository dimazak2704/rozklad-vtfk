package ua.vtc.rozklad.core.reports.internal;

import java.net.URI;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.shared.error.ProblemTypes;

/**
 * Errors of the reports module as ProblemDetails with a stable {@code code} and a Ukrainian {@code detail}. They
 * are {@link ErrorResponseException}s, so the shared handler renders them and adds {@code requestId}.
 */
public final class ReportProblems {

    public static final String KIND_NOT_FOUND = "REPORT_KIND_NOT_FOUND";
    public static final String FORMAT_NOT_SUPPORTED = "REPORT_FORMAT_NOT_SUPPORTED";
    public static final String FORBIDDEN = "REPORT_FORBIDDEN";
    public static final String NOT_LINKED = "ACCOUNT_NOT_LINKED_TO_STUDENT";
    public static final String NOT_LINKED_TO_TEACHER = "ACCOUNT_NOT_LINKED_TO_TEACHER";
    public static final String JOB_NOT_FOUND = "REPORT_JOB_NOT_FOUND";
    public static final String NOT_READY = "REPORT_NOT_READY";
    public static final String FAILED = "REPORT_FAILED";
    public static final String TOO_LARGE = "REPORT_TOO_LARGE";
    public static final String QUEUE_FULL = "REPORT_QUEUE_FULL";
    public static final String INTERRUPTED = "REPORT_INTERRUPTED";
    public static final String CONVERTER_UNAVAILABLE = "CONVERTER_UNAVAILABLE";
    public static final String CONVERSION_FAILED = "CONVERSION_FAILED";
    public static final String PAGE_OUT_OF_RANGE = "PAGE_OUT_OF_RANGE";
    public static final String SIGNATORIES_CHANGED = "SIGNATORIES_CHANGED";

    static final String CONVERTER_UNAVAILABLE_DETAIL =
            "Конвертер PDF зараз недоступний. Завантажте DOCX або XLSX чи спробуйте пізніше.";
    static final String CONVERSION_FAILED_DETAIL =
            "Не вдалося перетворити документ на PDF. Завантажте DOCX або XLSX чи спробуйте ще раз.";
    static final String TOO_LARGE_DETAIL = "Документ завеликий (понад 20 МБ). Звузьте параметри звіту.";
    static final String FAILED_DETAIL = "Не вдалося сформувати документ. Спробуйте ще раз або повідомте адміністратора.";
    static final String INTERRUPTED_DETAIL = "Формування документа перервано перезапуском сервера. Спробуйте ще раз.";

    private ReportProblems() {
    }

    public static ErrorResponseException kindNotFound(String kind) {
        return problem(HttpStatus.NOT_FOUND, ProblemTypes.NOT_FOUND, "Не знайдено",
                "Звіту «%s» немає в каталозі.".formatted(kind), KIND_NOT_FOUND);
    }

    public static ErrorResponseException formatNotSupported(String title, String formats) {
        return problem(HttpStatus.BAD_REQUEST, ProblemTypes.BAD_REQUEST, "Некоректний запит",
                "«%s» можна отримати лише у форматах: %s.".formatted(title, formats), FORMAT_NOT_SUPPORTED);
    }

    public static ErrorResponseException forbidden(String detail) {
        return problem(HttpStatus.FORBIDDEN, ProblemTypes.FORBIDDEN, "Доступ заборонено", detail, FORBIDDEN);
    }

    public static ErrorResponseException notLinkedToStudent() {
        return problem(HttpStatus.FORBIDDEN, ProblemTypes.FORBIDDEN, "Доступ заборонено",
                "Ваш обліковий запис не прив'язано до студента. Зверніться до куратора групи.", NOT_LINKED);
    }

    /** A staff account without a teacher record asked for its own teacher report (the timesheet). */
    public static ErrorResponseException notLinkedToTeacher() {
        return problem(HttpStatus.FORBIDDEN, ProblemTypes.FORBIDDEN, "Доступ заборонено",
                "Ваш обліковий запис не повʼязано з викладачем. Зверніться до адміністратора.", NOT_LINKED_TO_TEACHER);
    }

    /** 404 for an unknown job and for someone else's job alike (existence is not leaked). */
    public static ErrorResponseException jobNotFound() {
        return problem(HttpStatus.NOT_FOUND, ProblemTypes.NOT_FOUND, "Не знайдено",
                "Документ не знайдено: його не існує або минув термін зберігання (7 днів).", JOB_NOT_FOUND);
    }

    public static ErrorResponseException notReady() {
        return problem(HttpStatus.CONFLICT, ProblemTypes.CONFLICT, "Документ ще готується",
                "Документ ще формується. Зачекайте на сповіщення «Документ готовий».", NOT_READY);
    }

    /** A failed job read back: the stored code decides the status (503 for the converter, 500 otherwise). */
    public static ErrorResponseException failedJob(String code, String message) {
        String detail = message == null || message.isBlank() ? FAILED_DETAIL : message;
        if (CONVERTER_UNAVAILABLE.equals(code)) {
            return converterUnavailable(null);
        }
        if (TOO_LARGE.equals(code)) {
            return problem(HttpStatus.UNPROCESSABLE_CONTENT, ProblemTypes.BUSINESS_RULE, "Завеликий документ",
                    detail, TOO_LARGE);
        }
        return problem(HttpStatus.INTERNAL_SERVER_ERROR, URI.create("urn:rozklad:problem:document-rendering"),
                "Не вдалося сформувати документ", detail, code == null ? FAILED : code);
    }

    public static ErrorResponseException tooLarge() {
        return problem(HttpStatus.UNPROCESSABLE_CONTENT, ProblemTypes.BUSINESS_RULE, "Завеликий документ",
                TOO_LARGE_DETAIL, TOO_LARGE);
    }

    public static ErrorResponseException queueFull() {
        return problem(HttpStatus.SERVICE_UNAVAILABLE, ProblemTypes.SERVICE_UNAVAILABLE, "Черга документів заповнена",
                "Зараз формується забагато документів. Спробуйте за хвилину.", QUEUE_FULL);
    }

    public static ErrorResponseException converterUnavailable(Throwable cause) {
        return new ErrorResponseException(HttpStatus.SERVICE_UNAVAILABLE, body(HttpStatus.SERVICE_UNAVAILABLE,
                ProblemTypes.SERVICE_UNAVAILABLE, "Конвертер PDF недоступний", CONVERTER_UNAVAILABLE_DETAIL,
                CONVERTER_UNAVAILABLE), cause);
    }

    public static ErrorResponseException conversionFailed(Throwable cause) {
        return new ErrorResponseException(HttpStatus.BAD_GATEWAY, body(HttpStatus.BAD_GATEWAY,
                URI.create("urn:rozklad:problem:document-rendering"), "Не вдалося сформувати PDF",
                CONVERSION_FAILED_DETAIL, CONVERSION_FAILED), cause);
    }

    public static ErrorResponseException pageOutOfRange(int pageCount) {
        ProblemDetail body = body(HttpStatus.UNPROCESSABLE_CONTENT, ProblemTypes.BUSINESS_RULE, "Немає такої сторінки",
                "У документі %d стор.".formatted(pageCount), PAGE_OUT_OF_RANGE);
        body.setProperty("pageCount", pageCount);
        return new ErrorResponseException(HttpStatus.UNPROCESSABLE_CONTENT, body, null);
    }

    public static ErrorResponseException signatoriesChanged() {
        return problem(HttpStatus.CONFLICT, ProblemTypes.STALE_DATA, "Дані змінилися",
                "Підписантів щойно змінив інший користувач. Оновіть сторінку та повторіть дію.", SIGNATORIES_CHANGED);
    }

    private static ErrorResponseException problem(HttpStatus status, URI type, String title, String detail,
                                                  String code) {
        return new ErrorResponseException(status, body(status, type, title, detail, code), null);
    }

    private static ProblemDetail body(HttpStatus status, URI type, String title, String detail, String code) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setType(type);
        body.setTitle(title);
        body.setProperty("code", code);
        return body;
    }
}
