package ua.vtc.rozklad.notification.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.bot.BotReplies;
import ua.vtc.rozklad.notification.bot.ChatAccess;
import ua.vtc.rozklad.notification.config.DeliveryProperties;
import ua.vtc.rozklad.notification.config.TelegramProperties;
import ua.vtc.rozklad.notification.support.FakeTelegramClient;
import ua.vtc.rozklad.notification.telegram.ChatAllowlist;

/**
 * {@code TELEGRAM_CHAT_ALLOWLIST} (diploma ROADMAP §5.6): when set, no send path reaches a chat off the list, neither
 * the outbound queue nor an immediate reply nor the bot's conversation; empty means no restriction. A malformed list
 * stops the start instead of silently allowing everybody.
 */
class TelegramAllowlistTest {

    private static final long OWNER = 1000;
    private static final long TEST_GROUP = -100500;
    private static final long STRANGER = 777;
    private static final Instant NOW = Instant.parse("2026-11-20T10:00:00Z");

    private final ChatAllowlist allowlist = new ChatAllowlist(" 1000, -100500 ");

    @Test
    void parsesTheListAndAnEmptyValueMeansNoRestriction() {
        assertThat(allowlist.restricted()).isTrue();
        assertThat(allowlist.permits(OWNER)).isTrue();
        assertThat(allowlist.permits(TEST_GROUP)).isTrue();
        assertThat(allowlist.permits(STRANGER)).isFalse();

        assertThat(new ChatAllowlist("").permits(STRANGER)).isTrue();
        assertThat(new ChatAllowlist("   ").restricted()).isFalse();
        assertThat(ChatAllowlist.open().permits(STRANGER)).isTrue();
        assertThat(new ChatAllowlist("1000,,").permits(OWNER)).isTrue();
    }

    @Test
    void aMalformedListStopsTheStart() {
        assertThatThrownBy(() -> new ChatAllowlist("1000,owner")).isInstanceOf(IllegalStateException.class)
                .hasMessageNotContaining("owner");
        assertThatThrownBy(() -> new ChatAllowlist(",")).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new ChatAllowlist("0")).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void immediateRepliesAndEditsSkipChatsOffTheList() {
        FakeTelegramClient telegram = new FakeTelegramClient();
        BotReplies replies = new BotReplies(telegram, chatId -> Duration.ZERO, allowlist);

        assertThat(replies.send(STRANGER, "Привіт", null)).isEmpty();
        replies.edit(STRANGER, 5, "Оновлено", null);
        assertThat(telegram.calls()).isEmpty();

        assertThat(replies.send(OWNER, "Привіт", null)).isPresent();
        assertThat(telegram.calls()).hasSize(1);
    }

    @Test
    void theBotDoesNotTalkToAChatOffTheListEvenInOpenMode() {
        ChatBindings bindings = mock(ChatBindings.class);
        when(bindings.isKnownChat(anyLong())).thenReturn(true);
        TelegramProperties open = properties(TelegramProperties.Access.OPEN);

        ChatAccess access = new ChatAccess(open, bindings, allowlist);

        assertThat(access.mayTalkTo(STRANGER)).isFalse();
        assertThat(access.mayTalkTo(OWNER)).isTrue();
        assertThat(new ChatAccess(open, bindings, ChatAllowlist.open()).mayTalkTo(STRANGER)).isTrue();
    }

    @Test
    void theQueueFailsAMessageToAChatOffTheListWithoutCallingTelegram() {
        Worker worker = new Worker(allowlist);
        OutboundMessage message = message(STRANGER);
        when(worker.recorder.claim(any(), anyInt(), any())).thenReturn(List.of(message));

        worker.instance.processBatch();

        verify(worker.recorder).markFailed(eq(message.getId()), eq(DeliveryWorker.NOT_ALLOWLISTED), eq(false),
                any());
        verify(worker.sender, never()).send(any());
    }

    @Test
    void theQueueSendsToAListedChat() {
        Worker worker = new Worker(allowlist);
        OutboundMessage message = message(OWNER);
        when(worker.recorder.claim(any(), anyInt(), any())).thenReturn(List.of(message));
        when(worker.bindings.isStillBound(message.getBindingId(), OWNER)).thenReturn(true);
        when(worker.sender.send(message)).thenReturn(42L);

        worker.instance.processBatch();

        verify(worker.recorder).markSent(eq(message.getId()), eq(42L), any());
    }

    private static OutboundMessage message(long chatId) {
        OutboundMessage message = mock(OutboundMessage.class);
        when(message.getId()).thenReturn(UUID.randomUUID());
        when(message.getBindingId()).thenReturn(UUID.randomUUID());
        when(message.getChatId()).thenReturn(chatId);
        when(message.getCreatedAt()).thenReturn(NOW);
        when(message.getPurpose()).thenReturn(DeliveryPurpose.TEST);
        return message;
    }

    private static TelegramProperties properties(TelegramProperties.Access access) {
        return new TelegramProperties("123:token", "scheduler_vtfk_bot", null, TelegramProperties.Mode.POLLING, null,
                null, access, true);
    }

    /** A delivery worker with mocked collaborators. */
    private static final class Worker {

        final DeliveryRecorder recorder = mock(DeliveryRecorder.class);
        final MessageSender sender = mock(MessageSender.class);
        final ChatBindings bindings = mock(ChatBindings.class);
        final DeliveryWorker instance;

        @SuppressWarnings("unchecked")
        Worker(ChatAllowlist allowlist) {
            DeliveryProperties properties = new DeliveryProperties(false, Duration.ofMillis(500), 20,
                    Duration.ofSeconds(60), 8, Duration.ofSeconds(2), Duration.ofMinutes(10), Duration.ofHours(24),
                    25, 18, 1, 3, Duration.ofDays(30));
            ObjectProvider<OutboundRelevance> relevance = mock(ObjectProvider.class);
            when(relevance.orderedStream()).thenAnswer(call -> Stream.<OutboundRelevance>empty());
            instance = new DeliveryWorker(recorder, sender, chatId -> Duration.ZERO, new RetryPolicy(properties),
                    bindings, properties, properties(TelegramProperties.Access.BOUND_ONLY),
                    Clock.fixed(NOW, ZoneOffset.UTC), new SimpleMeterRegistry(), relevance, allowlist);
        }
    }
}
