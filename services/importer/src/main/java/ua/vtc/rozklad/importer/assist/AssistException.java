package ua.vtc.rozklad.importer.assist;

import java.util.List;
import java.util.Objects;
import org.springframework.http.HttpStatus;

/**
 * An assist call that cannot be answered, as a ProblemDetail with a stable {@code code} core maps to its own errors
 * (ROADMAP §5.7, core {@code ImporterAssistClient}): the type slug is the code in lower kebab case, so a 503
 * «disabled» is recognisable by its code and by its type.
 */
public class AssistException extends RuntimeException {

    public static final String PURPOSE_UNKNOWN = "AI_PURPOSE_UNKNOWN";
    public static final String PAYLOAD_REJECTED = "AI_PAYLOAD_REJECTED";
    public static final String DISABLED = "AI_DISABLED";
    public static final String UNAVAILABLE = "AI_UNAVAILABLE";
    public static final String BUDGET_EXCEEDED = "AI_BUDGET_EXCEEDED";
    public static final String ANSWER_INVALID = "AI_ANSWER_INVALID";

    private final HttpStatus status;
    private final String code;
    private final String title;
    private final List<String> reasons;

    AssistException(HttpStatus status, String code, String title, String detail, List<String> reasons) {
        super(detail);
        this.status = Objects.requireNonNull(status);
        this.code = Objects.requireNonNull(code);
        this.title = title;
        this.reasons = List.copyOf(reasons);
    }

    static AssistException unknownPurpose() {
        return new AssistException(HttpStatus.NOT_FOUND, PURPOSE_UNKNOWN, "Не знайдено",
                "Такої цілі допомоги ШІ немає.", List.of());
    }

    static AssistException rejected(List<String> reasons) {
        return new AssistException(HttpStatus.UNPROCESSABLE_CONTENT, PAYLOAD_REJECTED, "Дані не можна передати ШІ",
                "Запит до ШІ містить персональні дані, тому його не надіслано.", reasons);
    }

    static AssistException disabled(String detail) {
        return new AssistException(HttpStatus.SERVICE_UNAVAILABLE, DISABLED, "ШІ вимкнено", detail, List.of());
    }

    static AssistException unavailable(String detail) {
        return new AssistException(HttpStatus.SERVICE_UNAVAILABLE, UNAVAILABLE, "ШІ тимчасово недоступний", detail,
                List.of());
    }

    static AssistException budget(String detail) {
        return new AssistException(HttpStatus.TOO_MANY_REQUESTS, BUDGET_EXCEEDED, "Вичерпано денний ліміт ШІ", detail,
                List.of());
    }

    static AssistException answerInvalid(String detail) {
        return new AssistException(HttpStatus.BAD_GATEWAY, ANSWER_INVALID, "Відповідь ШІ непридатна", detail,
                List.of());
    }

    public HttpStatus status() {
        return status;
    }

    public String code() {
        return code;
    }

    public String title() {
        return title;
    }

    /** Categories of a rejected payload ({@link AssistPayloadGuard.Reason} names); never the text itself. */
    public List<String> reasons() {
        return reasons;
    }

    /** {@code AI_PAYLOAD_REJECTED} → {@code ai-payload-rejected}. */
    public String typeSlug() {
        return code.toLowerCase(java.util.Locale.ROOT).replace('_', '-');
    }
}
