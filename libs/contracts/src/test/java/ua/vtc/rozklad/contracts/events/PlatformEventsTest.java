package ua.vtc.rozklad.contracts.events;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Topology and JSON shape of the platform events (inbox, rating). */
class PlatformEventsTest {

    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-11-20T08:00:00Z"), ZoneOffset.UTC);
    private static final UUID ACCOUNT = UUID.fromString("0190f0a0-0000-7000-8000-0000000000a1");
    private static final UUID SNAPSHOT = UUID.fromString("0190f0a0-0000-7000-8000-0000000000b1");
    private static final UUID STUDENT = UUID.fromString("0190f0a0-0000-7000-8000-0000000000c1");
    private static final UUID GRADEBOOK = UUID.fromString("0190f0a0-0000-7000-8000-0000000000d1");
    private static final UUID GROUP = UUID.fromString("0190f0a0-0000-7000-8000-0000000000e1");
    private static final UUID COLUMN = UUID.fromString("0190f0a0-0000-7000-8000-0000000000f1");

    private final JsonMapper mapper = JsonMapper.builder().build();

    static List<PlatformEvent> samples() {
        return List.of(
                new InboxChanged(EventEnvelope.create(CLOCK), ACCOUNT, 3),
                new RatingSnapshotPublished(EventEnvelope.create(CLOCK), SNAPSHOT, List.of(STUDENT)),
                new JournalEntriesChanged(EventEnvelope.create(CLOCK), GRADEBOOK, GROUP, List.of(STUDENT),
                        List.of(COLUMN)));
    }

    @Test
    void everyEventTypeHasRoutingKeyAndBack() {
        for (Class<?> type : PlatformEvent.class.getPermittedSubclasses()) {
            @SuppressWarnings("unchecked")
            var eventType = (Class<? extends PlatformEvent>) type;

            assertThat(PlatformEvents.eventType(PlatformEvents.routingKey(eventType))).isEqualTo(eventType);
        }
        assertThat(PlatformEvents.routingKeys()).hasSize(PlatformEvent.class.getPermittedSubclasses().length);
    }

    @Test
    void routingKeysNeverCollideWithTheCourseworkEvents() {
        Set<String> coursework = Set.copyOf(RozkladEvents.routingKeys().values());

        assertThat(PlatformEvents.routingKeys().values()).doesNotContainAnyElementsOf(coursework);
    }

    @Test
    void bindingsUseKnownKeysAndTheInboxIsRelayedByCore() {
        Set<String> bound = PlatformEvents.Queues.all().values().stream()
                .flatMap(Collection::stream)
                .collect(Collectors.toSet());

        assertThat(PlatformEvents.routingKeys().values()).containsAll(bound);
        assertThat(PlatformEvents.Queues.bindings(PlatformEvents.Queues.CORE_INBOX_RELAY_PREFIX))
                .containsExactly(PlatformEvents.INBOX_CHANGED);
        assertThat(PlatformEvents.Queues.bindings(PlatformEvents.Queues.NOTIFICATION_PLATFORM))
                .containsExactly(PlatformEvents.JOURNAL_ENTRIES_CHANGED);
        assertThatThrownBy(() -> PlatformEvents.Queues.bindings("core.q.nope"))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void unknownRoutingKeyIsRejected() {
        assertThatThrownBy(() -> PlatformEvents.eventType(RozkladEvents.ORDER_PUBLISHED))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("samples")
    void everyEventRoundTripsThroughFlatJson(PlatformEvent event) {
        String json = mapper.writeValueAsString(event);
        JsonNode tree = mapper.readTree(json);

        assertThat(mapper.readValue(json, event.getClass())).isEqualTo(event);
        assertThat(tree.get("eventId").asString()).isEqualTo(event.eventId().toString());
        assertThat(tree.get("occurredAt").asString()).isEqualTo("2026-11-20T08:00:00Z");
        assertThat(tree.get("version").asInt()).isEqualTo(RozkladEvents.SCHEMA_VERSION);
    }

    @Test
    void inboxChangedCarriesOnlyTheAccountAndTheCount() {
        InboxChanged event = new InboxChanged(EventEnvelope.create(CLOCK), ACCOUNT, 3);

        JsonNode json = mapper.readTree(mapper.writeValueAsString(event));

        assertThat(json.propertyNames()).containsExactlyInAnyOrder("eventId", "occurredAt", "version", "accountId",
                "unread");
        assertThat(json.get("accountId").asString()).isEqualTo(ACCOUNT.toString());
        assertThat(json.get("unread").asLong()).isEqualTo(3);
    }

    @Test
    void inboxChangedReadsTheDocumentedPayload() {
        String json = """
                {"eventId":"8b9c0d1e-2f3a-4b8c-9d0e-1f2a3b4c5d6e","occurredAt":"2026-11-20T08:00:00Z","version":1,
                 "accountId":"0190f0a0-0000-7000-8000-0000000000a1","unread":0}
                """;

        InboxChanged event = mapper.readValue(json, InboxChanged.class);

        assertThat(event.accountId()).isEqualTo(ACCOUNT);
        assertThat(event.unread()).isZero();
    }

    @Test
    void inboxChangedRejectsANegativeCountAndAMissingAccount() {
        EventEnvelope envelope = EventEnvelope.create(CLOCK);

        assertThatThrownBy(() -> new InboxChanged(envelope, ACCOUNT, -1)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> new InboxChanged(envelope, null, 1)).isInstanceOf(NullPointerException.class);
    }

    @Test
    void ratingSnapshotCopiesItsStudentsAndTreatsMissingAsEmpty() {
        List<UUID> students = new ArrayList<>(List.of(STUDENT));
        RatingSnapshotPublished event = new RatingSnapshotPublished(EventEnvelope.create(CLOCK), SNAPSHOT, students);
        students.clear();

        assertThat(event.studentIds()).containsExactly(STUDENT);
        assertThat(new RatingSnapshotPublished(EventEnvelope.create(CLOCK), SNAPSHOT, null).studentIds()).isEmpty();
        assertThatThrownBy(() -> event.studentIds().add(STUDENT)).isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void journalEntriesChangedCarriesIdsOnly() {
        JournalEntriesChanged event = new JournalEntriesChanged(EventEnvelope.create(CLOCK), GRADEBOOK, GROUP,
                List.of(STUDENT), List.of(COLUMN));

        JsonNode json = mapper.readTree(mapper.writeValueAsString(event));

        // DEC-09: no grade, mark, comment or name ever travels on the bus
        assertThat(json.propertyNames()).containsExactlyInAnyOrder("eventId", "occurredAt", "version",
                "gradebookId", "groupId", "studentIds", "columnIds");
        assertThat(json.get("studentIds").get(0).asString()).isEqualTo(STUDENT.toString());
        assertThat(json.get("columnIds").get(0).asString()).isEqualTo(COLUMN.toString());
    }

    @Test
    void journalEntriesChangedReadsTheDocumentedPayload() {
        String json = """
                {"eventId":"8b9c0d1e-2f3a-4b8c-9d0e-1f2a3b4c5d6e","occurredAt":"2026-11-20T08:00:00Z","version":1,
                 "gradebookId":"0190f0a0-0000-7000-8000-0000000000d1","groupId":"0190f0a0-0000-7000-8000-0000000000e1",
                 "studentIds":["0190f0a0-0000-7000-8000-0000000000c1"],"columnIds":[],"revision":7}
                """;

        JournalEntriesChanged event = mapper.readValue(json, JournalEntriesChanged.class);

        assertThat(event.gradebookId()).isEqualTo(GRADEBOOK);
        assertThat(event.studentIds()).containsExactly(STUDENT);
        assertThat(event.columnIds()).isEmpty();
    }

    @Test
    void journalEntriesChangedNeedsItsGradebookAndGroupAndCopiesItsLists() {
        EventEnvelope envelope = EventEnvelope.create(CLOCK);
        List<UUID> students = new ArrayList<>(List.of(STUDENT));
        JournalEntriesChanged event = new JournalEntriesChanged(envelope, GRADEBOOK, GROUP, students, null);
        students.clear();

        assertThat(event.studentIds()).containsExactly(STUDENT);
        assertThat(event.columnIds()).isEmpty();
        assertThatThrownBy(() -> new JournalEntriesChanged(envelope, null, GROUP, List.of(), List.of()))
                .isInstanceOf(NullPointerException.class);
        assertThatThrownBy(() -> new JournalEntriesChanged(envelope, GRADEBOOK, null, List.of(), List.of()))
                .isInstanceOf(NullPointerException.class);
    }
}
