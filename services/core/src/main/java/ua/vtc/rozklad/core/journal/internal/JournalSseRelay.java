package ua.vtc.rozklad.core.journal.internal;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.annotation.PreDestroy;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Executor;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import ua.vtc.rozklad.core.journal.Gradebook;
import ua.vtc.rozklad.core.journal.GradebookRepository;
import ua.vtc.rozklad.core.journal.JournalEntriesChanged;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.JournalStructureChanged;
import ua.vtc.rozklad.core.shared.sse.SseBroadcaster;
import ua.vtc.rozklad.core.shared.sse.SseEventTypes;

/**
 * Relays the journal's in-process events to the open SSE streams of the gradebook's readers (ROADMAP 1-2a, J-06):
 * {@value SseEventTypes#JOURNAL_CHANGED} {@code {gradebookId, revision}} to every account
 * {@link JournalQueries#readersOf} lists (owners, substitutes whose access lasts, the curator). Ids and a number
 * only, never names or values: a client refetches the gradebook with {@code If-None-Match}.
 * <p>
 * The author is not left out by account: their other tabs must refresh too (a save in one tab flashes the grid in
 * another). The author's own tab already holds the new revision from the batch response, so a client drops an event
 * whose revision is not higher than the one it holds. A structure change ({@link JournalStructureChanged}: the column
 * sync, an edited mark or label, a scale) carries {@code reason}, because an edited mark or label changes what a
 * gradebook shows without changing its revision; a client refetches on it whatever the revision.
 * <p>
 * Nothing is sent for a rolled-back write: the work starts after the commit. It runs on one background thread with a
 * bounded queue, so a write never waits for the readers lookup and a college-wide edit touching hundreds of
 * gradebooks never holds a request or more than one database connection. Live updates are best effort: a full queue
 * drops the event with a warning, and clients also refresh on focus.
 */
@Component
class JournalSseRelay {

    static final int QUEUE_CAPACITY = 1000;

    private static final Logger log = LoggerFactory.getLogger(JournalSseRelay.class);

    private final JournalQueries queries;
    private final GradebookRepository gradebooks;
    private final SseBroadcaster broadcaster;
    private final Executor executor;
    private final ExecutorService owned;

    @Autowired
    JournalSseRelay(JournalQueries queries, GradebookRepository gradebooks, SseBroadcaster broadcaster) {
        this(queries, gradebooks, broadcaster, worker());
    }

    /** {@code executor} runs the relay work (tests pass a direct one). */
    JournalSseRelay(JournalQueries queries, GradebookRepository gradebooks, SseBroadcaster broadcaster,
                    Executor executor) {
        this.queries = queries;
        this.gradebooks = gradebooks;
        this.broadcaster = broadcaster;
        this.executor = executor;
        this.owned = executor instanceof ExecutorService service ? service : null;
    }

    private static ExecutorService worker() {
        return new ThreadPoolExecutor(1, 1, 0, TimeUnit.MILLISECONDS, new ArrayBlockingQueue<>(QUEUE_CAPACITY),
                Thread.ofPlatform().name("journal-sse-relay").daemon(true).factory(),
                new ThreadPoolExecutor.AbortPolicy());
    }

    @EventListener
    void on(JournalEntriesChanged event) {
        afterCommit(() -> relay(event.gradebookId(), event.revision(), null));
    }

    @EventListener
    void on(JournalStructureChanged event) {
        afterCommit(() -> relayStructure(event.gradebookIds(), event.reason()));
    }

    @PreDestroy
    void stop() {
        if (owned != null) {
            owned.shutdownNow();
        }
    }

    private void relay(UUID gradebookId, long revision, JournalStructureChanged.Reason reason) {
        JournalChangedNotice notice = new JournalChangedNotice(gradebookId, revision,
                reason == null ? null : reason.name());
        for (UUID account : queries.readersOf(gradebookId)) {
            broadcaster.sendToUser(account, SseEventTypes.JOURNAL_CHANGED, notice);
        }
    }

    /** The revisions are read once for all the gradebooks; a gradebook deleted meanwhile is skipped. */
    private void relayStructure(List<UUID> gradebookIds, JournalStructureChanged.Reason reason) {
        Map<UUID, Long> revisions = gradebooks.findAllById(gradebookIds).stream()
                .collect(Collectors.toMap(Gradebook::getId, Gradebook::getRevision, (a, b) -> a));
        for (UUID gradebookId : gradebookIds) {
            Long revision = revisions.get(gradebookId);
            if (revision != null) {
                relay(gradebookId, revision, reason);
            }
        }
    }

    private void afterCommit(Runnable work) {
        if (!TransactionSynchronizationManager.isSynchronizationActive()) {
            submit(work);
            return;
        }
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCommit() {
                submit(work);
            }
        });
    }

    private void submit(Runnable work) {
        try {
            executor.execute(() -> {
                try {
                    work.run();
                } catch (RuntimeException failed) {
                    // живі оновлення не критичні: клієнт однаково оновиться під час фокусу вкладки
                    log.warn("Journal live update failed: {}", failed.toString());
                }
            });
        } catch (RejectedExecutionException full) {
            log.warn("Journal live update dropped: the relay queue is full or stopped");
        }
    }

    /**
     * The data of {@value SseEventTypes#JOURNAL_CHANGED}; {@code reason} only for a structure change
     * ({@link JournalStructureChanged.Reason}).
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    record JournalChangedNotice(UUID gradebookId, long revision, String reason) {
    }
}
