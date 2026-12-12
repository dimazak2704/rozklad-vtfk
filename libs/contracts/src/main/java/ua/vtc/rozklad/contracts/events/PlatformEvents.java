package ua.vtc.rozklad.contracts.events;

import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;

/**
 * RabbitMQ topology of the {@link PlatformEvent} family: routing keys on {@link RozkladEvents#EXCHANGE} and the
 * queues that consume them. Same conventions as {@link RozkladEvents}.
 */
public final class PlatformEvents {

    public static final String INBOX_CHANGED = "inbox.changed";
    public static final String RATING_SNAPSHOT_PUBLISHED = "rating.snapshot.published";
    public static final String JOURNAL_ENTRIES_CHANGED = "journal.entries.changed";

    private static final Map<Class<? extends PlatformEvent>, String> ROUTING_KEYS = Map.of(
            InboxChanged.class, INBOX_CHANGED,
            RatingSnapshotPublished.class, RATING_SNAPSHOT_PUBLISHED,
            JournalEntriesChanged.class, JOURNAL_ENTRIES_CHANGED);

    private static final Map<String, Class<? extends PlatformEvent>> TYPES = ROUTING_KEYS.entrySet().stream()
            .collect(Collectors.toUnmodifiableMap(Map.Entry::getValue, Map.Entry::getKey));

    private PlatformEvents() {
    }

    public static String routingKey(PlatformEvent event) {
        return routingKey(Objects.requireNonNull(event, "event").getClass());
    }

    public static String routingKey(Class<? extends PlatformEvent> type) {
        String key = ROUTING_KEYS.get(type);
        if (key == null) {
            throw new IllegalArgumentException("No routing key for " + type.getName());
        }
        return key;
    }

    /** Event record class for a routing key, e.g. to deserialize a raw message. */
    public static Class<? extends PlatformEvent> eventType(String routingKey) {
        Class<? extends PlatformEvent> type = TYPES.get(routingKey);
        if (type == null) {
            throw new IllegalArgumentException("Unknown routing key: " + routingKey);
        }
        return type;
    }

    /** Consumer queues of platform events and the keys each is bound to. */
    public static final class Queues {

        /**
         * Prefix of core's inbox relay queue. Every core instance declares its own exclusive, auto-delete queue
         * with this prefix ({@code core.q.inbox-relay.<random>}), so each instance relays to the SSE streams it
         * holds; a live hint is not kept while no core runs.
         */
        public static final String CORE_INBOX_RELAY_PREFIX = "core.q.inbox-relay.";

        /**
         * Notification's durable queue of platform events (student digests), with its DLQ
         * {@code notification.q.platform.dlq}. Separate from {@code notification.q.events}, so the coursework consumer
         * keeps reading only {@link RozkladEvent}s.
         */
        public static final String NOTIFICATION_PLATFORM = "notification.q.platform";

        private static final Map<String, List<String>> BINDINGS = Map.of(
                CORE_INBOX_RELAY_PREFIX, List.of(INBOX_CHANGED),
                NOTIFICATION_PLATFORM, List.of(JOURNAL_ENTRIES_CHANGED));

        private Queues() {
        }

        /** Routing keys a queue (or a per-instance queue family, by its prefix) is bound to. */
        public static List<String> bindings(String queue) {
            List<String> keys = BINDINGS.get(queue);
            if (keys == null) {
                throw new IllegalArgumentException("Unknown queue: " + queue);
            }
            return keys;
        }

        static Map<String, List<String>> all() {
            return BINDINGS;
        }
    }

    static Map<Class<? extends PlatformEvent>, String> routingKeys() {
        return ROUTING_KEYS;
    }
}
