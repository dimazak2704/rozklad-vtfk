package ua.vtc.rozklad.notification.events;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.rabbit.annotation.RabbitListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.events.JournalEntriesChanged;
import ua.vtc.rozklad.contracts.events.PlatformEvent;
import ua.vtc.rozklad.contracts.events.PlatformEvents;
import ua.vtc.rozklad.notification.studentdigest.StudentDigests;

/**
 * Consumer of {@code notification.q.platform}: the diploma's platform events, today only
 * {@code journal.entries.changed} (student digests). Like {@link EventsListener}: the type comes from the routing key,
 * an unreadable message goes to the DLQ, a failing handler is retried and then dead-lettered, and every event is
 * handled once ({@code processed_event} in the same transaction as the digest batches).
 */
@Component
public class PlatformEventsListener {

    private static final Logger log = LoggerFactory.getLogger(PlatformEventsListener.class);

    private final JsonMapper json;
    private final ProcessedEvents processedEvents;
    private final StudentDigests digests;
    private final TransactionTemplate transactions;

    public PlatformEventsListener(JsonMapper json, ProcessedEvents processedEvents, StudentDigests digests,
                                  TransactionTemplate transactions) {
        this.json = json;
        this.processedEvents = processedEvents;
        this.digests = digests;
        this.transactions = transactions;
    }

    @RabbitListener(queues = PlatformEvents.Queues.NOTIFICATION_PLATFORM)
    public void onMessage(Message message) {
        Object replayed = message.getMessageProperties().getHeader(DeadLetters.ORIGINAL_ROUTING_KEY);
        String routingKey = replayed != null ? replayed.toString()
                : message.getMessageProperties().getReceivedRoutingKey();
        PlatformEvent event;
        try {
            event = json.readValue(message.getBody(), PlatformEvents.eventType(routingKey));
        } catch (IllegalArgumentException | JacksonException e) {
            log.error("Unreadable platform event with routing key {}: {}", routingKey, e.getMessage());
            throw new AmqpRejectAndDontRequeueException("Unreadable platform event " + routingKey, e);
        }
        handle(event);
    }

    /** Handles one platform event exactly once. */
    public void handle(PlatformEvent event) {
        transactions.executeWithoutResult(tx -> {
            if (!processedEvents.markProcessed(event.eventId())) {
                log.debug("Platform event {} was already processed", event.eventId());
                return;
            }
            if (event instanceof JournalEntriesChanged changed) {
                digests.onEntriesChanged(changed);
            } else {
                log.debug("{} is not for notification", event.getClass().getSimpleName());
            }
        });
    }
}
