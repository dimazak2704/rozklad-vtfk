package ua.vtc.rozklad.core.shared.messaging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;

import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.AmqpRejectAndDontRequeueException;
import org.springframework.amqp.core.AnonymousQueue;
import org.springframework.amqp.core.Binding;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.amqp.core.Queue;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.events.InboxChanged;
import ua.vtc.rozklad.contracts.events.PlatformEvents;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.core.shared.sse.SseAfterCommit;
import ua.vtc.rozklad.core.shared.sse.SseEventTypes;

/** The relay reads {@code inbox.changed} by its routing key and pushes only the count, only to that account. */
class InboxChangedRelayTest {

    private static final UUID ACCOUNT = UUID.fromString("0190f0a0-0000-7000-8000-00000000a101");

    private final JsonMapper json = JsonMapper.builder().build();
    private final SseAfterCommit sse = mock(SseAfterCommit.class);
    private final InboxChangedRelay relay = new InboxChangedRelay(sse, json);

    @Test
    void relaysTheCountToTheAddressedAccountOnly() {
        InboxChanged event = new InboxChanged(UUID.randomUUID(), Instant.parse("2026-11-20T08:00:00Z"), 1, ACCOUNT, 4);

        relay.onMessage(message(PlatformEvents.INBOX_CHANGED, json.writeValueAsBytes(event)));

        verify(sse).sendToUser(ACCOUNT, SseEventTypes.INBOX_CHANGED, new InboxChangedRelay.UnreadNotice(4));
        assertThat(json.writeValueAsString(new InboxChangedRelay.UnreadNotice(4))).isEqualTo("{\"unread\":4}");
    }

    @Test
    void anotherRoutingKeyIsRejected() {
        assertThatThrownBy(() -> relay.onMessage(message(RozkladEvents.ORDER_PUBLISHED, "{}".getBytes())))
                .isInstanceOf(AmqpRejectAndDontRequeueException.class);
        verifyNoInteractions(sse);
    }

    @Test
    void unreadableOrInvalidPayloadIsDroppedWithoutRetry() {
        byte[] garbage = "not json".getBytes(StandardCharsets.UTF_8);
        byte[] negative = ("{\"eventId\":\"8b9c0d1e-2f3a-4b8c-9d0e-1f2a3b4c5d6e\",\"occurredAt\":\"2026-11-20T08:00:00Z\","
                + "\"version\":1,\"accountId\":\"" + ACCOUNT + "\",\"unread\":-1}").getBytes(StandardCharsets.UTF_8);
        byte[] noAccount = ("{\"eventId\":\"8b9c0d1e-2f3a-4b8c-9d0e-1f2a3b4c5d6e\",\"occurredAt\":\"2026-11-20T08:00:00Z\","
                + "\"version\":1,\"unread\":2}").getBytes(StandardCharsets.UTF_8);

        for (byte[] body : new byte[][] {garbage, negative, noAccount}) {
            assertThatThrownBy(() -> relay.onMessage(message(PlatformEvents.INBOX_CHANGED, body)))
                    .isInstanceOf(AmqpRejectAndDontRequeueException.class);
        }
        verifyNoInteractions(sse);
    }

    @Test
    void eachInstanceHasItsOwnShortLivedQueueBoundToInboxChanged() {
        Queue queue = InboxChangedRelay.inboxRelayQueue();
        Binding binding = InboxChangedRelay.inboxRelayBinding(queue);

        assertThat(queue).isInstanceOf(AnonymousQueue.class);
        assertThat(queue.getName()).startsWith(PlatformEvents.Queues.CORE_INBOX_RELAY_PREFIX);
        assertThat(InboxChangedRelay.inboxRelayQueue().getName()).isNotEqualTo(queue.getName());
        assertThat(queue.isExclusive()).isTrue();
        assertThat(queue.isAutoDelete()).isTrue();
        assertThat(queue.isDurable()).isFalse();
        assertThat(queue.getArguments()).containsEntry("x-message-ttl", InboxChangedRelay.MESSAGE_TTL_MILLIS)
                .doesNotContainKey("x-dead-letter-exchange");
        assertThat(binding.getDestination()).isEqualTo(queue.getName());
        assertThat(binding.getExchange()).isEqualTo(RozkladEvents.EXCHANGE);
        assertThat(binding.getRoutingKey()).isEqualTo(PlatformEvents.INBOX_CHANGED);
    }

    private static Message message(String routingKey, byte[] body) {
        MessageProperties properties = new MessageProperties();
        properties.setReceivedRoutingKey(routingKey);
        return new Message(body, properties);
    }
}
