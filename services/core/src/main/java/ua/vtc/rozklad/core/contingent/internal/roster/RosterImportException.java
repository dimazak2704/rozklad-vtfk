package ua.vtc.rozklad.core.contingent.internal.roster;

import java.net.URI;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * A group-list import that cannot go on: the shared handler answers with the prepared ProblemDetail (stable
 * {@code code}, Ukrainian {@code detail}, {@code requestId}). File problems never echo the file's content.
 */
public class RosterImportException extends ErrorResponseException {

    /** 422: an empty file, no filled cell or no pasted rows. */
    public static final String EMPTY = "ROSTER_EMPTY";
    /** 422: not .xlsx, .xls or .csv (ODS, DOCX, a picture, …). */
    public static final String FORMAT_UNSUPPORTED = "ROSTER_FORMAT_UNSUPPORTED";
    /** 422: damaged, password-protected, a zip bomb or too large once unpacked. */
    public static final String FILE_UNREADABLE = "ROSTER_FILE_UNREADABLE";
    /** 413: more than the group-list limit. */
    public static final String FILE_TOO_LARGE = "ROSTER_FILE_TOO_LARGE";
    /** 422: column roles or rows that contradict each other or do not fit the file. */
    public static final String MAPPING_INVALID = "ROSTER_MAPPING_INVALID";
    /** 404: unknown, expired, already saved or someone else's import. */
    public static final String EXPIRED = "ROSTER_IMPORT_EXPIRED";
    /** 409: a newer check exists, or the list or the groups changed since the check that was shown. */
    public static final String CHANGED = "ROSTER_IMPORT_CHANGED";
    /** 422: the import still has errors; nothing was saved. */
    public static final String INVALID = "ROSTER_IMPORT_INVALID";

    private final String code;

    private RosterImportException(HttpStatus status, String code, String slug, String title, String detail,
                                  Map<String, Object> properties, Throwable cause) {
        super(status, problem(status, code, slug, title, detail, properties), cause);
        this.code = code;
    }

    public String code() {
        return code;
    }

    @Override
    public String getMessage() {
        return code + ": " + getBody().getDetail();
    }

    public static RosterImportException empty() {
        return file(EMPTY, "Файл порожній. Оберіть файл зі списком групи.", null);
    }

    public static RosterImportException unsupported(String detail) {
        return file(FORMAT_UNSUPPORTED, detail, null);
    }

    public static RosterImportException unreadable(String detail, Throwable cause) {
        return file(FILE_UNREADABLE, detail, cause);
    }

    public static RosterImportException noData() {
        return file(EMPTY, "У таблиці немає жодної заповненої клітинки.", null);
    }

    public static RosterImportException tooLarge(long maxBytes) {
        return new RosterImportException(HttpStatus.CONTENT_TOO_LARGE, FILE_TOO_LARGE, "roster-file-too-large",
                "Файл завеликий", "Список групи має бути не більшим за %d МБ.".formatted(maxBytes / (1024 * 1024)),
                Map.of(), null);
    }

    /** {@code errors}: field → Ukrainian message; the detail joins the messages. */
    public static RosterImportException layout(Map<String, String> errors) {
        return new RosterImportException(HttpStatus.UNPROCESSABLE_CONTENT, MAPPING_INVALID, "roster-mapping-invalid",
                "Ролі стовпців суперечать одна одній", String.join(" ", errors.values()),
                Map.of("errors", errors.entrySet().stream()
                        .map(error -> Map.of("field", error.getKey(), "message", error.getValue())).toList()), null);
    }

    public static RosterImportException expired() {
        return new RosterImportException(HttpStatus.NOT_FOUND, EXPIRED, "roster-import-expired",
                "Імпорт не знайдено", "Сервер уже не пам'ятає цей файл. Завантажте його ще раз.", Map.of(), null);
    }

    /** A newer check of the same import exists (another tab, a double click). */
    public static RosterImportException newerCheck() {
        return new RosterImportException(HttpStatus.CONFLICT, CHANGED, "roster-import-changed", "Перевірку оновлено",
                "Перевірку вже оновлено в іншій вкладці. Перевірте список ще раз.", Map.of(), null);
    }

    /** What would be saved differs from the check that was shown (roles, date, group or the students changed). */
    public static RosterImportException changed() {
        return new RosterImportException(HttpStatus.CONFLICT, CHANGED, "roster-import-changed", "Дані змінилися",
                "Після перевірки змінилися ролі стовпців, група, дата або студенти групи. Перевірте список ще раз.",
                Map.of(), null);
    }

    public static RosterImportException invalid(String detail, Map<String, Object> properties) {
        return new RosterImportException(HttpStatus.UNPROCESSABLE_CONTENT, INVALID, "roster-import-invalid",
                "Список має помилки", detail, properties, null);
    }

    private static RosterImportException file(String code, String detail, Throwable cause) {
        return new RosterImportException(HttpStatus.UNPROCESSABLE_CONTENT, code, "roster-file",
                "Файл не вдалося прочитати", detail, Map.of(), cause);
    }

    private static ProblemDetail problem(HttpStatus status, String code, String slug, String title, String detail,
                                         Map<String, Object> properties) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, detail);
        body.setType(URI.create("urn:rozklad:problem:" + slug));
        body.setTitle(title);
        body.setProperty("code", code);
        properties.forEach(body::setProperty);
        return body;
    }
}
