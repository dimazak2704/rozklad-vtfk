package ua.vtc.rozklad.core.assist;

import java.net.URI;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * An AI call that did not give an answer. It is an {@link ErrorResponseException}, so when a caller lets it through
 * the shared handler answers with the prepared ProblemDetail ({@code code}, Ukrainian {@code detail},
 * {@code requestId}). A caller with a rules path catches it and goes on without AI («rules paths always complete»,
 * DEC-10), using {@link #code()} to tell the cases apart.
 */
public class AssistException extends ErrorResponseException {

    /** 503: the purpose is switched off, or the importer has no AI provider. */
    public static final String AI_DISABLED = "AI_DISABLED";
    /** 503: the importer could not be reached (down, timeout, token refused). */
    public static final String AI_UNAVAILABLE = "AI_UNAVAILABLE";
    /** 429: the daily AI budget or the purpose's daily cap is spent. */
    public static final String AI_BUDGET_EXCEEDED = "AI_BUDGET_EXCEEDED";
    /** 422: the masked request still looked personal (core's own check or the importer guard), or was too big. */
    public static final String AI_PAYLOAD_REJECTED = "AI_PAYLOAD_REJECTED";
    /** 502: the provider's answer did not fit the purpose's schema. */
    public static final String AI_ANSWER_INVALID = "AI_ANSWER_INVALID";

    /** Seconds a client should wait before trying a timed-out call again ({@code Retry-After}). */
    public static final int RETRY_AFTER_SECONDS = 30;

    private final String code;
    private final boolean retryable;

    private AssistException(HttpStatus status, String code, String slug, String title, String detail,
                            Throwable cause) {
        this(status, code, slug, title, detail, cause, false);
    }

    private AssistException(HttpStatus status, String code, String slug, String title, String detail,
                            Throwable cause, boolean retryable) {
        super(status, problem(status, code, slug, title, detail), cause);
        this.code = code;
        this.retryable = retryable;
        getBody().setProperty("retryable", retryable);
    }

    public String code() {
        return code;
    }

    /**
     * {@code true} when the same request may succeed a little later (a cold or busy provider, a malformed answer);
     * the ProblemDetail carries it as {@code retryable}, with {@code Retry-After} for a timeout.
     */
    public boolean retryable() {
        return retryable;
    }

    public static AssistException purposeDisabled(AssistPurpose purpose) {
        return new AssistException(HttpStatus.SERVICE_UNAVAILABLE, AI_DISABLED, "ai-disabled", "ШІ вимкнено",
                "Функцію ШІ «%s» вимкнено адміністратором. Скористайтеся звичайним способом.".formatted(purpose.title()),
                null);
    }

    public static AssistException providerOff() {
        return new AssistException(HttpStatus.SERVICE_UNAVAILABLE, AI_DISABLED, "ai-disabled", "ШІ вимкнено",
                "ШІ не налаштовано на сервері. Скористайтеся звичайним способом.", null);
    }

    public static AssistException unavailable(Throwable cause) {
        return new AssistException(HttpStatus.SERVICE_UNAVAILABLE, AI_UNAVAILABLE, "ai-unavailable",
                "ШІ недоступний", "Сервіс ШІ зараз не відповідає. Спробуйте пізніше або скористайтеся звичайним способом.",
                cause, true);
    }

    /**
     * The importer did not answer in time. The first AI call after a deploy is much slower than the next ones (cold
     * services, the provider compiles the answer schema), so the message says to repeat the request.
     */
    public static AssistException timedOut(Throwable cause) {
        AssistException timedOut = new AssistException(HttpStatus.SERVICE_UNAVAILABLE, AI_UNAVAILABLE,
                "ai-unavailable", "ШІ не встиг відповісти", "ШІ не встиг відповісти: перший запит після запуску "
                + "сервера триває довше. Спробуйте ще раз за пів хвилини.", cause, true);
        timedOut.getHeaders().set(HttpHeaders.RETRY_AFTER, Integer.toString(RETRY_AFTER_SECONDS));
        return timedOut;
    }

    public static AssistException budgetExceeded() {
        return new AssistException(HttpStatus.TOO_MANY_REQUESTS, AI_BUDGET_EXCEEDED, "ai-budget-exceeded",
                "Вичерпано ліміт ШІ", "Денний ліміт запитів до ШІ вичерпано. Спробуйте завтра.", null);
    }

    public static AssistException payloadRejected() {
        return new AssistException(HttpStatus.UNPROCESSABLE_CONTENT, AI_PAYLOAD_REJECTED, "ai-payload-rejected",
                "Запит до ШІ відхилено", "Запит до ШІ відхилено: у ньому могли лишитися персональні дані. "
                        + "Приберіть імена, телефони й адреси та спробуйте ще раз.", null);
    }

    public static AssistException payloadTooLarge(int maxChars) {
        return new AssistException(HttpStatus.UNPROCESSABLE_CONTENT, AI_PAYLOAD_REJECTED, "ai-payload-rejected",
                "Запит до ШІ відхилено", "Запит до ШІ завеликий (понад %d символів). Скоротіть його.".formatted(maxChars),
                null);
    }

    public static AssistException answerInvalid() {
        return new AssistException(HttpStatus.BAD_GATEWAY, AI_ANSWER_INVALID, "ai-answer-invalid",
                "Некоректна відповідь ШІ", "ШІ повернув відповідь, яку не вдалося використати. Спробуйте ще раз.",
                null, true);
    }

    private static ProblemDetail problem(HttpStatus status, String code, String slug, String title, String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setType(URI.create("urn:rozklad:problem:" + slug));
        body.setTitle(title);
        body.setProperty("code", code);
        return body;
    }
}
