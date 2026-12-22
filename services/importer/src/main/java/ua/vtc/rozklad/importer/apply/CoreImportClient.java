package ua.vtc.rozklad.importer.apply;

import java.io.IOException;
import java.net.ConnectException;
import java.net.http.HttpConnectTimeoutException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.core.OAuth2AuthorizationException;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;
import org.springframework.web.client.RestClientResponseException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.JsonNodeFactory;

/**
 * Calls core's import endpoints with the {@code rozklad-importer} service-account token (role
 * SERVICE, allowed on {@code /api/admin/import/**}). Each call carries {@code Idempotency-Key}
 * {@code import-job:<id>:<step>} so core may deduplicate a retried step; the importer itself never
 * repeats a step that already succeeded.
 */
@Component
public class CoreImportClient {

    public static final String IDEMPOTENCY_HEADER = "Idempotency-Key";

    private static final Logger log = LoggerFactory.getLogger(CoreImportClient.class);
    private static final int MAX_FIELD_ERRORS = 5;
    private static final Pattern INDEXED = Pattern.compile("^([A-Za-z]+)\\[(\\d+)]");
    /** The draft named at the end of core's refusal of a used key: «… (чернетка «назва»).» */
    private static final Pattern EARLIER_DRAFT = Pattern.compile("\\(чернетка («.*»)\\)");
    private static final Map<String, String> POSITIONS = Map.of(
            "items", "рядок", "teachers", "викладач", "groups", "група", "disciplines", "дисципліна",
            "rooms", "аудиторія", "aliases", "синонім", "lessons", "заняття", "periods", "період",
            "groupSemesters", "тижні групи");

    private final RestClient coreRestClient;

    public CoreImportClient(RestClient coreRestClient) {
        this.coreRestClient = coreRestClient;
    }

    public JsonNode importCatalog(CoreImportPayloads.CatalogRequest request, String idempotencyKey) {
        return post("/api/admin/import/catalog", "довідники (групи, викладачів, дисципліни, аудиторії)", request,
                idempotencyKey);
    }

    /**
     * Core keeps the key with the draft it created: the same request returns that draft, a changed one (the answer
     * was lost, then the reviewer edited the import) is a 409 on every apply, reported with the ways out.
     */
    public JsonNode importTimetable(CoreImportPayloads.TimetableRequest request, String idempotencyKey) {
        try {
            return post("/api/admin/import/timetable", "розклад", request, idempotencyKey);
        } catch (CoreImportException e) {
            String detail = e.problem() == null ? "" : e.problem().path("detail").asString("");
            if (e.status() == 409 && detail.contains(IDEMPOTENCY_HEADER)) {
                throw new CoreImportException(e.status(), earlierDraft(detail), e.problem(), e);
            }
            throw e;
        }
    }

    private static String earlierDraft(String detail) {
        Matcher name = EARLIER_DRAFT.matcher(detail);
        return "Попередня спроба вже створила на сервері розкладу чернетку" + (name.find() ? " " + name.group(1) : "")
                + ", а після неї цей імпорт змінено, тож застосувати його вдруге не можна. Внесіть зміни в чернетку "
                + "в розділі «Розклад» або завантажте файл ще раз: тоді буде створено нову чернетку.";
    }

    public JsonNode importLoad(CoreImportPayloads.LoadRequest request, String idempotencyKey) {
        return post("/api/admin/import/load", "навантаження", request, idempotencyKey);
    }

    public JsonNode importChanges(CoreImportPayloads.ChangesRequest request, String idempotencyKey) {
        return post("/api/admin/import/changes", "розпорядження", request, idempotencyKey);
    }

    /**
     * {@code POST /api/admin/import/calendar-periods}: an upsert of the calendar's periods by source key in one
     * transaction; {@code dryRun} checks everything and rolls back (no Idempotency-Key then, a check is not a step).
     */
    public JsonNode importCalendarPeriods(CoreImportPayloads.CalendarPeriodsRequest request, boolean dryRun,
                                         String idempotencyKey) {
        return post("/api/admin/import/calendar-periods" + (dryRun ? "?dryRun=true" : ""), "періоди графіка",
                request, dryRun ? null : idempotencyKey);
    }

    /**
     * The exception message is shown to the dispatcher: plain Ukrainian, without paths, HTTP codes
     * or JSON field names; those go to the log.
     */
    private JsonNode post(String path, String what, Object body, String idempotencyKey) {
        try {
            RestClient.RequestBodySpec request = coreRestClient.post()
                    .uri(path)
                    .contentType(MediaType.APPLICATION_JSON);
            if (idempotencyKey != null) {
                request = request.header(IDEMPOTENCY_HEADER, idempotencyKey);
            }
            JsonNode response = request
                    .body(body)
                    .retrieve()
                    .body(JsonNode.class);
            return response == null ? JsonNodeFactory.instance.objectNode() : response;
        } catch (RestClientResponseException e) {
            int status = e.getStatusCode().value();
            String detail = detailOf(e);
            log.warn("Core rejected {}: HTTP {} {}", path, status, detail);
            throw new CoreImportException(status, rejection(status, what, detail), problemOf(e), e);
        } catch (RuntimeException e) {
            log.warn("Core call {} failed: {}", path, e.toString());
            // перевірка (dryRun, без ключа) нічого не зберігає, тож загублена відповідь там нічого не означає
            throw new CoreImportException(0, idempotencyKey != null && answerLost(e)
                    ? "Сервер розкладу не відповів, тож невідомо, чи він зберіг " + what + ". Застосуйте імпорт ще "
                            + "раз, перш ніж змінювати щось у ньому."
                    : "Сервер розкладу недоступний — " + what + " не передано. Спробуйте пізніше.", e);
        }
    }

    /** The request was sent, but no complete answer came: core may have saved it. Not so without a connection or a token. */
    private static boolean answerLost(RuntimeException error) {
        boolean io = false;
        for (Throwable cause = error; cause != null; cause = cause.getCause()) {
            if (cause instanceof ConnectException || cause instanceof HttpConnectTimeoutException
                    || cause instanceof OAuth2AuthorizationException) {
                return false;
            }
            io |= cause instanceof IOException;
        }
        return io;
    }

    static String rejection(int status, String what, String detail) {
        if (status == 401 || status == 403) {
            return "Сервер розкладу відмовив імпорту в доступі — " + what + " не передано. Повідомте адміністратора "
                    + "системи.";
        }
        if (status >= 500) {
            return "Сервер розкладу не зміг зберегти " + what + " через внутрішню помилку. Спробуйте пізніше.";
        }
        return "Сервер розкладу не прийняв " + what + (detail == null ? "." : ": " + detail);
    }

    /**
     * {@code detail} of core's ProblemDetail plus its field errors, so the admin sees what was
     * rejected; a list index becomes a human position («рядок 3»), the rest of the field path is dropped.
     */
    static String detailOf(RestClientResponseException e) {
        JsonNode problem;
        try {
            problem = e.getResponseBodyAs(JsonNode.class);
        } catch (RuntimeException unreadable) {
            return null;
        }
        if (problem == null || !problem.isObject()) {
            return null;
        }
        StringBuilder text = new StringBuilder();
        JsonNode detail = problem.get("detail");
        if (detail != null && detail.isString()) {
            text.append(detail.asString());
        }
        JsonNode errors = problem.get("errors");
        if (errors != null && errors.isArray() && !errors.isEmpty()) {
            List<String> fields = new ArrayList<>();
            for (JsonNode error : errors) {
                if (fields.size() == MAX_FIELD_ERRORS) {
                    fields.add("ще " + (errors.size() - MAX_FIELD_ERRORS));
                    break;
                }
                String position = position(error.path("field").asString(""));
                String message = error.path("message").asString("");
                fields.add(position == null ? message : position + ": " + message);
            }
            text.append(text.isEmpty() ? "" : " ").append('(').append(String.join("; ", fields)).append(')');
        }
        return text.isEmpty() ? null : text.toString();
    }

    private static JsonNode problemOf(RestClientResponseException e) {
        try {
            JsonNode problem = e.getResponseBodyAs(JsonNode.class);
            return problem != null && problem.isObject() ? problem : null;
        } catch (RuntimeException unreadable) {
            return null;
        }
    }

    /** «items[2].groupCode» → «рядок 3»; a field without a list index → {@code null}. */
    static String position(String field) {
        Matcher matcher = INDEXED.matcher(field);
        if (!matcher.find()) {
            return null;
        }
        return POSITIONS.getOrDefault(matcher.group(1), "запис") + " " + (Integer.parseInt(matcher.group(2)) + 1);
    }
}
