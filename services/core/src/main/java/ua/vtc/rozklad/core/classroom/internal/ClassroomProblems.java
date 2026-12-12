package ua.vtc.rozklad.core.classroom.internal;

import java.net.URI;
import java.util.List;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.classroom.internal.gateway.ClassroomGatewayException;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.error.ProblemTypes;

/**
 * Classroom error codes (ProblemDetail {@code code}, ROADMAP §4.3 rule 1) and the Ukrainian texts of per-row
 * failures. An unknown gradebook or group is a plain 404; a gradebook the caller does not teach is 403 like in the
 * journal ({@code JOURNAL_NOT_OWNER}).
 */
public final class ClassroomProblems {

    /** 403: the caller has no relation to the gradebook or group. */
    public static final String NOT_TEACHING = "CLASSROOM_NOT_TEACHING";
    /** 403: the caller reads the gradebook (curator, viewer, substitute, admin) but only its owner manages classes. */
    public static final String READ_ONLY = "CLASSROOM_READ_ONLY";
    /** 403: the export and the group's codes are for the group's curator and the admin. */
    public static final String CURATOR_ONLY = "CLASSROOM_CURATOR_ONLY";
    /** 409: the gradebook already has a class (unlink it first). */
    public static final String ALREADY_LINKED = "CLASSROOM_ALREADY_LINKED";
    /** 409: {@code If-Match} names an older version of the link. */
    public static final String LINK_CHANGED = "CLASSROOM_LINK_CHANGED";
    /** 428: an unlink without {@code If-Match}. */
    public static final String IF_MATCH_REQUIRED = "IF_MATCH_REQUIRED";
    /** 409: the settings PUT carries an older {@code version}. */
    public static final String SETTINGS_CHANGED = "CLASSROOM_SETTINGS_CHANGED";
    /** 422: no {@code semesterId} and no active semester. */
    public static final String NO_SEMESTER = "CLASSROOM_NO_SEMESTER";
    /** 422: the chosen provider is not configured on this server. */
    public static final String PROVIDER_NOT_READY = "CLASSROOM_PROVIDER_NOT_READY";
    /** 422: the group has no class with a code to send. */
    public static final String NO_CODES = "CLASSROOM_NO_CODES";
    /** 404: Google has no such course for the teacher. */
    public static final String COURSE_NOT_FOUND = "CLASSROOM_COURSE_NOT_FOUND";
    /** 422: the course to link is archived, declined or suspended. */
    public static final String COURSE_NOT_LINKABLE = "CLASSROOM_COURSE_NOT_LINKABLE";
    /** 429: Google's quota; retry later. */
    public static final String RATE_LIMITED = "CLASSROOM_RATE_LIMITED";
    /** 503: Google (or auth) does not answer. */
    public static final String UNAVAILABLE = "CLASSROOM_UNAVAILABLE";
    /** 409: provider {@code teacher} and the teacher has not connected Google Classroom (lane 3-8c). */
    public static final String GRANT_REQUIRED = "CLASSROOM_GRANT_REQUIRED";
    /** 502: Google refused the credentials (a revoked grant, delegation not allowed in the Admin console). */
    public static final String UNAUTHORIZED = "CLASSROOM_UNAUTHORIZED";
    /** 503: the provider is not configured (key file, domain). */
    public static final String NOT_CONFIGURED = "CLASSROOM_NOT_CONFIGURED";
    /** Per row and 422: the teacher has no e-mail in the college's Workspace domain. */
    public static final String OWNER_EMAIL = "CLASSROOM_OWNER_EMAIL";
    /** Per row and 422: Google refused the call for this actor. */
    public static final String PERMISSION_DENIED = "CLASSROOM_PERMISSION_DENIED";
    /** Per row and 422: Google refused the course (a precondition, an invalid value). */
    public static final String REJECTED = "CLASSROOM_REJECTED";

    /** Seconds a client waits after Google's quota error before trying again. */
    static final int RETRY_AFTER_SECONDS = 30;

    private ClassroomProblems() {
    }

    static NotFoundException gradebookNotFound() {
        return new NotFoundException("Журнал не знайдено.");
    }

    static NotFoundException groupNotFound() {
        return new NotFoundException("Групу не знайдено.");
    }

    static NotFoundException linkNotFound() {
        return new NotFoundException("Журнал не має прив'язаного класу.");
    }

    static NotFoundException semesterNotFound() {
        return new NotFoundException("Семестр не знайдено.");
    }

    static ErrorResponseException notTeaching() {
        return forbidden(NOT_TEACHING, "Ви не викладаєте в цьому журналі чи групі в цьому семестрі.");
    }

    static ErrorResponseException readOnly() {
        return forbidden(READ_ONLY, "Класи створює й відв'язує лише викладач журналу; вам доступний перегляд.");
    }

    static ErrorResponseException curatorOnly() {
        return forbidden(CURATOR_ONLY, "Список класів групи доступний куратору групи та адміністратору.");
    }

    static ErrorResponseException alreadyLinked() {
        return status(HttpStatus.CONFLICT, ProblemTypes.CONFLICT, "Конфлікт", ALREADY_LINKED,
                "Журнал уже має клас. Відв'яжіть його, щоб прив'язати інший.");
    }

    static ErrorResponseException linkChanged() {
        return status(HttpStatus.CONFLICT, ProblemTypes.STALE_DATA, "Дані змінилися", LINK_CHANGED,
                "Клас журналу щойно змінив інший користувач. Оновіть сторінку та повторіть дію.");
    }

    static ErrorResponseException settingsChanged() {
        return status(HttpStatus.CONFLICT, ProblemTypes.STALE_DATA, "Дані змінилися", SETTINGS_CHANGED,
                "Налаштування класів щойно змінив інший адміністратор. Оновіть сторінку та повторіть дію.");
    }

    static ErrorResponseException ifMatchRequired() {
        return status(HttpStatus.PRECONDITION_REQUIRED, ProblemTypes.BAD_REQUEST, "Потрібна версія запису",
                IF_MATCH_REQUIRED, "Не вказано версію запису (заголовок If-Match). Оновіть сторінку та повторіть дію.");
    }

    static BusinessRuleException noSemester() {
        return new BusinessRuleException(NO_SEMESTER, "Немає активного семестру: оберіть семестр.");
    }

    static BusinessRuleException providerNotReady() {
        return new BusinessRuleException(PROVIDER_NOT_READY,
                "Цей спосіб підключення до Google Classroom не налаштовано на сервері.");
    }

    static BusinessRuleException noCodes() {
        return new BusinessRuleException(NO_CODES, "У групи ще немає класів з кодом: спершу створіть класи.");
    }

    static ErrorResponseException courseNotFound() {
        return status(HttpStatus.NOT_FOUND, ProblemTypes.NOT_FOUND, "Не знайдено", COURSE_NOT_FOUND,
                "Клас не знайдено серед ваших класів Google Classroom.");
    }

    static BusinessRuleException courseNotLinkable() {
        return new BusinessRuleException(COURSE_NOT_LINKABLE,
                "Цей клас архівовано, відхилено чи призупинено: прив'язати можна лише активний клас.");
    }

    /**
     * A gateway failure of one call outside a batch (link, the course list), or the failure that stopped a batch;
     * {@code results} (may be empty) are the rows the batch finished before it.
     */
    static ErrorResponseException gateway(ClassroomGatewayException e, List<?> results) {
        ErrorResponseException problem = switch (e.reason()) {
            case RATE_LIMITED -> status(HttpStatus.TOO_MANY_REQUESTS, ProblemTypes.TOO_MANY_REQUESTS,
                    "Забагато запитів", RATE_LIMITED,
                    "Google Classroom тимчасово обмежив кількість запитів. Спробуйте за хвилину.");
            case UNAVAILABLE -> status(HttpStatus.SERVICE_UNAVAILABLE, ProblemTypes.SERVICE_UNAVAILABLE,
                    "Сервіс недоступний", UNAVAILABLE,
                    "Google Classroom зараз не відповідає. Спробуйте трохи пізніше.");
            case GRANT_REQUIRED -> status(HttpStatus.CONFLICT, ProblemTypes.CONFLICT, "Потрібен доступ",
                    GRANT_REQUIRED, "Підключіть Google Classroom у профілі, щоб створювати класи.");
            case UNAUTHORIZED -> status(HttpStatus.BAD_GATEWAY, ProblemTypes.SERVICE_UNAVAILABLE,
                    "Google відхилив доступ", UNAUTHORIZED,
                    "Google відхилив доступ до Classroom. Перепідключіть Google Classroom у профілі або "
                            + "зверніться до адміністратора.");
            case NOT_CONFIGURED -> status(HttpStatus.SERVICE_UNAVAILABLE, ProblemTypes.SERVICE_UNAVAILABLE,
                    "Не налаштовано", NOT_CONFIGURED,
                    "Підключення до Google Classroom не налаштовано на сервері. Зверніться до адміністратора.");
            case NOT_FOUND -> courseNotFound();
            case ACTOR_EMAIL, PERMISSION_DENIED, FAILED_PRECONDITION, INVALID, ALREADY_EXISTS ->
                    status(HttpStatus.UNPROCESSABLE_CONTENT, ProblemTypes.BUSINESS_RULE, "Google відмовив",
                            rowCode(e), rowMessage(e));
        };
        if (results != null && !results.isEmpty()) {
            problem.getBody().setProperty("results", results);
        }
        if (e.reason() == ClassroomGatewayException.Reason.RATE_LIMITED) {
            problem.getHeaders().set(HttpHeaders.RETRY_AFTER, String.valueOf(RETRY_AFTER_SECONDS));
        }
        return problem;
    }

    /** The code of a per-row failure that does not stop a batch. */
    static String rowCode(ClassroomGatewayException e) {
        return switch (e.reason()) {
            case ACTOR_EMAIL -> OWNER_EMAIL;
            case PERMISSION_DENIED -> PERMISSION_DENIED;
            case NOT_FOUND -> COURSE_NOT_FOUND;
            default -> REJECTED;
        };
    }

    /** The Ukrainian text of a per-row failure (Google's own message is never shown: it may name people). */
    static String rowMessage(ClassroomGatewayException e) {
        return switch (e.reason()) {
            case ACTOR_EMAIL -> "У вашій картці викладача немає пошти коледжу в Google Workspace: попросіть "
                    + "адміністратора її вказати.";
            case PERMISSION_DENIED -> "Google не дозволив створити клас від вашого імені. Класи можна створювати "
                    + "лише з акаунта коледжу в Google Workspace for Education.";
            case NOT_FOUND -> "Google не знайшов клас.";
            case FAILED_PRECONDITION -> "Google не прийняв клас: перевірте, що акаунт активний, а назва класу "
                    + "не містить посилань.";
            default -> "Google не прийняв запит на створення класу.";
        };
    }

    private static ErrorResponseException forbidden(String code, String detail) {
        return status(HttpStatus.FORBIDDEN, ProblemTypes.FORBIDDEN, "Доступ заборонено", code, detail);
    }

    private static ErrorResponseException status(HttpStatus status, URI type, String title, String code,
                                                 String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setType(type);
        body.setTitle(title);
        body.setProperty("code", code);
        return new ErrorResponseException(status, body, null);
    }
}
