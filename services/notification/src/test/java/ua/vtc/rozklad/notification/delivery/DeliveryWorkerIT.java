package ua.vtc.rozklad.notification.delivery;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.notification.binding.BindingType;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.bot.BotUpdate;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.FakeTelegramClient.Sent;
import ua.vtc.rozklad.notification.support.IntegrationTest;
import ua.vtc.rozklad.notification.telegram.TelegramApiFailure;

/** Outbound queue: per-chat order, retries with backoff and retry_after, permanent failures, log API. */
class DeliveryWorkerIT extends IntegrationTest {

    private static final long SUPERGROUP = -1009998887776L;

    @Autowired
    private Outbox outbox;
    @Autowired
    private OutboundMessageRepository messages;
    @Autowired
    private DeliveryRecorder recorder;
    @Autowired
    private ChatUpgrades upgrades;
    @Autowired
    private TransactionTemplate transactions;

    @Test
    void messagesOfOneChatKeepTheirOrderWhileOtherChatsGoOn() {
        ChatBinding first = groupChatOf(-501, CoreFixtures.GROUP_4KI1, "4КІ1");
        ChatBinding second = groupChatOf(-502, CoreFixtures.GROUP_4KI2, "4КІ2");
        UUID one = queue(first, "1");
        queue(first, "2");
        queue(first, "3");
        queue(second, "інший чат");

        telegram.failNext(new TelegramApiFailure(502, "Bad Gateway", null, null, null));
        worker.drain();
        assertThat(messages.findById(one).orElseThrow().getStatus()).isEqualTo(OutboundStatus.RETRYING);
        assertThat(telegram.sentTo(-501)).isEmpty();
        assertThat(telegram.sentTo(-502)).extracting(Sent::text).containsExactly("інший чат");

        clock.advance(Duration.ofSeconds(3));
        worker.drain();
        assertThat(telegram.sentTo(-501)).extracting(Sent::text).containsExactly("1", "2", "3");
        assertThat(messages.findById(one).orElseThrow()).satisfies(message -> {
            assertThat(message.getStatus()).isEqualTo(OutboundStatus.SENT);
            assertThat(message.getAttempts()).isEqualTo(2);
            assertThat(message.getLastError()).isNull();
        });
    }

    @Test
    void tooManyRequestsWaitsForRetryAfterWithoutSpendingAttempts() {
        UUID id = queue(owner(), "hello");
        telegram.failNext(new TelegramApiFailure(429, "Too Many Requests: retry after 7", 7, null, null));
        worker.drain();
        assertThat(messages.findById(id).orElseThrow()).satisfies(message -> {
            assertThat(message.getStatus()).isEqualTo(OutboundStatus.RETRYING);
            assertThat(message.getAttempts()).isZero();
            assertThat(message.getNextAttemptAt()).isEqualTo(clock.instant().plusSeconds(7));
            assertThat(message.getLastError()).isEqualTo("Telegram 429: Too Many Requests: retry after 7");
        });

        clock.advance(Duration.ofSeconds(5));
        worker.drain();
        assertThat(telegram.sentTo(OWNER_CHAT)).isEmpty();
        clock.advance(Duration.ofSeconds(3));
        worker.drain();
        assertThat(telegram.sentTo(OWNER_CHAT)).hasSize(1);
        assertThat(messages.findById(id).orElseThrow().getAttempts()).isEqualTo(1);
    }

    /** The test message is sent at once, but the worker may have taken it from the queue a moment before. */
    @Test
    void aMessageTheWorkerAlreadyTookIsNotTakenAgain() {
        UUID id = queue(owner(), "тест");
        Duration lease = Duration.ofSeconds(60);
        assertThat(recorder.claim(clock.instant(), 20, lease)).hasSize(1);
        assertThat(recorder.claimOne(id, clock.instant(), lease)).isEmpty();

        // the lease ran out (the worker died): the message may be taken again
        clock.advance(lease);
        assertThat(recorder.claimOne(id, clock.instant(), lease)).isPresent();
    }

    /** Telegram down for two hours: the message waits (at most ten minutes between attempts) and still arrives. */
    @Test
    void aLongOutageDelaysMessagesButDoesNotLoseThem() {
        UUID id = queue(owner(), "hello");
        for (int attempt = 1; attempt <= 12; attempt++) {
            telegram.failNext(attempt % 2 == 0 ? TelegramApiFailure.network("ConnectException: refused", null)
                    : new TelegramApiFailure(503, "Service Unavailable", null, null, null));
            worker.drain();
            clock.advance(Duration.ofMinutes(10));
        }
        assertThat(messages.findById(id).orElseThrow()).satisfies(message -> {
            assertThat(message.getStatus()).isEqualTo(OutboundStatus.RETRYING);
            assertThat(message.getAttempts()).isEqualTo(12);
            assertThat(message.getLastError()).startsWith("Мережа: ");
        });

        worker.drain();
        assertThat(telegram.sentTo(OWNER_CHAT)).extracting(Sent::text).containsExactly("hello");
    }

    /**
     * Telegram takes the message, but its answer never comes back: every attempt may post one more copy, so these
     * attempts run out. Attempts that did not reach Telegram at all do not bring that end closer.
     */
    @Test
    void attemptsWithoutAnAnswerRunOutButAnOutageBeforeThemDoesNotCount() {
        UUID id = queue(owner(), "hello");
        for (int attempt = 1; attempt <= 10; attempt++) {
            telegram.failNext(TelegramApiFailure.network("ConnectException: refused", null));
            worker.drain();
            clock.advance(Duration.ofMinutes(10));
        }
        for (int attempt = 1; attempt <= 7; attempt++) {
            telegram.failNext(TelegramApiFailure.unanswered("SocketTimeoutException: timeout", null));
            worker.drain();
            clock.advance(Duration.ofMinutes(10));
        }
        assertThat(messages.findById(id).orElseThrow().getStatus()).isEqualTo(OutboundStatus.RETRYING);

        telegram.failNext(TelegramApiFailure.unanswered("SocketTimeoutException: timeout", null));
        worker.drain();
        assertThat(messages.findById(id).orElseThrow()).satisfies(message -> {
            assertThat(message.getStatus()).isEqualTo(OutboundStatus.FAILED);
            assertThat(message.getLastError()).isEqualTo("Мережа: SocketTimeoutException: timeout");
        });
    }

    /** An outage has no end in sight: after 24 hours the news is old and the message is given up. */
    @Test
    void anOutageLongerThanTheMessageLivesFailsIt() {
        UUID id = queue(owner(), "hello");
        telegram.failNext(TelegramApiFailure.network("ConnectException: refused", null));
        worker.drain();
        clock.advance(Duration.ofHours(24).plusMinutes(1));
        worker.drain();
        assertThat(messages.findById(id).orElseThrow()).satisfies(message -> {
            assertThat(message.getStatus()).isEqualTo(OutboundStatus.FAILED);
            assertThat(message.getLastError()).startsWith("Застаріле");
        });
        assertThat(telegram.messageCount()).isZero();
    }

    @Test
    void backoffDoublesBetweenAttempts() {
        UUID id = queue(owner(), "hello");
        var start = clock.instant();
        telegram.failNext(TelegramApiFailure.network("SocketTimeoutException: timeout", null));
        worker.drain();
        assertThat(messages.findById(id).orElseThrow().getNextAttemptAt()).isEqualTo(start.plusSeconds(2));
        clock.advance(Duration.ofSeconds(2));
        telegram.failNext(TelegramApiFailure.network("SocketTimeoutException: timeout", null));
        worker.drain();
        assertThat(messages.findById(id).orElseThrow().getNextAttemptAt()).isEqualTo(start.plusSeconds(2 + 4));
        assertThat(messages.findById(id).orElseThrow().getLastError()).startsWith("Мережа: ");
    }

    @Test
    void blockedBotFailsAtOnce() {
        UUID id = queue(teacherChat(2001, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В."), "hello");
        telegram.failNext(new TelegramApiFailure(403, "Forbidden: bot was blocked by the user", null, null, null));
        worker.drain();
        assertThat(messages.findById(id).orElseThrow()).satisfies(message -> {
            assertThat(message.getStatus()).isEqualTo(OutboundStatus.FAILED);
            assertThat(message.getAttempts()).isEqualTo(1);
        });
    }

    @Test
    void upgradedGroupGetsTheMessageUnderItsNewId() {
        ChatBinding group = groupChatOf(-555, CoreFixtures.GROUP_4KI1, "4КІ1");
        UUID id = queue(group, "hello");
        telegram.failNext(new TelegramApiFailure(400, "Bad Request: group chat was upgraded to a supergroup chat",
                null, -1009998887776L, null));
        worker.drain();
        assertThat(telegram.sentTo(-1009998887776L)).extracting(Sent::text).containsExactly("hello");
        assertThat(bindings.groupChat(-1009998887776L)).isPresent();
        assertThat(messages.findById(id).orElseThrow().getStatus()).isEqualTo(OutboundStatus.SENT);
    }

    /** The whole queue of the chat moves with it, whoever reports the new id first: a failed send or an update. */
    @Test
    void upgradedGroupKeepsEverythingThatWasQueuedForIt() {
        ChatBinding group = groupChatOf(-555, CoreFixtures.GROUP_4KI1, "4КІ1");
        queue(group, "1");
        queue(group, "2");
        queue(group, "3");
        telegram.failNext(upgradedTo(SUPERGROUP));
        worker.drain();
        assertThat(telegram.sentTo(SUPERGROUP)).extracting(Sent::text).containsExactly("1", "2", "3");

        ChatBinding other = groupChatOf(-556, CoreFixtures.GROUP_4KI2, "4КІ2");
        queue(other, "4");
        queue(other, "5");
        dispatcher.dispatch(new BotUpdate.ChatMigration(1, -556, SUPERGROUP - 1));
        worker.drain();
        assertThat(telegram.sentTo(SUPERGROUP - 1)).extracting(Sent::text).containsExactly("4", "5");
    }

    /** The supergroup was bound by hand before the bot learnt about the upgrade: its own binding stays. */
    @Test
    void upgradeToAnAlreadyBoundSupergroupKeepsOneBindingAndTheQueue() {
        ChatBinding old = groupChatOf(-555, CoreFixtures.GROUP_4KI1, "4КІ1");
        ChatBinding rebound = groupChatOf(SUPERGROUP, CoreFixtures.GROUP_4KI1, "4КІ1");
        queue(old, "1");
        queue(old, "2");
        telegram.failNext(upgradedTo(SUPERGROUP));
        worker.drain();

        assertThat(telegram.sentTo(SUPERGROUP)).extracting(Sent::text).containsExactly("1", "2");
        assertThat(bindings.groupChat(SUPERGROUP)).get().extracting(ChatBinding::getId).isEqualTo(rebound.getId());
        assertThat(bindings.isKnownChat(-555)).isFalse();
    }

    /** The supergroup already belongs to another group of students: the old chat's messages are not for it. */
    @Test
    void upgradeToASupergroupOfAnotherGroupDropsTheOldQueue() {
        ChatBinding old = groupChatOf(-555, CoreFixtures.GROUP_4KI1, "4КІ1");
        groupChatOf(SUPERGROUP, CoreFixtures.GROUP_4KI2, "4КІ2");
        UUID id = queue(old, "1");
        telegram.failNext(upgradedTo(SUPERGROUP));
        worker.drain();

        assertThat(telegram.messageCount()).isZero();
        assertThat(messages.findById(id).orElseThrow()).satisfies(message -> {
            assertThat(message.getStatus()).isEqualTo(OutboundStatus.FAILED);
            assertThat(message.getLastError()).isEqualTo("Чат більше не прив’язаний до бота.");
        });
        assertThat(bindings.groupChat(SUPERGROUP)).get().extracting(ChatBinding::getGroupId)
                .isEqualTo(CoreFixtures.GROUP_4KI2);
        assertThat(bindings.isKnownChat(-555)).isFalse();
    }

    /** The update about the upgrade came while the message was already claimed and waited for its turn in the batch. */
    @Test
    void aClaimedMessageFollowsTheUpgradeToo() {
        UUID moved = queue(groupChatOf(-555, CoreFixtures.GROUP_4KI1, "4КІ1"), "1");
        UUID rebound = queue(groupChatOf(-556, CoreFixtures.GROUP_4KI2, "4КІ2"), "2");
        groupChatOf(SUPERGROUP - 1, CoreFixtures.GROUP_4KI2, "4КІ2");
        List<OutboundMessage> batch = recorder.claim(clock.instant(), 10, Duration.ofMinutes(1));
        assertThat(batch).extracting(OutboundMessage::getId).containsExactly(moved, rebound);

        dispatcher.dispatch(new BotUpdate.ChatMigration(1, -555, SUPERGROUP));
        dispatcher.dispatch(new BotUpdate.ChatMigration(2, -556, SUPERGROUP - 1));
        batch.forEach(message -> worker.process(message, false));

        assertThat(telegram.sentTo(SUPERGROUP)).extracting(Sent::text).containsExactly("1");
        assertThat(telegram.sentTo(SUPERGROUP - 1)).extracting(Sent::text).containsExactly("2");
    }

    /** The outcome of an attempt is written at the moment the chat moves: it must not bring the old chat id back. */
    @Test
    void recordingAnOutcomeDoesNotUndoTheUpgrade() {
        UUID id = queue(groupChatOf(-555, CoreFixtures.GROUP_4KI1, "4КІ1"), "1");
        transactions.executeWithoutResult(tx -> {
            OutboundMessage loaded = messages.findById(id).orElseThrow();
            CompletableFuture.runAsync(() -> upgrades.move(-555, SUPERGROUP)).join();
            loaded.defer(clock.instant(), clock.instant().plusMillis(1));
        });
        worker.drain();
        assertThat(telegram.sentTo(SUPERGROUP)).extracting(Sent::text).containsExactly("1");
    }

    private static TelegramApiFailure upgradedTo(long chatId) {
        return new TelegramApiFailure(400, "Bad Request: group chat was upgraded to a supergroup chat", null, chatId,
                null);
    }

    @Test
    void unboundAndStaleMessagesAreNotSent() {
        ChatBinding group = groupChatOf(-601, CoreFixtures.GROUP_4KI1, "4КІ1");
        UUID unbound = queue(group, "hello");
        bindings.delete(group.getId());
        worker.drain();
        assertThat(messages.findById(unbound).orElseThrow()).satisfies(message -> {
            assertThat(message.getStatus()).isEqualTo(OutboundStatus.FAILED);
            assertThat(message.getLastError()).isEqualTo("Чат більше не прив’язаний до бота.");
        });

        UUID stale = queue(owner(), "old news");
        clock.advance(Duration.ofHours(25));
        worker.drain();
        assertThat(messages.findById(stale).orElseThrow()).satisfies(message -> {
            assertThat(message.getStatus()).isEqualTo(OutboundStatus.FAILED);
            assertThat(message.getLastError()).startsWith("Застаріле");
        });
        assertThat(telegram.messageCount()).isZero();
    }

    @Test
    void editThatChangesNothingCountsAsDelivered() {
        ChatBinding owner = owner();
        UUID id = outbox.enqueue(OutboundDraft.edit(Recipient.of(owner), DeliveryPurpose.SUBSTITUTION_STATUS, 77,
                "той самий текст", null)).getFirst().getId();
        telegram.failNext(new TelegramApiFailure(400, "Bad Request: message is not modified", null, null, null));
        worker.drain();
        assertThat(messages.findById(id).orElseThrow().getStatus()).isEqualTo(OutboundStatus.SENT);
    }

    @Test
    void longTextsAreSplitAndDuplicatesSkipped() {
        ChatBinding owner = owner();
        String longText = String.join("\n\n", java.util.Collections.nCopies(300, "Рядок розпорядження з деталями"));
        OutboundDraft draft = OutboundDraft.text(Recipient.of(owner), DeliveryPurpose.ORDER_ADMIN, longText)
                .dedupBy("test:long");
        assertThat(outbox.enqueue(draft)).hasSize(3);
        assertThat(outbox.enqueue(draft)).isEmpty();
        worker.drain();
        assertThat(telegram.sentTo(OWNER_CHAT)).hasSize(3).allMatch(sent -> sent.text().length() <= 4000);
    }

    @Test
    void deliveryLogIsForAdmins() throws Exception {
        UUID failed = queue(teacherChat(2001, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В."), "x");
        telegram.failNext(new TelegramApiFailure(400, "Bad Request: chat not found", null, null, null));
        worker.drain();

        mockMvc.perform(get("/api/notify/deliveries").param("status", "FAILED").with(admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].id").value(failed.toString()))
                .andExpect(jsonPath("$.items[0].chatId").value("•••2001"))
                .andExpect(jsonPath("$.items[0].chatTitle").value("Непийвода М.В."))
                .andExpect(jsonPath("$.items[0].bindingType").value("TEACHER"))
                .andExpect(jsonPath("$.items[0].attempts").value(1))
                .andExpect(jsonPath("$.items[0].error").value("Telegram 400: Bad Request: chat not found"));
        mockMvc.perform(get("/api/notify/deliveries").param("size", "500").with(admin()))
                .andExpect(status().isBadRequest());
        mockMvc.perform(get("/api/notify/deliveries").with(teacher("teacher-token"))).andExpect(status().isForbidden());
        mockMvc.perform(get("/api/notify/deliveries")).andExpect(status().isUnauthorized());
    }

    @Test
    void testMessageGoesToTheOwnerRightAway() throws Exception {
        mockMvc.perform(post("/api/notify/test").with(admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("SENT"))
                .andExpect(jsonPath("$.purpose").value("TEST"))
                .andExpect(jsonPath("$.bindingType").value("ADMIN_CHAT"));
        assertThat(telegram.sentTo(OWNER_CHAT)).extracting(Sent::text)
                .containsExactly("Тест: бот Розклад ВТФК підключено ✅");

        telegram.failNext(new TelegramApiFailure(400, "Bad Request: chat not found", null, null, null));
        mockMvc.perform(post("/api/notify/test").with(admin()))
                .andExpect(status().isBadGateway())
                .andExpect(jsonPath("$.detail").value(
                        "Telegram не прийняв тестове повідомлення: Telegram 400: Bad Request: chat not found"));
        mockMvc.perform(post("/api/notify/test").with(teacher("teacher-token"))).andExpect(status().isForbidden());
    }

    @Test
    void allPushesLandInTheLogWithTheirBindingSnapshot() {
        ChatBinding group = groupChatOf(-701, CoreFixtures.GROUP_4KI1, "4КІ1");
        queue(group, "x");
        worker.drain();
        assertThat(messages.findAll()).singleElement().satisfies(message -> {
            assertThat(message.getBindingType()).isEqualTo(BindingType.GROUP_CHAT);
            assertThat(message.getChatTitle()).isEqualTo("Чат 4КІ1 → 4КІ1");
            assertThat(message.getTelegramMessageId()).isNotNull();
            assertThat(message.getSentAt()).isEqualTo(clock.instant());
        });
    }

    /**
     * A chat with two bindings loses the sensitive one (a teacher chat the dispatcher removed): what was queued
     * for that binding is not sent, though the chat keeps its subscription; the subscription's own messages go.
     */
    @Test
    void messageForADeletedBindingIsNotSentThroughAnotherBindingOfTheChat() {
        ChatBinding teacher = teacherChat(5501, CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.");
        ChatBinding subscription = subscriber(5501, CoreFixtures.GROUP_4KI1, "4КІ1");
        UUID forTeacher = queue(teacher, "прохання викладачу");
        UUID forSubscriber = queue(subscription, "розклад групи");
        bindings.delete(teacher.getId());

        worker.drain();

        assertThat(messages.findById(forTeacher).orElseThrow()).satisfies(message -> {
            assertThat(message.getStatus()).isEqualTo(OutboundStatus.FAILED);
            assertThat(message.getLastError()).isEqualTo("Чат більше не прив’язаний до бота.");
        });
        assertThat(messages.findById(forSubscriber).orElseThrow().getStatus()).isEqualTo(OutboundStatus.SENT);
        assertThat(telegram.sentTo(5501)).extracting(Sent::text).as("the chat is told of the unlinking and keeps its group")
                .hasSize(2).last().isEqualTo("розклад групи");
        assertThat(telegram.sentTo(5501).getFirst().text()).startsWith("Telegram відв’язано від кабінету викладача");
    }

    private UUID queue(ChatBinding binding, String text) {
        List<OutboundMessage> queued = outbox.enqueue(OutboundDraft.text(Recipient.of(binding),
                DeliveryPurpose.ORDER_GROUP, text));
        return queued.getFirst().getId();
    }
}
