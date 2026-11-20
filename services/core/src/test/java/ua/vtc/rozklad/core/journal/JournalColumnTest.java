package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.journal.JournalColumn.LessonLink;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

class JournalColumnTest {

    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);
    private static final LessonLink LINK = new LessonLink(UUID.randomUUID(), LessonOrigin.TEMPLATE, LessonKind.MIXED,
            UUID.randomUUID(), false, null);

    @Test
    void lessonColumnSitsAtItsPairAndRemembersWhereItMovedFrom() {
        JournalColumn column = JournalColumn.lesson(UUID.randomUUID(), MONDAY, 3, 0, LINK);

        assertThat(column.getKind()).isEqualTo(ColumnKind.LESSON);
        assertThat(column.getPosition()).isEqualTo(3);
        assertThat(column.lessonLink()).isEqualTo(LINK);
        assertThat(column.getMovedFromDate()).isNull();

        column.orphan();
        column.moveTo(MONDAY, 1, 0);
        column.reactivate();

        assertThat(column.getSlotPair()).isEqualTo(1);
        assertThat(column.getPosition()).isEqualTo(1);
        assertThat(column.getMovedFromDate()).isEqualTo(MONDAY);
        assertThat(column.getMovedFromPair()).isEqualTo(3);
        assertThat(column.getState()).isEqualTo(ColumnState.ACTIVE);
    }

    @Test
    void slotMustBeAPairOfTheDay() {
        assertThatThrownBy(() -> JournalColumn.lesson(UUID.randomUUID(), MONDAY, 9, 0, LINK))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> JournalColumn.lesson(UUID.randomUUID(), MONDAY, 1, -1, LINK))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void gradebookRevisionGrowsWithEverySyncThatChangedIt() {
        Gradebook gradebook = new Gradebook(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID());

        gradebook.columnsSynced(Instant.parse("2026-10-19T08:00:00Z"));
        gradebook.columnsSynced(Instant.parse("2026-10-20T08:00:00Z"));

        assertThat(gradebook.getRevision()).isEqualTo(2);
        assertThat(gradebook.getSyncedAt()).isEqualTo(Instant.parse("2026-10-20T08:00:00Z"));
    }
}
