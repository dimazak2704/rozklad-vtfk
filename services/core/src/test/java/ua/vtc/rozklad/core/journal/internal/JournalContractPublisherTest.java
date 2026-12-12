package ua.vtc.rozklad.core.journal.internal;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.ArrayList;
import java.util.EnumSet;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import ua.vtc.rozklad.contracts.events.PlatformEvents;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.core.journal.JournalChangeSource;
import ua.vtc.rozklad.core.journal.JournalEntriesChanged;

/** The journal's in-process change becomes the ids-only contract event of the student digests. */
class JournalContractPublisherTest {

    private static final UUID GRADEBOOK = UUID.fromString("0190f0a0-0000-7000-8000-00000000d001");
    private static final UUID GROUP = UUID.fromString("0190f0a0-0000-7000-8000-00000000e001");
    private static final UUID STUDENT = UUID.fromString("0190f0a0-0000-7000-8000-00000000c001");
    private static final UUID COLUMN = UUID.fromString("0190f0a0-0000-7000-8000-00000000f001");
    private static final Instant EDITED = Instant.parse("2026-11-20T09:15:00Z");

    private final List<Object> published = new ArrayList<>();
    private final JournalContractPublisher publisher = new JournalContractPublisher(published::add);

    @Test
    void aGridEditGoesOutWithIdsOnlyAndTheMomentOfTheEdit() {
        publisher.on(changed(JournalChangeSource.GRID, List.of(STUDENT)));

        assertThat(published).singleElement().isInstanceOfSatisfying(
                ua.vtc.rozklad.contracts.events.JournalEntriesChanged.class, event -> {
                    assertThat(event.gradebookId()).isEqualTo(GRADEBOOK);
                    assertThat(event.groupId()).isEqualTo(GROUP);
                    assertThat(event.studentIds()).containsExactly(STUDENT);
                    assertThat(event.columnIds()).containsExactly(COLUMN);
                    assertThat(event.occurredAt()).isEqualTo(EDITED);
                    assertThat(event.version()).isEqualTo(RozkladEvents.SCHEMA_VERSION);
                    assertThat(PlatformEvents.routingKey(event)).isEqualTo(PlatformEvents.JOURNAL_ENTRIES_CHANGED);
                });
    }

    @ParameterizedTest
    @EnumSource(value = JournalChangeSource.class, names = {"IMPORT", "STUDENT_LABEL", "LESSON_LOG"})
    void importsLabelsAndTopicsAreNotForTheStudents(JournalChangeSource source) {
        publisher.on(changed(source, List.of(STUDENT)));

        assertThat(published).isEmpty();
    }

    @Test
    void everyOtherSourceIsPublished() {
        // перескладання (3-1a) не змінює клітинок: його оцінка — у боргу, не в журналі
        EnumSet<JournalChangeSource> expected = EnumSet.complementOf(EnumSet.of(JournalChangeSource.IMPORT,
                JournalChangeSource.STUDENT_LABEL, JournalChangeSource.LESSON_LOG, JournalChangeSource.RETAKE));

        assertThat(JournalContractPublisher.PUBLISHED).containsExactlyInAnyOrderElementsOf(expected);
    }

    @Test
    void aChangeWithoutStudentsIsNotPublished() {
        publisher.on(changed(JournalChangeSource.COLUMN, List.of()));

        assertThat(published).isEmpty();
    }

    private static JournalEntriesChanged changed(JournalChangeSource source, List<UUID> students) {
        return new JournalEntriesChanged(GRADEBOOK, GROUP, 7, List.of(COLUMN), students, source, EDITED);
    }
}
