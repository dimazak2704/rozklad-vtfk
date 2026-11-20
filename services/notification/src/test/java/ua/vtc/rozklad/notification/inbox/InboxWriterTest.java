package ua.vtc.rozklad.notification.inbox;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;

/** What {@link InboxWriter} accepts, cleans and refuses before anything reaches the database. */
class InboxWriterTest {

    private static final UUID ACCOUNT = UUID.fromString("0190f0a0-0000-7000-8000-00000000e001");
    private static final Instant NOW = Instant.parse("2026-11-20T08:00:00.123456789Z");

    private final InboxStore store = mock(InboxStore.class);
    private final InboxChangedPublisher publisher = mock(InboxChangedPublisher.class);
    private final InboxWriter writer = new InboxWriter(store, publisher, Clock.fixed(NOW, ZoneId.of("Europe/Kyiv")));

    @Test
    void storesCleanTextAndAnnouncesTheChange() {
        when(store.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(1);

        assertThat(writer.write(ACCOUNT, "STUDENT_DEBT", "  Борг з КМ  ", "   ", " /s/debts?from=inbox ", "e1"))
                .isTrue();

        verify(store).insertIfAbsent(any(), eq(ACCOUNT), eq("STUDENT_DEBT"), eq("Борг з КМ"), isNull(),
                eq("/s/debts?from=inbox"), eq("e1"), eq(Instant.parse("2026-11-20T08:00:00.123456Z")));
        verify(publisher).changed(ACCOUNT);
    }

    @Test
    void aDuplicateIsNotAnnounced() {
        when(store.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(0);

        assertThat(writer.write(ACCOUNT, "STUDENT_DEBT", "Борг", null, null, "e1")).isFalse();

        verify(publisher, never()).changed(any());
    }

    @Test
    void tooLongTextIsCutWithAnEllipsisNotLost() {
        when(store.insertIfAbsent(any(), any(), any(), any(), any(), any(), any(), any())).thenReturn(1);

        writer.write(ACCOUNT, "CURATOR_DAILY", "т".repeat(500), "б".repeat(5000), null, "e2");

        ArgumentCaptor<String> title = ArgumentCaptor.forClass(String.class);
        ArgumentCaptor<String> body = ArgumentCaptor.forClass(String.class);
        verify(store).insertIfAbsent(any(), any(), any(), title.capture(), body.capture(), isNull(), anyString(),
                any());
        assertThat(title.getValue()).hasSize(InboxWriter.MAX_TITLE).endsWith("…");
        assertThat(body.getValue()).hasSize(InboxWriter.MAX_BODY).endsWith("…");
    }

    @ParameterizedTest
    @ValueSource(strings = {"//evil.example/x", "https://evil.example", "javascript:alert(1)", "/\\evil.example",
            "/s/grades with space", "s/grades"})
    void aLinkOutsideTheAppIsRefused(String link) {
        assertThatThrownBy(() -> writer.write(ACCOUNT, "STUDENT_DEBT", "Борг", null, link, "e3"))
                .isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(store, publisher);
    }

    @ParameterizedTest
    @ValueSource(strings = {"student_debt", "", "1KIND", "KIND-1", "A_VERY_LONG_KIND_NAME_THAT_DOES_NOT_FIT_IN_40"})
    void anUnknownShapeOfKindIsRefused(String kind) {
        assertThatThrownBy(() -> writer.write(ACCOUNT, kind, "Борг", null, null, "e4"))
                .isInstanceOf(IllegalArgumentException.class);
        verifyNoInteractions(store, publisher);
    }

    @Test
    void aTitleAndADedupKeyAreRequired() {
        assertThatThrownBy(() -> writer.write(ACCOUNT, "STUDENT_DEBT", "  ", null, null, "e5"))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> writer.write(ACCOUNT, "STUDENT_DEBT", "Борг", null, null, " "))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> writer.write(ACCOUNT, "STUDENT_DEBT", "Борг", null, null, "k".repeat(201)))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> writer.write(null, "STUDENT_DEBT", "Борг", null, null, "e5"))
                .isInstanceOf(NullPointerException.class);
        verifyNoInteractions(store, publisher);
    }
}
