package ua.vtc.rozklad.notification.substitution;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.contracts.SubstitutionRequestMode;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.contracts.events.SubstitutionConfirmationRequested;
import ua.vtc.rozklad.contracts.events.SubstitutionStatusChanged;
import ua.vtc.rozklad.notification.binding.BindingTarget;
import ua.vtc.rozklad.notification.core.UpstreamRejectedException;
import ua.vtc.rozklad.notification.events.EventHandlers;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.FakeCoreClient.Reply;
import ua.vtc.rozklad.notification.support.FakeTelegramClient.Edit;
import ua.vtc.rozklad.notification.support.FakeTelegramClient.Sent;
import ua.vtc.rozklad.notification.support.IntegrationTest;
import ua.vtc.rozklad.notification.telegram.TelegramApiFailure;

/**
 * Requests that still wait for the teacher: several at once, an answer core refuses for now, a chat linked after they
 * were made, and a message that outlives its lesson in the queue.
 */
class OpenRequestsIT extends IntegrationTest {

    private static final long TEACHER = 2001;
    private static final long OTHER_CHAT = 2002;
    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);
    private static final UUID FIRST = UUID.fromString("7d1f0a52-3d4e-4f60-9a7b-8c9d0e1f2a01");
    private static final UUID SECOND = UUID.fromString("7d1f0a52-3d4e-4f60-9a7b-8c9d0e1f2a02");
    private static final UUID THIRD = UUID.fromString("7d1f0a52-3d4e-4f60-9a7b-8c9d0e1f2a03");

    @Autowired
    private EventHandlers handlers;
    @Autowired
    private SubstitutionRequests substitutions;

    @Test
    void twoOpenRequestsAnsweredInReverseOrderKeepTheirOwnAnswers() {
        linkTeacher();
        handlers.handle(asked(FIRST, SubstitutionRequestMode.CONFIRM, MONDAY, "4КІ1"));
        handlers.handle(asked(SECOND, SubstitutionRequestMode.CONFIRM, MONDAY, "4КІ2"));
        worker.drain();
        Sent first = telegram.sentTo(TEACHER).get(0);
        Sent second = telegram.sentTo(TEACHER).get(1);

        press(TEACHER, second.messageId(), second.callbackOf("❌ Не можу").orElseThrow());
        assertThat(telegram.editsIn(TEACHER)).singleElement().satisfies(edit -> {
            assertThat(edit.messageId()).isEqualTo(second.messageId());
            assertThat(edit.text()).contains("4КІ2").endsWith("Диспетчер обере інший варіант.");
        });
        assertThat(status(FIRST)).isEqualTo(ChangeStatus.PENDING_CONFIRMATION);

        press(TEACHER, first.messageId(), first.callbackOf("✅ Підтверджую").orElseThrow());
        assertThat(telegram.lastEditIn(TEACHER)).satisfies(edit -> {
            assertThat(edit.messageId()).isEqualTo(first.messageId());
            assertThat(edit.text()).contains("4КІ1").endsWith("✅ <b>Ви підтвердили заміну.</b> Дякуємо!");
        });
        assertThat(core.replies()).containsExactly(
                new Reply(SECOND, CoreFixtures.TEACHER_NEPYIVODA, ConfirmationDecision.DECLINE),
                new Reply(FIRST, CoreFixtures.TEACHER_NEPYIVODA, ConfirmationDecision.CONFIRM));
        assertThat(status(SECOND)).isEqualTo(ChangeStatus.DECLINED);
        assertThat(status(FIRST)).isEqualTo(ChangeStatus.CONFIRMED);

        // події core про ці ж відповіді нічого не переплутують
        handlers.handle(statusChanged(FIRST, ChangeStatus.CONFIRMED));
        handlers.handle(statusChanged(SECOND, ChangeStatus.DECLINED));
        worker.drain();
        assertThat(telegram.editsIn(TEACHER)).extracting(Edit::messageId)
                .containsExactly(second.messageId(), first.messageId());
    }

    /** 409 schedule-conflict: the change still waits, so the teacher sees why and keeps both buttons. */
    @Test
    void anAnswerRefusedBecauseOfAConflictKeepsTheRequestOpen() {
        linkTeacher();
        handlers.handle(asked(FIRST, SubstitutionRequestMode.CONFIRM, MONDAY, "4КІ1"));
        worker.drain();
        Sent request = telegram.lastSentTo(TEACHER);

        core.failReplies(new UpstreamRejectedException(409, "Зміна створює конфлікти в розкладі", null,
                "urn:rozklad:problem:schedule-conflict"));
        press(TEACHER, request.messageId(), request.callbackOf("✅ Підтверджую").orElseThrow());
        assertThat(telegram.editsIn(TEACHER)).isEmpty();
        assertThat(telegram.lastCallbackAnswer()).satisfies(answer -> {
            assertThat(answer.alert()).isTrue();
            assertThat(answer.text()).startsWith("Зміна створює конфлікти в розкладі").contains("диспетчер");
        });

        core.failReplies(new UpstreamRejectedException(409, "Запис щойно змінив інший користувач. Оновіть сторінку та "
                + "повторіть дію.", null, "urn:rozklad:problem:stale-data"));
        press(TEACHER, request.messageId(), request.callbackOf("✅ Підтверджую").orElseThrow());
        assertThat(telegram.editsIn(TEACHER)).isEmpty();
        assertThat(telegram.lastCallbackAnswer().alert()).isTrue();
        assertThat(telegram.lastCallbackAnswer().text()).contains("Натисніть кнопку ще раз").doesNotContain("сторінк");

        core.failReplies(null);
        press(TEACHER, request.messageId(), request.callbackOf("❌ Не можу").orElseThrow());
        assertThat(telegram.lastEditIn(TEACHER).text()).endsWith("Диспетчер обере інший варіант.");
    }

    /** A plain 409 (the change is decided) still closes the message. */
    @Test
    void anAnswerToADecidedChangeStillClosesTheMessage() {
        linkTeacher();
        handlers.handle(asked(FIRST, SubstitutionRequestMode.CONFIRM, MONDAY, "4КІ1"));
        worker.drain();
        Sent request = telegram.lastSentTo(TEACHER);
        core.failReplies(new UpstreamRejectedException(409, "Зміна вже не очікує підтвердження", null,
                "urn:rozklad:problem:conflict"));
        press(TEACHER, request.messageId(), request.callbackOf("✅ Підтверджую").orElseThrow());
        assertThat(telegram.lastEditIn(TEACHER).keyboard()).isNull();
        assertThat(telegram.lastCallbackAnswer().text()).isEqualTo("Зміна вже не очікує підтвердження");
    }

    @Test
    void linkingAChatBringsTheRequestsThatStillWait() {
        handlers.handle(asked(FIRST, SubstitutionRequestMode.CONFIRM, MONDAY.plusDays(1), "4КІ1"));
        handlers.handle(asked(SECOND, SubstitutionRequestMode.NOTIFY, MONDAY, "4КІ2"));
        // уже вирішена заміна не повертається
        handlers.handle(asked(THIRD, SubstitutionRequestMode.CONFIRM, MONDAY, "2КІ3"));
        handlers.handle(statusChanged(THIRD, ChangeStatus.CANCELLED));

        linkByCode(TEACHER);
        worker.drain();
        assertThat(telegram.sentTo(TEACHER)).extracting(Sent::text).satisfiesExactly(
                welcome -> assertThat(welcome).startsWith("✅ Вітаю, <b>Непийвода М.В.</b>!"),
                notice -> assertThat(notice).contains("4КІ2"),
                request -> assertThat(request).startsWith("🙋 <b>Прохання про заміну</b>").contains("4КІ1"));

        Sent request = telegram.lastSentTo(TEACHER);
        press(TEACHER, request.messageId(), request.callbackOf("✅ Підтверджую").orElseThrow());
        assertThat(status(FIRST)).isEqualTo(ChangeStatus.CONFIRMED);

        // той самий чат підключили ще раз: прохання в ньому вже є
        linkByCode(TEACHER);
        worker.drain();
        assertThat(telegram.sentTo(TEACHER)).hasSize(4);
    }

    /** Declined, unlinked, asked again: the old message in this chat has no buttons, so the request comes anew. */
    @Test
    void aRequestAskedAgainWhileUnlinkedComesToTheSameChat() {
        linkTeacher();
        handlers.handle(asked(FIRST, SubstitutionRequestMode.CONFIRM, MONDAY.plusDays(1), "4КІ1"));
        worker.drain();
        Sent request = telegram.lastSentTo(TEACHER);
        press(TEACHER, request.messageId(), request.callbackOf("❌ Не можу").orElseThrow());
        bindings.unlinkTeacher(CoreFixtures.TEACHER_NEPYIVODA);
        teacherMenu.awaitIdle(Duration.ofSeconds(10));
        // на це прохання вже відповіли, тож забирати кнопки нема в чого
        assertThat(telegram.withoutButtonsIn(TEACHER)).isEmpty();
        handlers.handle(asked(FIRST, SubstitutionRequestMode.CONFIRM, MONDAY.plusDays(1), "4КІ1"));
        assertThat(substitutions.find(FIRST).orElseThrow().isWithoutTelegram()).isTrue();

        linkByCode(TEACHER);
        worker.drain();
        // прохання, «відв’язано», «вітаю» і прохання знову
        assertThat(telegram.sentTo(TEACHER)).hasSize(4);
        Sent again = telegram.lastSentTo(TEACHER);
        assertThat(again.text()).startsWith("🙋 <b>Прохання про заміну</b>");
        assertThat(substitutions.find(FIRST).orElseThrow().isWithoutTelegram()).isFalse();
        press(TEACHER, again.messageId(), again.callbackOf("✅ Підтверджую").orElseThrow());
        assertThat(status(FIRST)).isEqualTo(ChangeStatus.CONFIRMED);
    }

    /** Back in the first chat after a second one: what changed meanwhile was told only there. */
    @Test
    void returningToAnEarlierChatBringsTheRequestAsItIsNow() {
        linkTeacher();
        handlers.handle(asked(FIRST, SubstitutionRequestMode.CONFIRM, MONDAY.plusDays(1), "4КІ1"));
        worker.drain();
        clock.advance(Duration.ofMinutes(1));
        linkByCode(OTHER_CHAT);
        handlers.handle(asked(FIRST, SubstitutionRequestMode.CONFIRM, MONDAY.plusDays(1), "4КІ1", "12"));
        worker.drain();
        assertThat(telegram.lastSentTo(OTHER_CHAT).text()).contains("12");

        clock.advance(Duration.ofMinutes(1));
        linkByCode(TEACHER);
        worker.drain();
        assertThat(telegram.lastSentTo(TEACHER).text()).startsWith("🙋 <b>Прохання про заміну</b>").contains("12");
    }

    /** The same chat linked again while the request waits in the queue: it is on its way and comes once. */
    @Test
    void relinkingWhileTheRequestIsQueuedDoesNotSendItTwice() {
        linkTeacher();
        handlers.handle(asked(FIRST, SubstitutionRequestMode.CONFIRM, MONDAY.plusDays(1), "4КІ1"));
        linkByCode(TEACHER);
        linkByCode(TEACHER);
        worker.drain();
        assertThat(telegram.sentTo(TEACHER)).filteredOn(sent -> sent.text().contains("Прохання про заміну"))
                .hasSize(1);
    }

    @Test
    void linkingAfterTheLessonBringsNothing() {
        handlers.handle(asked(FIRST, SubstitutionRequestMode.CONFIRM, MONDAY, "4КІ1"));
        clock.set(Instant.parse("2026-10-19T09:00:00Z")); // 12:00 у Києві, пара 09:40–10:40 минула
        linkByCode(TEACHER);
        worker.drain();
        assertThat(telegram.sentTo(TEACHER)).hasSize(1);
    }

    /** Telegram was down until after the lesson: the queued request and notice are no longer worth sending. */
    @Test
    void aQueuedMessageIsNotSentAfterItsLesson() {
        linkTeacher();
        handlers.handle(asked(FIRST, SubstitutionRequestMode.CONFIRM, MONDAY, "4КІ1"));
        handlers.handle(asked(SECOND, SubstitutionRequestMode.NOTIFY, MONDAY, "4КІ2"));
        handlers.handle(asked(THIRD, SubstitutionRequestMode.NOTIFY, MONDAY.plusDays(1), "2КІ3"));
        telegram.failNext(TelegramApiFailure.network("timeout", null));
        worker.drain();
        assertThat(telegram.sentTo(TEACHER)).isEmpty();

        clock.set(Instant.parse("2026-10-19T09:00:00Z")); // 12:00 у Києві, пара 09:40–10:40 минула
        worker.drain();
        assertThat(telegram.sentTo(TEACHER)).singleElement().extracting(Sent::text).asString().contains("2КІ3");
    }

    private void linkTeacher() {
        teacherChat(TEACHER, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
    }

    private void linkByCode(long chatId) {
        say(chatId, "/start " + issue(BindingTarget.teacher(CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.")));
    }

    private ChangeStatus status(UUID changeId) {
        return substitutions.find(changeId).orElseThrow().getStatus();
    }

    private static SubstitutionConfirmationRequested asked(UUID changeId, SubstitutionRequestMode mode, LocalDate date,
                                                           String groupCode) {
        return asked(changeId, mode, date, groupCode, "6");
    }

    private static SubstitutionConfirmationRequested asked(UUID changeId, SubstitutionRequestMode mode, LocalDate date,
                                                           String groupCode, String room) {
        return new SubstitutionConfirmationRequested(EventEnvelope.create(Clock.systemUTC()), changeId,
                CoreFixtures.TEACHER_NEPYIVODA, date, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), groupCode, 0,
                "Комп’ютерна логіка", "Кренцін М.Д.", room,
                mode == SubstitutionRequestMode.CONFIRM ? Instant.parse("2026-10-19T07:00:00Z") : null, mode, null,
                null, null);
    }

    private static SubstitutionStatusChanged statusChanged(UUID changeId, ChangeStatus status) {
        return new SubstitutionStatusChanged(EventEnvelope.create(Clock.systemUTC()), changeId, status,
                CoreFixtures.TEACHER_NEPYIVODA, MONDAY, "4КІ1");
    }
}
