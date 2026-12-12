package ua.vtc.rozklad.core.cabinet.internal;

import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.error.ProblemTypes;

/** Problems of the student cabinet: stable {@code code}s with Ukrainian {@code detail}s (ROADMAP §4.3). */
public final class CabinetProblems {

    public static final String CALENDAR_TOKEN_CHANGED = "CALENDAR_TOKEN_CHANGED";

    private CabinetProblems() {
    }

    /** 404 for a calendar address that is unknown, rotated or revoked: never says which. */
    public static NotFoundException calendarNotFound() {
        return new NotFoundException("Календар за цією адресою не знайдено. Створіть нове посилання в кабінеті.");
    }

    public static NotFoundException studentNotFound() {
        return new NotFoundException("Студента не знайдено");
    }

    public static NotFoundException changeNotFound() {
        return new NotFoundException("Зміну розкладу не знайдено");
    }

    public static ErrorResponseException calendarTokenChanged() {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT,
                "Посилання на календар щойно змінили в іншій вкладці чи на іншому пристрої. Оновіть сторінку.");
        body.setType(ProblemTypes.STALE_DATA);
        body.setTitle("Дані змінилися");
        body.setProperty("code", CALENDAR_TOKEN_CHANGED);
        return new ErrorResponseException(HttpStatus.CONFLICT, body, null);
    }

    /**
     * {@code If-Match}: {@code "3"}, {@code W/"3"} or {@code 3}; {@code null} when the header is absent.
     *
     * @throws FieldValidationException the header holds no version
     */
    public static Long optionalVersion(String ifMatch) {
        if (ifMatch == null || ifMatch.isBlank()) {
            return null;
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
            throw FieldValidationException.of("If-Match", "Заголовок If-Match має містити версію запису.");
        }
    }
}
