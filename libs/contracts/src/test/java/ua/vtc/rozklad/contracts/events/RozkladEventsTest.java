package ua.vtc.rozklad.contracts.events;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.contracts.AbsenceSource;
import ua.vtc.rozklad.contracts.GenerationStatus;

class RozkladEventsTest {

    @Test
    void everyEventTypeHasRoutingKeyAndBack() {
        for (Class<?> type : RozkladEvent.class.getPermittedSubclasses()) {
            @SuppressWarnings("unchecked")
            var eventType = (Class<? extends RozkladEvent>) type;
            String key = RozkladEvents.routingKey(eventType);

            assertThat(RozkladEvents.eventType(key)).isEqualTo(eventType);
        }
        assertThat(RozkladEvents.routingKeys()).hasSize(RozkladEvent.class.getPermittedSubclasses().length);
    }

    @Test
    void routingKeyOfInstanceMatchesItsType() {
        for (RozkladEvent event : EventSamples.all()) {
            assertThat(RozkladEvents.routingKey(event)).isEqualTo(RozkladEvents.routingKey(event.getClass()));
        }
    }

    @Test
    void everyEventIsConsumedByAtLeastOneQueueAndBindingsAreKnownKeys() {
        Set<String> bound = RozkladEvents.Queues.all().values().stream()
                .flatMap(Collection::stream)
                .collect(Collectors.toSet());

        assertThat(bound).containsExactlyInAnyOrderElementsOf(RozkladEvents.routingKeys().values());
    }

    @Test
    void deadLetterQueueFollowsNamingConvention() {
        assertThat(RozkladEvents.Queues.deadLetterQueue(RozkladEvents.Queues.NOTIFICATION_EVENTS))
                .isEqualTo("notification.q.events.dlq");
        assertThat(RozkladEvents.Queues.bindings(RozkladEvents.Queues.SCHEDULER_GENERATION))
                .containsExactly(RozkladEvents.GENERATION_REQUESTED, RozkladEvents.GENERATION_CANCEL);
    }

    @Test
    void absenceEventsWithoutActorKeepTheOldConstructors() {
        UUID eventId = UUID.randomUUID();
        Instant at = Instant.parse("2026-12-07T08:00:00Z");
        EventEnvelope envelope = new EventEnvelope(eventId, at, 1);
        UUID absence = UUID.randomUUID();
        UUID teacher = UUID.randomUUID();
        LocalDate day = LocalDate.of(2026, 12, 8);

        AbsenceReported reported = new AbsenceReported(eventId, at, 1, absence, teacher, "Зоріна Ю. В.", day, day,
                List.of(2, 3), AbsenceSource.ADMIN);
        AbsenceReported reportedFromEnvelope = new AbsenceReported(envelope, absence, teacher, "Зоріна Ю. В.", day,
                day, null, AbsenceSource.WEB);
        AbsenceCancelled cancelled = new AbsenceCancelled(eventId, at, 1, absence, teacher, "Зоріна Ю. В.", day, day,
                null, AbsenceSource.ADMIN);
        AbsenceCancelled cancelledFromEnvelope = new AbsenceCancelled(envelope, absence, teacher, "Зоріна Ю. В.", day,
                day, List.of(1), AbsenceSource.WEB);

        assertThat(List.of(reported.actorAccountId() == null, reportedFromEnvelope.actorAccountId() == null,
                cancelled.actorAccountId() == null, cancelledFromEnvelope.actorAccountId() == null))
                .containsOnly(true);
        assertThat(reported.pairs()).containsExactly(2, 3);
        assertThat(reportedFromEnvelope.eventId()).isEqualTo(eventId);
        assertThat(cancelledFromEnvelope.cancelledBy()).isEqualTo(AbsenceSource.WEB);
    }

    @Test
    void absenceCancelledGoesToNotification() {
        assertThat(RozkladEvents.routingKey(AbsenceCancelled.class)).isEqualTo("absence.cancelled");
        assertThat(RozkladEvents.Queues.bindings(RozkladEvents.Queues.NOTIFICATION_EVENTS))
                .contains(RozkladEvents.ABSENCE_CANCELLED);
    }

    @Test
    void aRevokedAccessGoesToNotification() {
        assertThat(RozkladEvents.routingKey(TeacherAccessRevoked.class)).isEqualTo("teacher.access-revoked");
        assertThat(RozkladEvents.Queues.bindings(RozkladEvents.Queues.NOTIFICATION_EVENTS))
                .contains(RozkladEvents.TEACHER_ACCESS_REVOKED);
    }

    @Test
    void unknownRoutingKeyIsRejected() {
        assertThatThrownBy(() -> RozkladEvents.eventType("order.deleted"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void completedEventRequiresTerminalStatus() {
        assertThatThrownBy(() -> new GenerationCompleted(UUID.randomUUID(), Instant.EPOCH, 1, UUID.randomUUID(),
                GenerationStatus.RUNNING, 0, 0, List.of(), List.of(), null))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void requestedEventRejectsANonPositiveLimitButAcceptsNone() {
        GenerationRequested sample = (GenerationRequested) EventSamples.all().get(2);

        assertThatThrownBy(() -> new GenerationRequested(EventSamples.envelope(), sample.jobId(), sample.semesterId(), 0,
                sample.weights(), sample.problem()))
                .isInstanceOf(IllegalArgumentException.class);
        assertThat(new GenerationRequested(EventSamples.envelope(), sample.jobId(), sample.semesterId(), null,
                sample.weights(), sample.problem()).autoMode()).isTrue();
    }

    @Test
    void envelopeRejectsInvalidVersion() {
        assertThatThrownBy(() -> new EventEnvelope(UUID.randomUUID(), Instant.EPOCH, 0))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
