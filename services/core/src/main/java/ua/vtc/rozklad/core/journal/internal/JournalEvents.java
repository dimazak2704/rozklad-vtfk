package ua.vtc.rozklad.core.journal.internal;

import java.time.Clock;
import java.util.Collection;
import java.util.List;
import java.util.Objects;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.journal.JournalChangeSource;
import ua.vtc.rozklad.core.journal.JournalEntriesChanged;
import ua.vtc.rozklad.core.journal.JournalStructureChanged;

/**
 * Publishes the journal's in-process events inside the writer's transaction (ROADMAP §5.9), so module listeners
 * ({@code @ApplicationModuleListener}) get them only after the commit and a rolled-back write publishes nothing they
 * see. Ids are sorted and distinct; an empty structure change is not published.
 */
@Component
class JournalEvents {

    private final ApplicationEventPublisher publisher;
    private final Clock clock;

    JournalEvents(ApplicationEventPublisher publisher, Clock clock) {
        this.publisher = publisher;
        this.clock = clock;
    }

    /** Cells, an own column or a student label of the gradebook changed; {@code revision} is the new one. */
    void entriesChanged(GradebookAccess access, long revision, Collection<UUID> columnIds,
                        Collection<UUID> studentIds, JournalChangeSource source) {
        publisher.publishEvent(new JournalEntriesChanged(access.gradebookId(), access.groupId(), revision,
                sorted(columnIds), sorted(studentIds), source, clock.instant(), access.accountId()));
    }

    /** The gradebooks' columns or the dictionary entries they use changed; nothing for an empty list. */
    void structureChanged(Collection<UUID> gradebookIds, JournalStructureChanged.Reason reason) {
        List<UUID> ids = sorted(gradebookIds);
        if (!ids.isEmpty()) {
            publisher.publishEvent(new JournalStructureChanged(ids, reason));
        }
    }

    private static List<UUID> sorted(Collection<UUID> ids) {
        return ids.stream().filter(Objects::nonNull).distinct().sorted().toList();
    }
}
