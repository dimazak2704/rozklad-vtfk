package ua.vtc.rozklad.core.journal.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.time.Instant;
import java.util.ArrayList;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import ua.vtc.rozklad.core.journal.Gradebook;
import ua.vtc.rozklad.core.journal.GradebookRepository;
import ua.vtc.rozklad.core.journal.JournalChangeSource;
import ua.vtc.rozklad.core.journal.JournalEntriesChanged;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.JournalStructureChanged;
import ua.vtc.rozklad.core.journal.internal.JournalSseRelay.JournalChangedNotice;
import ua.vtc.rozklad.core.shared.sse.SseBroadcaster;
import ua.vtc.rozklad.core.shared.sse.SseEventTypes;

class JournalSseRelayTest {

    private static final UUID GRADEBOOK = UUID.fromString("0190f0a0-0000-7000-8000-0000000012a1");
    private static final UUID OTHER_GRADEBOOK = UUID.fromString("0190f0a0-0000-7000-8000-0000000012a2");
    private static final UUID GROUP = UUID.fromString("0190f0a0-0000-7000-8000-0000000012a3");
    private static final UUID AUTHOR = UUID.fromString("0190f0a0-0000-7000-8000-0000000012b1");
    private static final UUID CURATOR = UUID.fromString("0190f0a0-0000-7000-8000-0000000012b2");

    private final JournalQueries queries = mock(JournalQueries.class);
    private final GradebookRepository gradebooks = mock(GradebookRepository.class);
    private final SseBroadcaster broadcaster = mock(SseBroadcaster.class);
    private final JournalSseRelay relay = new JournalSseRelay(queries, gradebooks, broadcaster, Runnable::run);

    @AfterEach
    void clearSynchronization() {
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.clearSynchronization();
        }
    }

    @Test
    void everyReaderIncludingTheAuthorsOtherTabsGetsTheIdAndRevisionOnly() {
        when(queries.readersOf(GRADEBOOK)).thenReturn(Set.of(AUTHOR, CURATOR));

        relay.on(entries(7));

        JournalChangedNotice notice = new JournalChangedNotice(GRADEBOOK, 7, null);
        verify(broadcaster).sendToUser(AUTHOR, SseEventTypes.JOURNAL_CHANGED, notice);
        verify(broadcaster).sendToUser(CURATOR, SseEventTypes.JOURNAL_CHANGED, notice);
    }

    @Test
    void insideATransactionNothingIsSentBeforeTheCommitAndNothingAfterARollback() {
        when(queries.readersOf(GRADEBOOK)).thenReturn(Set.of(CURATOR));
        TransactionSynchronizationManager.initSynchronization();

        relay.on(entries(3));

        verify(queries, never()).readersOf(any());
        List<TransactionSynchronization> registered = TransactionSynchronizationManager.getSynchronizations();
        assertThat(registered).hasSize(1);
        registered.forEach(sync -> sync.afterCompletion(TransactionSynchronization.STATUS_ROLLED_BACK));
        verify(broadcaster, never()).sendToUser(any(), anyString(), any());

        registered.forEach(TransactionSynchronization::afterCommit);
        verify(broadcaster).sendToUser(CURATOR, SseEventTypes.JOURNAL_CHANGED,
                new JournalChangedNotice(GRADEBOOK, 3, null));
    }

    @Test
    void aStructureChangeCarriesTheReasonAndTheCurrentRevisionAndSkipsAVanishedGradebook() {
        Gradebook gradebook = new Gradebook(UUID.randomUUID(), GROUP, UUID.randomUUID());
        ReflectionTestUtils.setField(gradebook, "id", GRADEBOOK);
        ReflectionTestUtils.setField(gradebook, "revision", 12L);
        when(gradebooks.findAllById(List.of(GRADEBOOK, OTHER_GRADEBOOK))).thenReturn(List.of(gradebook));
        when(queries.readersOf(GRADEBOOK)).thenReturn(Set.of(CURATOR));

        relay.on(new JournalStructureChanged(List.of(GRADEBOOK, OTHER_GRADEBOOK),
                JournalStructureChanged.Reason.MARK_EDITED));

        verify(broadcaster).sendToUser(CURATOR, SseEventTypes.JOURNAL_CHANGED,
                new JournalChangedNotice(GRADEBOOK, 12, "MARK_EDITED"));
        verify(queries, never()).readersOf(OTHER_GRADEBOOK);
    }

    @Test
    void aFailedLookupIsLoggedAndDoesNotReachTheWriter() {
        when(queries.readersOf(GRADEBOOK)).thenThrow(new IllegalStateException("database is down"));

        relay.on(entries(1));

        verify(broadcaster, never()).sendToUser(any(), anyString(), any());
    }

    @Test
    void aFullQueueDropsTheEventWithoutFailingTheWriter() {
        Executor full = task -> {
            throw new RejectedExecutionException("full");
        };
        JournalSseRelay busy = new JournalSseRelay(queries, gradebooks, broadcaster, full);

        busy.on(entries(1));

        verify(queries, never()).readersOf(any());
    }

    @Test
    void theOwnWorkerRunsTheWorkInTheBackgroundAndStopsWithTheContext() throws Exception {
        List<String> threads = new ArrayList<>();
        when(queries.readersOf(GRADEBOOK)).thenAnswer(call -> {
            threads.add(Thread.currentThread().getName());
            return Set.of();
        });
        JournalSseRelay real = new JournalSseRelay(queries, gradebooks, broadcaster);
        try {
            real.on(entries(1));
            for (int i = 0; i < 100 && threads.isEmpty(); i++) {
                Thread.sleep(20);
            }
        } finally {
            real.stop();
        }
        assertThat(threads).containsExactly("journal-sse-relay");
    }

    private static JournalEntriesChanged entries(long revision) {
        return new JournalEntriesChanged(GRADEBOOK, GROUP, revision, List.of(UUID.randomUUID()),
                List.of(UUID.randomUUID()), JournalChangeSource.GRID, Instant.parse("2026-11-20T08:00:00Z"), AUTHOR);
    }
}
