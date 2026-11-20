package ua.vtc.rozklad.notification.inbox;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import ua.vtc.rozklad.notification.web.FieldValidationException;

class InboxCursorTest {

    @Test
    void roundTripsAndIsUrlSafe() {
        InboxCursor cursor = new InboxCursor(Instant.parse("2026-11-20T08:00:00.123456Z"),
                UUID.fromString("0190f0a0-0000-7000-8000-00000000f001"));

        String encoded = cursor.encode();

        assertThat(encoded).matches("[A-Za-z0-9_-]+");
        assertThat(InboxCursor.decode(encoded)).isEqualTo(cursor);
    }

    @Test
    void anAbsentCursorMeansTheFirstPage() {
        assertThat(InboxCursor.decode(null)).isNull();
        assertThat(InboxCursor.decode("  ")).isNull();
    }

    @ParameterizedTest
    @ValueSource(strings = {"not base64!", "bm8tc2VwYXJhdG9y", "MjAyNnxub3QtYS11dWlk"})
    void aCursorThatWasNotIssuedIsAFieldError(String value) {
        assertThatThrownBy(() -> InboxCursor.decode(value))
                .isInstanceOfSatisfying(FieldValidationException.class,
                        error -> assertThat(error.getField()).isEqualTo("cursor"));
    }

    @Test
    void aValidInstantWithABadIdOrAHugeValueIsRefused() {
        String badId = Base64.getUrlEncoder().withoutPadding()
                .encodeToString("2026-11-20T08:00:00Z|nope".getBytes(StandardCharsets.UTF_8));

        assertThatThrownBy(() -> InboxCursor.decode(badId)).isInstanceOf(FieldValidationException.class);
        assertThatThrownBy(() -> InboxCursor.decode("A".repeat(500))).isInstanceOf(FieldValidationException.class);
    }
}
