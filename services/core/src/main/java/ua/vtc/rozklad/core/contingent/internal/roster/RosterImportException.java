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

    /** 422: empty file. */
    public static final String FILE_EMPTY = "ROSTER_FILE_EMPTY";
    /** 422: not .xlsx, .xls or .csv (ODS, DOCX, a picture, …). */
    public static final String FILE_UNSUPPORTED = "ROSTER_FILE_UNSUPPORTED";
    /** 422: damaged, password-protected, a zip bomb or too large once unpacked. */
    public static final String FILE_UNREADABLE = "ROSTER_FILE_UNREADABLE";
    /** 413: more than the group-list limit. */
    public static final String FILE_TOO_LARGE = "ROSTER_FILE_TOO_LARGE";
    /** 422: the file has no cells at all. */
    public static final String NO_DATA = "ROSTER_NO_DATA";
    /** 422: a layout (overrides) that does not fit the file. */
    public static final String LAYOUT_INVALID = "ROSTER_LAYOUT_INVALID";
    /** 404: unknown, expired or someone else's import. */
    public static final String NOT_FOUND = "ROSTER_IMPORT_NOT_FOUND";
    /** 409: the list or the groups changed since the dry run that was shown. */
    public static final String STALE = "ROSTER_IMPORT_STALE";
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
        return file(FILE_EMPTY, "Файл порожній. Оберіть файл зі списком групи.", null);
    }

    public static RosterImportException unsupported(String detail) {
        return file(FILE_UNSUPPORTED, detail, null);
    }

    public static RosterImportException unreadable(String detail, Throwable cause) {
        return file(FILE_UNREADABLE, detail, cause);
    }

    public static RosterImportException noData() {
        return file(NO_DATA, "У файлі немає жодної заповненої клітинки.", null);
    }

    public static RosterImportException tooLarge(long maxBytes) {
        return new RosterImportException(HttpStatus.CONTENT_TOO_LARGE, FILE_TOO_LARGE, "roster-file-too-large",
                "Файл завеликий", "Список групи має бути не більшим за %d МБ.".formatted(maxBytes / (1024 * 1024)),
                Map.of(), null);
    }

    /** {@code errors}: field → Ukrainian message. */
    public static RosterImportException layout(Map<String, String> errors) {
        return new RosterImportException(HttpStatus.UNPROCESSABLE_CONTENT, LAYOUT_INVALID, "roster-layout-invalid",
                "Структура не підходить до файлу", "Перевірте ролі стовпців і номери рядків.",
                Map.of("errors", errors.entrySet().stream()
                        .map(error -> Map.of("field", error.getKey(), "message", error.getValue())).toList()), null);
    }

    public static RosterImportException notFound() {
        return new RosterImportException(HttpStatus.NOT_FOUND, NOT_FOUND, "roster-import-not-found",
                "Імпорт не знайдено", "Імпорт не знайдено або він застарів. Завантажте файл ще раз.", Map.of(), null);
    }

    public static RosterImportException stale() {
        return new RosterImportException(HttpStatus.CONFLICT, STALE, "roster-import-stale", "Дані змінилися",
                "Після перегляду змінилися структура списку або студенти групи. Перегляньте результат ще раз.",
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
