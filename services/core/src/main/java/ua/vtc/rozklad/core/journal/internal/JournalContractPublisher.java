package ua.vtc.rozklad.core.journal.internal;

import java.util.Set;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.core.journal.JournalChangeSource;
import ua.vtc.rozklad.core.journal.JournalEntriesChanged;

/**
 * Turns the journal's in-process {@link JournalEntriesChanged} into the contract
 * {@code journal.entries.changed} v1 for notification (student digests, ROADMAP lane 2-4a). It listens
 * synchronously, inside the writer's transaction, and publishes the contract event there, so the outbox
 * ({@code event_publication}) stores it with the edit and a rolled-back write sends nothing.
 *
 * <p>Ids only (DEC-09): the gradebook, the group, the students and the columns; never a value. Only changes a
 * student may be told about go out: cells from the grid, the phone, the offline queue, a paste, an accepted AI
 * suggestion, a restored value and an own column with its cells. An import (the Sheets migration of past
 * months), a student label and the topic of a pair do not.
 */
@Component
class JournalContractPublisher {

    /** Sources whose changes reach the students' digests. */
    static final Set<JournalChangeSource> PUBLISHED = Set.of(JournalChangeSource.GRID, JournalChangeSource.PASTE,
            JournalChangeSource.PHONE, JournalChangeSource.OFFLINE_SYNC, JournalChangeSource.AI_ASSISTED,
            JournalChangeSource.RESTORE, JournalChangeSource.COLUMN);

    private final ApplicationEventPublisher publisher;

    JournalContractPublisher(ApplicationEventPublisher publisher) {
        this.publisher = publisher;
    }

    @EventListener
    void on(JournalEntriesChanged changed) {
        if (!PUBLISHED.contains(changed.source()) || changed.studentIds().isEmpty()) {
            return;
        }
        publisher.publishEvent(new ua.vtc.rozklad.contracts.events.JournalEntriesChanged(
                // момент правки (доменний годинник): з нього notification питає core про нові значення
                new EventEnvelope(UUID.randomUUID(), changed.occurredAt(), RozkladEvents.SCHEMA_VERSION), changed.gradebookId(), changed.groupId(), changed.studentIds(),
                changed.columnIds()));
    }
}
