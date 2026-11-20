package ua.vtc.rozklad.core.journal.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.JournalEntryAudit;
import ua.vtc.rozklad.core.journal.JournalEntryAuditRepository;
import ua.vtc.rozklad.core.journal.JournalEntryRepository;
import ua.vtc.rozklad.core.journal.internal.ColumnEntries.ColumnMove;
import ua.vtc.rozklad.core.journal.internal.JournalAudit.CellValues;

/** The seam of the column sync (§11.3, §11.9): which columns hold cells, and a moved column audited as MOVE. */
class JournalColumnEntriesTest {

    private static final Instant NOW = Instant.parse("2026-11-20T08:00:00Z");

    private final JournalEntryRepository entries = mock(JournalEntryRepository.class);
    private final JournalEntryAuditRepository audits = mock(JournalEntryAuditRepository.class);
    private final JournalColumnEntries columnEntries = new JournalColumnEntries(entries,
            new JournalAudit(audits, Clock.fixed(NOW, ZoneOffset.UTC)));

    @Test
    void onlyColumnsWithCellsHaveData() {
        UUID full = UUID.randomUUID();
        UUID empty = UUID.randomUUID();
        given(entries.findColumnIdsWithEntries(any())).willReturn(List.of(full));

        assertThat(columnEntries.withEntries(Set.of(full, empty))).containsExactly(full);
        assertThat(columnEntries.withEntries(Set.of())).isEmpty();
        then(entries).should().findColumnIdsWithEntries(any());
    }

    @Test
    void aMovedColumnIsAuditedByTheSystem() {
        UUID gradebook = UUID.randomUUID();
        UUID column = UUID.randomUUID();
        UUID lesson = UUID.randomUUID();
        columnEntries.moved(new ColumnMove(gradebook, column, LocalDate.of(2026, 10, 20), 3, 0,
                LocalDate.of(2026, 10, 20), 1, 0, lesson, null));

        ArgumentCaptor<JournalEntryAudit> saved = ArgumentCaptor.forClass(JournalEntryAudit.class);
        then(audits).should().save(saved.capture());
        JournalEntryAudit row = saved.getValue();
        assertThat(row.getOp()).isEqualTo(AuditOp.MOVE);
        assertThat(row.getGradebookId()).isEqualTo(gradebook);
        assertThat(row.getColumnId()).isEqualTo(column);
        assertThat(row.getActor()).isEqualTo(JournalAudit.SYSTEM_ACTOR);
        assertThat(row.getAt()).isEqualTo(NOW);
        assertThat(row.getBefore().get("pair").asInt()).isEqualTo(3);
        assertThat(row.getAfter().get("pair").asInt()).isEqualTo(1);
        assertThat(row.getAfter().get("lessonId").asString()).isEqualTo(lesson.toString());
        assertThat(row.getAfter().get("changeId").isNull()).isTrue();
    }

    @Test
    void cellSnapshotsRoundTrip() {
        UUID label = UUID.randomUUID();
        CellValues values = new CellValues(5, "в", "Доповідь", label, null);

        assertThat(JournalAudit.values(JournalAudit.snapshot(values))).isEqualTo(values);
        assertThat(JournalAudit.snapshot(null)).isNull();
        assertThat(JournalAudit.values(null)).isNull();
        then(audits).should(never()).save(any());
    }
}
