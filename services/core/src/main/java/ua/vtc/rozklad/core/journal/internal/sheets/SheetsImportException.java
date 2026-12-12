package ua.vtc.rozklad.core.journal.internal.sheets;

import java.net.URI;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;

/**
 * A Sheets journal migration that cannot go on: the shared handler answers with the prepared ProblemDetail (stable
 * {@code code}, Ukrainian {@code detail}, {@code requestId}). File problems never echo the file's content.
 */
public class SheetsImportException extends ErrorResponseException {

    /** 422: an empty file or no filled cell. */
    public static final String EMPTY = "SHEETS_EMPTY";
    /** 422: not .xlsx, .xls or .csv (ODS, DOCX, a picture, …). */
    public static final String FORMAT_UNSUPPORTED = "SHEETS_FORMAT_UNSUPPORTED";
    /** 422: damaged, password-protected, a zip bomb or too large once unpacked. */
    public static final String FILE_UNREADABLE = "SHEETS_FILE_UNREADABLE";
    /** 413: more than the upload limit. */
    public static final String FILE_TOO_LARGE = "SHEETS_FILE_TOO_LARGE";
    /** 422: no sheet with a student column and dated columns, or the requested sheet is not in the file. */
    public static final String LAYOUT_NOT_FOUND = "SHEETS_LAYOUT_NOT_FOUND";
    /** 404: unknown, expired or someone else's preview. */
    public static final String EXPIRED = "SHEETS_PREVIEW_EXPIRED";
    /** 409: the gradebook changed since the preview. */
    public static final String REVISION_CHANGED = "SHEETS_REVISION_CHANGED";
    /** 422: overrides that do not fit the preview (an unknown column, a target of another gradebook, …). */
    public static final String OVERRIDE_INVALID = "SHEETS_OVERRIDE_INVALID";
    /** 422: nothing to write after the overrides. */
    public static final String NOTHING_TO_APPLY = "SHEETS_NOTHING_TO_APPLY";
    /** 404: unknown import or someone else's. */
    public static final String IMPORT_NOT_FOUND = "SHEETS_IMPORT_NOT_FOUND";
    /** 409: the import was already undone. */
    public static final String ALREADY_UNDONE = "SHEETS_IMPORT_ALREADY_UNDONE";
    /** 409: cells of the import were changed after it, so it cannot be undone as a whole. */
    public static final String UNDO_CONFLICT = "SHEETS_UNDO_CONFLICT";

    private final String code;

    private SheetsImportException(HttpStatus status, String code, String slug, String title, String detail,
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

    static SheetsImportException empty() {
        return file(EMPTY, "Файл порожній. Оберіть файл журналу з Google Sheets.", null);
    }

    static SheetsImportException noData() {
        return file(EMPTY, "У таблиці немає жодної заповненої клітинки.", null);
    }

    static SheetsImportException unsupported(String detail) {
        return file(FORMAT_UNSUPPORTED, detail, null);
    }

    static SheetsImportException unreadable(String detail, Throwable cause) {
        return file(FILE_UNREADABLE, detail, cause);
    }

    public static SheetsImportException tooLarge(long maxBytes) {
        return new SheetsImportException(HttpStatus.CONTENT_TOO_LARGE, FILE_TOO_LARGE, "sheets-file-too-large",
                "Файл завеликий", "Файл журналу має бути не більшим за %d МБ.".formatted(maxBytes / (1024 * 1024)),
                Map.of(), null);
    }

    static SheetsImportException layoutNotFound(String detail) {
        return new SheetsImportException(HttpStatus.UNPROCESSABLE_CONTENT, LAYOUT_NOT_FOUND, "sheets-layout",
                "Журнал у файлі не знайдено", detail, Map.of(), null);
    }

    static SheetsImportException expired() {
        return new SheetsImportException(HttpStatus.NOT_FOUND, EXPIRED, "sheets-preview-expired",
                "Перегляд не знайдено", "Сервер уже не пам'ятає цей файл. Завантажте його ще раз.", Map.of(), null);
    }

    static SheetsImportException revisionChanged(long current) {
        return new SheetsImportException(HttpStatus.CONFLICT, REVISION_CHANGED, "sheets-revision-changed",
                "Журнал змінився", "Після перегляду в журналі з'явилися зміни. Завантажте файл ще раз, щоб "
                        + "побачити актуальний стан.", Map.of("currentRevision", current), null);
    }

    static SheetsImportException overrideInvalid(String detail) {
        return new SheetsImportException(HttpStatus.UNPROCESSABLE_CONTENT, OVERRIDE_INVALID, "sheets-override",
                "Зіставлення не підходить", detail, Map.of(), null);
    }

    static SheetsImportException nothingToApply() {
        return new SheetsImportException(HttpStatus.UNPROCESSABLE_CONTENT, NOTHING_TO_APPLY, "sheets-nothing",
                "Нічого переносити", "Немає жодної клітинки, яку можна перенести: зіставте стовпці й студентів.",
                Map.of(), null);
    }

    static SheetsImportException importNotFound() {
        return new SheetsImportException(HttpStatus.NOT_FOUND, IMPORT_NOT_FOUND, "sheets-import-not-found",
                "Імпорт не знайдено", "Такого перенесення з Google Sheets у цьому журналі немає.", Map.of(), null);
    }

    static SheetsImportException alreadyUndone() {
        return new SheetsImportException(HttpStatus.CONFLICT, ALREADY_UNDONE, "sheets-import-undone",
                "Уже скасовано", "Це перенесення вже скасовано.", Map.of(), null);
    }

    static SheetsImportException undoConflict(int changed) {
        return new SheetsImportException(HttpStatus.CONFLICT, UNDO_CONFLICT, "sheets-undo-conflict",
                "Клітинки вже змінено", ("Після перенесення змінено клітинок: %d. Скасувати перенесення цілком не "
                        + "можна: виправте ці клітинки вручну або через історію.").formatted(changed),
                Map.of("changedCells", changed), null);
    }

    private static SheetsImportException file(String code, String detail, Throwable cause) {
        return new SheetsImportException(HttpStatus.UNPROCESSABLE_CONTENT, code, "sheets-file",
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
