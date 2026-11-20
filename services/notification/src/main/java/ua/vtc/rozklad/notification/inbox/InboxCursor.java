package ua.vtc.rozklad.notification.inbox;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.Base64;
import java.util.Objects;
import java.util.UUID;
import ua.vtc.rozklad.notification.web.FieldValidationException;

/**
 * Keyset position in an inbox page: the {@code (createdAt, id)} of the last item the client has. Opaque to the
 * client (base64url of {@code <instant>|<uuid>}), so the encoding may change without a contract change.
 */
record InboxCursor(Instant createdAt, UUID id) {

    static final String FIELD = "cursor";
    static final String INVALID = "Некоректна позиція списку. Оновіть сповіщення й гортайте знову.";
    private static final int MAX_LENGTH = 200;

    InboxCursor {
        Objects.requireNonNull(createdAt, "createdAt");
        Objects.requireNonNull(id, "id");
    }

    static InboxCursor of(InboxItem item) {
        return new InboxCursor(item.createdAt(), item.id());
    }

    String encode() {
        String raw = createdAt + "|" + id;
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw.getBytes(StandardCharsets.UTF_8));
    }

    /**
     * @return {@code null} for an absent or blank cursor (the first page)
     * @throws FieldValidationException 400 {@code errors[cursor]} when the value was not issued by this service
     */
    static InboxCursor decode(String value) {
        if (value == null || value.isBlank()) {
            return null;
        }
        if (value.length() > MAX_LENGTH) {
            throw new FieldValidationException(FIELD, INVALID);
        }
        String raw;
        try {
            raw = new String(Base64.getUrlDecoder().decode(value.strip()), StandardCharsets.UTF_8);
        } catch (IllegalArgumentException notBase64) {
            throw new FieldValidationException(FIELD, INVALID);
        }
        int separator = raw.indexOf('|');
        if (separator < 0) {
            throw new FieldValidationException(FIELD, INVALID);
        }
        try {
            return new InboxCursor(Instant.parse(raw.substring(0, separator)),
                    UUID.fromString(raw.substring(separator + 1)));
        } catch (DateTimeParseException | IllegalArgumentException malformed) {
            throw new FieldValidationException(FIELD, INVALID);
        }
    }
}
