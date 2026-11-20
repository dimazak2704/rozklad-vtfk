package ua.vtc.rozklad.core.shared.messaging;

import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.core.AnonymousQueue;
import org.springframework.amqp.core.Base64UrlNamingStrategy;
import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.Queue;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.events.InboxChanged;
import ua.vtc.rozklad.contracts.events.PlatformEvents;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.core.shared.sse.SseAfterCommit;
import ua.vtc.rozklad.core.shared.sse.SseEventTypes;

/**
 * Relays {@code inbox.changed} of notification (contract {@link InboxChanged} v1) to the SSE streams of the one
 * account it names, as {@code inbox.changed {unread}} (DEC-04). Nobody else's stream gets it.
 * <p>
 * Every core instance consumes from its own exclusive, auto-delete queue ({@code core.q.inbox-relay.<random>}),
 * because each instance holds only its own streams. Hints are worth nothing later: the queue keeps a message at
 * most {@value #MESSAGE_TTL_MILLIS} ms and has no dead-letter queue, and while no core runs nothing is kept (the
 * web app polls the unread count every minute and on focus, and refetches after a reconnect). An unreadable
 * message is dropped with a warning; there is nothing to retry.
 */
@Configuration(proxyBeanMethods = false)
public class InboxChangedRelay {

    static final int MESSAGE_TTL_MILLIS = 60_000;
    static final String QUEUE_BEAN = "inboxRelayQueue";

    private static final Logger log = LoggerFactory.getLogger(InboxChangedRelay.class);

    private final SseAfterCommit sse;
    private final JsonMapper jsonMapper;

    InboxChangedRelay(SseAfterCommit sse, JsonMapper jsonMapper) {
        this.sse = sse;
        this.jsonMapper = jsonMapper;
    }

    /** Static, so the listener below can name it while this configuration is still being created. */
    @Bean(QUEUE_BEAN)
    static Queue inboxRelayQueue() {
        return new AnonymousQueue(new Base64UrlNamingStrategy(PlatformEvents.Queues.CORE_INBOX_RELAY_PREFIX),
                Map.of("x-message-ttl", MESSAGE_TTL_MILLIS));
    }

    @Bean
    static Binding inboxRelayBinding(Queue inboxRelayQueue) {
        return new Binding(inboxRelayQueue.getName(), Binding.DestinationType.QUEUE, RozkladEvents.EXCHANGE,
                PlatformEvents.Queues.bindings(PlatformEvents.Queues.CORE_INBOX_RELAY_PREFIX).getFirst(), null);
    }

    @RabbitListener(queues = "#{" + QUEUE_BEAN + ".name}")
    void onMessage(Message message) {
        String routingKey = message.getMessageProperties().getReceivedRoutingKey();
        if (!PlatformEvents.INBOX_CHANGED.equals(routingKey)) {
            throw new AmqpRejectAndDontRequeueException("Unexpected routing key on the inbox relay: " + routingKey);
        }
        InboxChanged event;
        try {
            event = jsonMapper.readValue(message.getBody(), InboxChanged.class);
        } catch (JacksonException | IllegalArgumentException | NullPointerException malformed) {
            log.warn("Unreadable inbox.changed dropped: {}", malformed.getMessage());
            throw new AmqpRejectAndDontRequeueException("Malformed inbox.changed message", malformed);
        }
        sse.sendToUser(event.accountId(), SseEventTypes.INBOX_CHANGED, new UnreadNotice(event.unread()));
    }

    /** Data of the SSE event: {@code {"unread": 3}}. */
    public record UnreadNotice(long unread) {
    }
}
