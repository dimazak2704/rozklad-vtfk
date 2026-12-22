package ua.vtc.rozklad.notification.bot;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import ua.vtc.rozklad.contracts.SubstitutionRequestMode;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.contracts.events.SubstitutionConfirmationRequested;
import ua.vtc.rozklad.notification.binding.BindingTarget;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.events.EventHandlers;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.FakeTelegramClient.Other;
import ua.vtc.rozklad.notification.support.FakeTelegramClient.Sent;
import ua.vtc.rozklad.notification.support.IntegrationTest;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup.RemoveKeyboard;
import ua.vtc.rozklad.notification.telegram.TelegramApiFailure;

/** The teacher's buttons and commands are in the chat exactly while it is linked to him. */
class TeacherMenuIT extends IntegrationTest {

    private static final long TEACHER = 7201;
    private static final long OTHER_CHAT = 7202;
    private static final String ABSENCE = "🤒 Відсутність";
    private static final String UNLINKED = "Telegram відв’язано від кабінету викладача, прохання про заміни сюди більше "
            + "не надходитимуть.\nПідключити знову можна в кабінеті на сайті: «Сповіщення» → «Підключити Telegram».";

    @Autowired
    private EventHandlers handlers;

    @Test
    void linkingBringsTheTeachersCommandsAndUnlinkingInTheCabinetTakesThemAway() throws Exception {
        subscriber(TEACHER, CoreFixtures.GROUP_4KI1, "4КІ1");
        linkByCode(TEACHER);
        assertThat(telegram.lastSentTo(TEACHER).markup()).isEqualTo(BotTexts.mainMenu(true));
        assertThat(telegram.commandsOf(TEACHER)).isEqualTo(BotCommands.TEACHER);

        mockMvc.perform(delete("/api/notify/bindings/me").with(teacher("teacher-token")))
                .andExpect(status().isNoContent());

        teacherMenu.awaitIdle(Duration.ofSeconds(10));
        Sent told = telegram.lastSentTo(TEACHER);
        assertThat(told.text()).isEqualTo(UNLINKED);
        // підписка на групу лишилася, тож лишається й звичайна клавіатура
        assertThat(told.markup()).isEqualTo(BotTexts.mainMenu(false));
        assertThat(telegram.commandsOf(TEACHER)).as("the chat shows the common menu again").isEmpty();
    }

    /** Bound chats only: without any binding the bot does not answer this chat, so no keyboard may stay in it. */
    @Test
    void theAdministratorUnlinksAndAChatWithoutOtherBindingsLosesTheKeyboard() throws Exception {
        ChatBinding binding = teacherChat(TEACHER, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        ChatBinding subscription = subscriber(OTHER_CHAT, CoreFixtures.GROUP_4KI1, "4КІ1");

        for (ChatBinding unlinked : List.of(binding, subscription)) {
            mockMvc.perform(delete("/api/notify/bindings/" + unlinked.getId()).with(admin()))
                    .andExpect(status().isNoContent());
        }

        teacherMenu.awaitIdle(Duration.ofSeconds(10));
        assertThat(telegram.lastSentTo(TEACHER).text()).isEqualTo(UNLINKED);
        assertThat(telegram.lastSentTo(TEACHER).markup()).isEqualTo(new RemoveKeyboard());
        assertThat(telegram.sentTo(OTHER_CHAT)).as("a group's subscriber had no teacher's buttons").isEmpty();
    }

    /** Otherwise «✅ Підтверджую» would stay under a request nobody in this chat may answer. */
    @Test
    void anOpenRequestLosesItsButtonsAndComesAgainWhenTheChatIsLinkedAgain() {
        teacherChat(TEACHER, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        handlers.handle(asked());
        worker.drain();
        Sent request = telegram.lastSentTo(TEACHER);

        bindings.unlinkTeacher(CoreFixtures.TEACHER_NEPYIVODA);
        teacherMenu.awaitIdle(Duration.ofSeconds(10));
        assertThat(telegram.withoutButtonsIn(TEACHER)).containsExactly(request.messageId());

        linkByCode(TEACHER);
        worker.drain();
        Sent again = telegram.lastSentTo(TEACHER);
        assertThat(again.messageId()).isNotEqualTo(request.messageId());
        assertThat(again.text()).startsWith("🙋 <b>Прохання про заміну</b>").contains("4КІ1");
        assertThat(again.callbackOf("✅ Підтверджую")).isPresent();
    }

    @Test
    void anUnfinishedAbsenceFormIsClosed() {
        subscriber(TEACHER, CoreFixtures.GROUP_4KI1, "4КІ1");
        teacherChat(TEACHER, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        say(TEACHER, ABSENCE);
        Sent form = telegram.lastSentTo(TEACHER);

        bindings.unlinkTeacher(CoreFixtures.TEACHER_NEPYIVODA);
        teacherMenu.awaitIdle(Duration.ofSeconds(10));

        assertThat(telegram.withoutButtonsIn(TEACHER)).containsExactly(form.messageId());
        // наступний текст — звичайний пошук, а не продовження форми
        say(TEACHER, "4КІ1");
        assertThat(telegram.lastSentTo(TEACHER).text()).contains("4КІ1").isNotEqualTo(BotTexts.TEACHERS_ONLY);
        assertThat(importer.requests()).isEmpty();
    }

    /** Telegram is down at that moment: the unlinking stands, and a press of an old button brings the right keyboard. */
    @Test
    void anOutageOfTelegramOnlyPostponesTheNewKeyboard() {
        subscriber(TEACHER, CoreFixtures.GROUP_4KI1, "4КІ1");
        teacherChat(TEACHER, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        telegram.failNext(TelegramApiFailure.network("ConnectException: refused", null));

        bindings.unlinkTeacher(CoreFixtures.TEACHER_NEPYIVODA);
        teacherMenu.awaitIdle(Duration.ofSeconds(10));
        assertThat(bindings.teacherChat(CoreFixtures.TEACHER_NEPYIVODA)).isEmpty();
        assertThat(telegram.sentTo(TEACHER)).isEmpty();

        for (String button : List.of("🧑‍🏫 Мої пари завтра", ABSENCE)) {
            say(TEACHER, button);
            Sent refusal = telegram.lastSentTo(TEACHER);
            assertThat(refusal.text()).isEqualTo(BotTexts.TEACHERS_ONLY);
            assertThat(refusal.markup()).isEqualTo(BotTexts.mainMenu(false));
        }
    }

    @Test
    void aNewerCodeElsewhereTakesTheButtonsFromTheOldChat() {
        linkByCode(TEACHER);
        handlers.handle(asked());
        worker.drain();
        Sent request = telegram.lastSentTo(TEACHER);

        linkByCode(OTHER_CHAT);

        assertThat(telegram.lastSentTo(TEACHER).text()).contains("щойно підключили в іншому чаті");
        assertThat(telegram.lastSentTo(TEACHER).markup()).isEqualTo(new RemoveKeyboard());
        assertThat(telegram.commandsOf(TEACHER)).isEmpty();
        assertThat(telegram.withoutButtonsIn(TEACHER)).containsExactly(request.messageId());
        assertThat(telegram.commandsOf(OTHER_CHAT)).isEqualTo(BotCommands.TEACHER);
    }

    /** Linked before the menus knew teachers, or while Telegram was down: the next message repairs the menu, once. */
    @Test
    void aTeachersChatWithoutItsCommandsGetsThemWithItsNextMessage() {
        teacherChat(TEACHER, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        assertThat(telegram.commandsOf(TEACHER)).isEmpty();

        say(TEACHER, "/today");
        say(TEACHER, "/tomorrow");

        assertThat(telegram.commandsOf(TEACHER)).isEqualTo(BotCommands.TEACHER);
        assertThat(telegram.calls()).filteredOn(call -> call instanceof Other other
                && other.method().startsWith("setChatCommands " + TEACHER)).hasSize(1);
    }

    private void linkByCode(long chatId) {
        say(chatId, "/start " + issue(BindingTarget.teacher(CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.")));
    }

    /** Waits for an answer: tomorrow, 2 пара, 4КІ1. */
    private static SubstitutionConfirmationRequested asked() {
        return new SubstitutionConfirmationRequested(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                CoreFixtures.TEACHER_NEPYIVODA, LocalDate.of(2026, 10, 20), 2, LocalTime.of(9, 40),
                LocalTime.of(10, 40), "4КІ1", 0, "Комп’ютерна логіка", "Кренцін М.Д.", "6",
                Instant.parse("2026-10-20T06:00:00Z"), SubstitutionRequestMode.CONFIRM, null, null, null);
    }
}
