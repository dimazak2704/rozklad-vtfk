package ua.vtc.rozklad.core.rating.internal.extra;

import java.net.URI;
import java.time.Duration;
import java.time.LocalDate;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.error.ProblemTypes;

/**
 * Problems of extra points and the forecast (R-03, S-08) as ProblemDetails with a stable {@code code} and a
 * Ukrainian {@code detail} (ROADMAP §4.3); the shared handler adds {@code requestId}.
 */
public final class ExtraProblems {

    /** 409: the catalogue PUT names an older {@code version}. */
    public static final String TYPES_CHANGED = "RATING_EXTRA_TYPES_CHANGED";
    /** 409: {@code If-Match} names an older version of the claim. */
    public static final String CLAIM_CHANGED = "RATING_CLAIM_CHANGED";
    /** 409: the claim was approved or rejected already. */
    public static final String CLAIM_DECIDED = "RATING_CLAIM_ALREADY_DECIDED";
    /** 428: a decision without {@code If-Match}. */
    public static final String IF_MATCH_REQUIRED = "IF_MATCH_REQUIRED";
    /** 403: the account deciding is the claim's own student. */
    public static final String SELF_DECISION = "RATING_CLAIM_SELF_DECISION";
    /** 422: the claim window of the achievement's semester is over. */
    public static final String DEADLINE_PASSED = "RATING_CLAIM_DEADLINE_PASSED";
    /** 422: the achievement date is in no semester. */
    public static final String OUTSIDE_SEMESTER = "RATING_CLAIM_OUTSIDE_SEMESTER";
    /** 422: the student studies in no group today, so no curator can decide. */
    public static final String NO_GROUP = "RATING_CLAIM_NO_GROUP";
    /** 422: the student has {@link ExtraClaimService#OPEN_CLAIMS_MAX} claims of the semester waiting already. */
    public static final String TOO_MANY_OPEN = "RATING_CLAIM_TOO_MANY_OPEN";
    /** 413: the evidence file is larger than 5 MB. */
    public static final String EVIDENCE_TOO_LARGE = "RATING_EVIDENCE_TOO_LARGE";
    /** 422: the evidence is not a JPEG, PNG or PDF, or cannot be read. */
    public static final String EVIDENCE_UNSUPPORTED = "RATING_EVIDENCE_UNSUPPORTED";
    /** 422: no semester asked for and none active. */
    public static final String NO_SEMESTER = "RATING_NO_SEMESTER";
    /** 429: too many what-if simulations in a short time. */
    public static final String SIMULATION_LIMIT = "RATING_SIMULATION_LIMIT";

    private ExtraProblems() {
    }

    public static NotFoundException claimNotFound() {
        return new NotFoundException("Заявку не знайдено.");
    }

    public static NotFoundException evidenceNotFound() {
        return new NotFoundException("До заявки не додано доказу.");
    }

    public static NotFoundException semesterNotFound() {
        return new NotFoundException("Семестр не знайдено.");
    }

    public static ErrorResponseException typesChanged() {
        return problem(HttpStatus.CONFLICT, ProblemTypes.STALE_DATA, "Дані змінилися", TYPES_CHANGED,
                "Перелік досягнень щойно змінив інший адміністратор. Оновіть сторінку та повторіть дію.");
    }

    public static ErrorResponseException claimChanged() {
        return problem(HttpStatus.CONFLICT, ProblemTypes.STALE_DATA, "Дані змінилися", CLAIM_CHANGED,
                "Заявку щойно змінили. Оновіть сторінку та повторіть дію.");
    }

    public static ErrorResponseException claimDecided() {
        return problem(HttpStatus.CONFLICT, ProblemTypes.CONFLICT, "Заявку вже розглянуто", CLAIM_DECIDED,
                "Цю заявку вже погоджено або відхилено. Оновіть сторінку.");
    }

    public static ErrorResponseException ifMatchRequired() {
        return problem(HttpStatus.PRECONDITION_REQUIRED, ProblemTypes.BAD_REQUEST, "Потрібна версія запису",
                IF_MATCH_REQUIRED, "Не вказано версію заявки (заголовок If-Match). Оновіть сторінку та повторіть дію.");
    }

    public static ErrorResponseException selfDecision() {
        return problem(HttpStatus.FORBIDDEN, ProblemTypes.FORBIDDEN, "Доступ заборонено", SELF_DECISION,
                "Не можна розглядати власну заявку.");
    }

    public static ErrorResponseException deadlinePassed(LocalDate lastDay) {
        ErrorResponseException error = problem(HttpStatus.UNPROCESSABLE_CONTENT, ProblemTypes.BUSINESS_RULE,
                "Порушено правило", DEADLINE_PASSED,
                "Заявки за цей семестр приймалися до %s включно.".formatted(lastDay.format(
                        java.time.format.DateTimeFormatter.ofPattern("dd.MM.yyyy"))));
        error.getBody().setProperty("lastDay", lastDay.toString());
        return error;
    }

    public static ErrorResponseException outsideSemester() {
        return problem(HttpStatus.UNPROCESSABLE_CONTENT, ProblemTypes.BUSINESS_RULE, "Порушено правило",
                OUTSIDE_SEMESTER, "Дата досягнення не припадає на жоден семестр. Перевірте дату.");
    }

    public static ErrorResponseException noGroup() {
        return problem(HttpStatus.UNPROCESSABLE_CONTENT, ProblemTypes.BUSINESS_RULE, "Порушено правило", NO_GROUP,
                "Ви зараз не навчаєтеся в жодній групі, тому заявку нікому розглянути. Зверніться до відділення.");
    }

    public static ErrorResponseException tooManyOpen(int max) {
        ErrorResponseException error = problem(HttpStatus.UNPROCESSABLE_CONTENT, ProblemTypes.BUSINESS_RULE,
                "Порушено правило", TOO_MANY_OPEN, ("За цей семестр на розгляді вже %d ваших заявок. Дочекайтеся "
                        + "рішення куратора, тоді подайте нову.").formatted(max));
        error.getBody().setProperty("max", max);
        return error;
    }

    public static ErrorResponseException noSemester() {
        return problem(HttpStatus.UNPROCESSABLE_CONTENT, ProblemTypes.BUSINESS_RULE, "Порушено правило",
                NO_SEMESTER, "Зараз немає активного семестру.");
    }

    public static ErrorResponseException evidenceTooLarge() {
        return problem(HttpStatus.CONTENT_TOO_LARGE, ProblemTypes.BAD_REQUEST, "Файл завеликий", EVIDENCE_TOO_LARGE,
                "Доказ має бути не більшим за 5 МБ.");
    }

    public static ErrorResponseException evidenceUnsupported() {
        return problem(HttpStatus.UNPROCESSABLE_CONTENT, ProblemTypes.BUSINESS_RULE, "Непідтримуваний файл",
                EVIDENCE_UNSUPPORTED, "Додайте фото (JPEG чи PNG) або PDF, який відкривається.");
    }

    public static ErrorResponseException simulationLimit(Duration retryAfter) {
        ErrorResponseException error = problem(HttpStatus.TOO_MANY_REQUESTS, ProblemTypes.TOO_MANY_REQUESTS,
                "Забагато запитів", SIMULATION_LIMIT, "Забагато розрахунків поспіль. Зачекайте хвилинку.");
        error.getHeaders().set(HttpHeaders.RETRY_AFTER, Long.toString(Math.max(1, retryAfter.toSeconds())));
        return error;
    }

    /** {@code If-Match}: {@code "3"}, {@code W/"3"} or {@code 3}. */
    public static long version(String ifMatch) {
        if (ifMatch == null || ifMatch.isBlank()) {
            throw ifMatchRequired();
        }
        String tag = ifMatch.strip();
        if (tag.startsWith("W/")) {
            tag = tag.substring(2);
        }
        if (tag.length() >= 2 && tag.startsWith("\"") && tag.endsWith("\"")) {
            tag = tag.substring(1, tag.length() - 1);
        }
        try {
            return Long.parseLong(tag);
        } catch (NumberFormatException notAVersion) {
            throw FieldValidationException.of("If-Match", "Заголовок If-Match має містити версію заявки.");
        }
    }

    /** The ETag of a version: {@code "3"}. */
    public static String etag(long version) {
        return "\"" + version + "\"";
    }

    private static ErrorResponseException problem(HttpStatus status, URI type, String title, String code,
                                                  String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setType(type);
        body.setTitle(title);
        body.setProperty("code", code);
        return new ErrorResponseException(status, body, null);
    }
}
