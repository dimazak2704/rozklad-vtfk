package ua.vtc.rozklad.notification.bot;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.jayway.jsonpath.JsonPath;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import ua.vtc.rozklad.notification.binding.BindingTarget;
import ua.vtc.rozklad.notification.binding.BindingType;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.bot.BotUpdate.ChatKind;
import ua.vtc.rozklad.notification.bot.BotUpdate.ChatMessage;
import ua.vtc.rozklad.notification.bot.BotUpdate.ChatRef;
import ua.vtc.rozklad.notification.config.TokenRoles;
import ua.vtc.rozklad.notification.core.CoreClient.LinkedStudent;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.delivery.DeliveryRecorder;
import ua.vtc.rozklad.notification.delivery.OutboundDraft;
import ua.vtc.rozklad.notification.delivery.OutboundMessage;
import ua.vtc.rozklad.notification.delivery.OutboundStatus;
import ua.vtc.rozklad.notification.delivery.Outbox;
import ua.vtc.rozklad.notification.delivery.Recipient;
import ua.vtc.rozklad.notification.digest.MorningDigest;
import ua.vtc.rozklad.notification.preference.Addressee;
import ua.vtc.rozklad.notification.preference.Channel;
import ua.vtc.rozklad.notification.preference.ChannelRouter;
import ua.vtc.rozklad.notification.preference.NotificationKind;
import ua.vtc.rozklad.notification.preference.RoutedTelegram;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.IntegrationTest;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup.ReplyKeyboard;

/**
 * A student's own Telegram chat (diploma lane 1-4a, ROADMAP §5.6): the student mints a code for himself in the
 * profile, redeems it in a private chat, gets personal messages only there, and the chat is checked against core
 * once more right before every send. Synthetic people only; the fake Telegram never reaches a real chat.
 */
class StudentBindingIT extends IntegrationTest {

    private static final long PHONE = 8101;
    private static final long NEW_PHONE = 8102;
    private static final long TEACHER_PHONE = 8103;
    private static final long GROUP = -1008100000001L;
    private static final UUID ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-0000000000b1");
    private static final UUID STUDENT = UUID.fromString("5a1d0000-0000-4000-8000-0000000000b1");
    private static final UUID OTHER_ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-0000000000b2");
    private static final UUID OTHER_STUDENT = UUID.fromString("5a1d0000-0000-4000-8000-0000000000b2");
    private static final UUID UNLINKED_ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-0000000000b3");
    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);
    private static final AtomicLong IDS = new AtomicLong(80_000);

    @Autowired
    private Outbox outbox;
    @Autowired
    private DeliveryRecorder recorder;
    @Autowired
    private ChannelRouter router;
    @Autowired
    private RoutedTelegram routed;
    @Autowired
    private MorningDigest digest;

    @BeforeEach
    void students() {
        core.linkStudent(new LinkedStudent(STUDENT, ACCOUNT, "Ліна", CoreFixtures.GROUP_4KI1, "4КІ1", true, true));
        core.linkStudent(new LinkedStudent(OTHER_STUDENT, OTHER_ACCOUNT, "Тарас", CoreFixtures.GROUP_4KI2, "4КІ2",
                true, true));
        core.addMailRecipient(new MailRecipient(ACCOUNT, null, "Студентка Ліна", "student-b1", null, true,
                List.of("STUDENT"), true, false, false));
    }

    @Test
    void theStudentMintsHisOwnCodeAndIsGreetedByFirstName() throws Exception {
        String code = myCode(student(ACCOUNT));

        say(PHONE, "/start " + code);

        ChatBinding chat = bindings.studentBinding(PHONE).orElseThrow();
        assertThat(chat.getStudentId()).isEqualTo(STUDENT);
        assertThat(chat.getAccountId()).isEqualTo(ACCOUNT);
        assertThat(chat.getGroupCode()).isEqualTo("4КІ1");
        assertThat(chat.isDigestEnabled()).isTrue();
        FakeSent greeting = sent(PHONE);
        assertThat(greeting.text()).startsWith("✅ Вітаю, <b>Ліна</b>! Telegram підключено.")
                .contains("лише в цей особистий чат").contains("/stop").contains("налаштуваннях сповіщень");
        assertThat(greeting.buttons()).contains(MenuAction.TODAY.label()).doesNotContain(MenuAction.ABSENCE.label());

        mockMvc.perform(get("/api/notify/bindings/me").with(student(ACCOUNT)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.audience").value("STUDENT"))
                .andExpect(jsonPath("$.bound").value(true))
                .andExpect(jsonPath("$.studentId").value(STUDENT.toString()))
                .andExpect(jsonPath("$.studentName").value("Ліна"))
                .andExpect(jsonPath("$.teacherId").doesNotExist())
                .andExpect(jsonPath("$.binding.type").value("STUDENT"));
        // the code is personal: it lives 15 minutes like a teacher's
        Instant expires = Instant.parse(JsonPath.read(lastCodeJson, "$.expiresAt"));
        assertThat(Duration.between(clock.instant(), expires))
                .isEqualTo(Duration.ofMinutes(15));
    }

    @Test
    void aStudentCannotMintACodeForAnotherStudentOrThroughTheAdminEndpoint() throws Exception {
        mockMvc.perform(post("/api/notify/bindings/me/code").with(student(ACCOUNT))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"studentId\":\"" + OTHER_STUDENT + "\"}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/notify/bindings/codes").with(student(ACCOUNT))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"type\":\"STUDENT\"}"))
                .andExpect(status().isForbidden());
        // nor does an admin mint one for a student
        mockMvc.perform(post("/api/notify/bindings/codes").with(admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"type\":\"STUDENT\"}"))
                .andExpect(status().isForbidden());
        mockMvc.perform(post("/api/notify/bindings/me/code")).andExpect(status().isUnauthorized());
    }

    @Test
    void anUnlinkedOrNotEnrolledStudentGets422() throws Exception {
        mockMvc.perform(post("/api/notify/bindings/me/code").with(student(UNLINKED_ACCOUNT)))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("student-not-linked"));
        mockMvc.perform(get("/api/notify/bindings/me").with(student(UNLINKED_ACCOUNT)))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("student-not-linked"));

        core.linkStudent(new LinkedStudent(STUDENT, ACCOUNT, "Ліна", null, null, false, true));
        mockMvc.perform(post("/api/notify/bindings/me/code").with(student(ACCOUNT)))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("student-not-enrolled"));
    }

    @Test
    void aStudentCodePostedInAGroupChatIsBurned() throws Exception {
        String code = myCode(student(ACCOUNT));

        dispatcher.dispatch(new ChatMessage(IDS.incrementAndGet(), new ChatRef(GROUP, ChatKind.GROUP, "4КІ1 чат"),
                42, IDS.incrementAndGet(), "/bind " + code));

        assertThat(bindings.studentChat(STUDENT)).isEmpty();
        assertThat(telegram.lastSentTo(GROUP).text()).contains("код анульовано").contains("у профілі на сайті");
        // spent: nobody who saw it in the group can use it in a private chat either
        say(PHONE, "/start " + code);
        assertThat(bindings.studentBinding(PHONE)).isEmpty();
    }

    @Test
    void aNewChatDisplacesTheOldOneWhichIsTold() throws Exception {
        say(PHONE, "/start " + myCode(student(ACCOUNT)));

        say(NEW_PHONE, "/start " + myCode(student(ACCOUNT)));

        assertThat(bindings.studentChat(STUDENT)).get().extracting(ChatBinding::getChatId).isEqualTo(NEW_PHONE);
        assertThat(bindings.studentBinding(PHONE)).isEmpty();
        assertThat(telegram.lastSentTo(PHONE).text()).startsWith("⚠️ Ваш Telegram щойно підключили в іншому чаті");

        // another student's code in the same new chat takes the chat over, the first student loses it
        say(NEW_PHONE, "/start " + myCode(student(OTHER_ACCOUNT)));
        assertThat(bindings.studentBinding(NEW_PHONE)).get().extracting(ChatBinding::getStudentId)
                .isEqualTo(OTHER_STUDENT);
        assertThat(bindings.studentChat(STUDENT)).isEmpty();
    }

    @Test
    void aSubscriberChatIsUpgradedAndKeepsItsMorningScheduleChoice() throws Exception {
        subscriber(PHONE, CoreFixtures.GROUP_4KI2, "4КІ2");
        bindings.setDigest(PHONE, false);

        say(PHONE, "/start " + myCode(student(ACCOUNT)));

        assertThat(bindings.find(PHONE, BindingType.SUBSCRIBER)).isEmpty();
        ChatBinding chat = bindings.studentBinding(PHONE).orElseThrow();
        assertThat(chat.getGroupCode()).isEqualTo("4КІ1");
        assertThat(chat.isDigestEnabled()).isFalse();
        assertThat(bindings.subscription(PHONE)).contains(chat);
    }

    @Test
    void aTeachersChatDoesNotBecomeAStudentsChatAndTheCodeSurvives() throws Exception {
        teacherChat(TEACHER_PHONE, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        String code = myCode(student(ACCOUNT));

        say(TEACHER_PHONE, "/start " + code);

        assertThat(bindings.studentBinding(TEACHER_PHONE)).isEmpty();
        assertThat(telegram.lastSentTo(TEACHER_PHONE).text()).startsWith("Цей чат уже підключено для іншої людини");
        say(PHONE, "/start " + code);
        assertThat(bindings.studentBinding(PHONE)).isPresent();

        // and the other way round
        String teacherCode = issue(BindingTarget.teacher(CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д."));
        say(PHONE, "/start " + teacherCode);
        assertThat(bindings.teacherBinding(PHONE)).isEmpty();
    }

    @Test
    void theStudentsGroupIsFixedButTheMorningScheduleCanBeSwitched() throws Exception {
        say(PHONE, "/start " + myCode(student(ACCOUNT)));

        say(PHONE, MenuAction.MY_GROUP.label());
        FakeSent card = sent(PHONE);
        assertThat(card.text()).contains("4КІ1").contains("за даними коледжу");
        assertThat(card.buttons()).doesNotContain("🔁 Змінити групу");

        press(PHONE, 1, CallbackData.subscribe(CoreFixtures.GROUP_4KI2));
        assertThat(telegram.lastCallbackAnswer().text()).isEqualTo(MyGroupFlow.STUDENT_GROUP_FIXED);
        press(PHONE, 1, CallbackData.group(CoreFixtures.GROUP_4KI2));
        assertThat(bindings.find(PHONE, BindingType.SUBSCRIBER)).isEmpty();

        press(PHONE, 1, CallbackData.DIGEST_OFF);
        assertThat(bindings.studentBinding(PHONE).orElseThrow().isDigestEnabled()).isFalse();
    }

    @Test
    void theMorningScheduleReachesTheStudentChatOnce() throws Exception {
        say(PHONE, "/start " + myCode(student(ACCOUNT)));
        telegram.reset();

        assertThat(digest.run(MONDAY)).isEqualTo(1);
        worker.drain();

        assertThat(telegram.lastSentTo(PHONE).text()).startsWith("☀️ Доброго ранку!");
    }

    @Test
    void personalMessagesAreRoutedToTheStudentsChatAndCheckedAgainBeforeSending() throws Exception {
        say(PHONE, "/start " + myCode(student(ACCOUNT)));
        groupChatOf(GROUP, CoreFixtures.GROUP_4KI1, "4КІ1");
        telegram.reset();

        var route = router.decide(Addressee.account(ACCOUNT), NotificationKind.STUDENT_SUBSTITUTION,
                Instant.parse("2026-10-19T09:00:00Z"));
        assertThat(route.channel(Channel.TELEGRAM).chats()).extracting(Recipient::chatId).containsExactly(PHONE);
        routed.enqueue(route, "Нова оцінка: 5", "grades:1");
        worker.drain();
        assertThat(telegram.sentTo(PHONE)).singleElement()
                .satisfies(message -> assertThat(message.text()).isEqualTo("Нова оцінка: 5"));
        assertThat(telegram.sentTo(GROUP)).isEmpty();

        // expelled: core says the student is no longer in a group
        core.linkStudent(new LinkedStudent(STUDENT, ACCOUNT, "Ліна", null, null, false, true));
        flushCaches();
        OutboundMessage afterExpel = enqueue("Нова оцінка: 4", NotificationKind.STUDENT_GRADES_DIGEST);
        worker.drain();
        assertThat(recorder.get(afterExpel.getId()).getStatus()).isEqualTo(OutboundStatus.FAILED);
        assertThat(recorder.get(afterExpel.getId()).getLastError())
                .isEqualTo("Студент зараз не навчається в жодній групі.");

        core.linkStudent(new LinkedStudent(STUDENT, ACCOUNT, "Ліна", CoreFixtures.GROUP_4KI1, "4КІ1", true, false));
        flushCaches();
        OutboundMessage disabled = enqueue("Нова оцінка: 3", NotificationKind.STUDENT_GRADES_DIGEST);
        worker.drain();
        assertThat(recorder.get(disabled.getId()).getLastError())
                .isEqualTo("Обліковий запис адресата не знайдено або вимкнено.");

        // the account now belongs to nobody
        core.unlinkStudent(ACCOUNT);
        flushCaches();
        OutboundMessage unlinked = enqueue("Нова оцінка: 2", NotificationKind.STUDENT_GRADES_DIGEST);
        worker.drain();
        assertThat(recorder.get(unlinked.getId()).getLastError())
                .isEqualTo("Обліковий запис більше не пов’язаний зі студентом цього чату.");
        assertThat(telegram.sentTo(PHONE)).hasSize(1);
    }

    @Test
    void aStudentWhoMovedGroupIsFollowedAtSendTime() throws Exception {
        say(PHONE, "/start " + myCode(student(ACCOUNT)));
        core.linkStudent(new LinkedStudent(STUDENT, ACCOUNT, "Ліна", CoreFixtures.GROUP_4KI2, "4КІ2", true, true));
        telegram.reset();

        enqueue("Нова оцінка: 5", NotificationKind.STUDENT_GRADES_DIGEST);
        worker.drain();

        assertThat(telegram.sentTo(PHONE)).hasSize(1);
        assertThat(bindings.studentBinding(PHONE).orElseThrow().getGroupCode()).isEqualTo("4КІ2");
    }

    @Test
    void stopUnlinksTheStudentChatAndTheCabinetUnlinksToo() throws Exception {
        say(PHONE, "/start " + myCode(student(ACCOUNT)));

        say(PHONE, "/stop");
        assertThat(bindings.studentBinding(PHONE)).isEmpty();
        assertThat(telegram.lastSentTo(PHONE).text()).isEqualTo(PrivateChats.STOPPED);

        say(PHONE, "/start " + myCode(student(ACCOUNT)));
        mockMvc.perform(delete("/api/notify/bindings/me").with(student(ACCOUNT))).andExpect(status().isNoContent());
        assertThat(bindings.studentChat(STUDENT)).isEmpty();
        mockMvc.perform(delete("/api/notify/bindings/me").with(student(ACCOUNT))).andExpect(status().isNoContent());

        // a teacher's chat is not cut off by a stray /stop
        teacherChat(TEACHER_PHONE, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        say(TEACHER_PHONE, "/stop");
        assertThat(bindings.teacherBinding(TEACHER_PHONE)).isPresent();
        assertThat(telegram.lastSentTo(TEACHER_PHONE).text()).isEqualTo(PrivateChats.STOP_TEACHER);
    }

    @Test
    void theAdminListShowsTheStudentChatWithoutTheName() throws Exception {
        say(PHONE, "/start " + myCode(student(ACCOUNT)));

        mockMvc.perform(get("/api/notify/bindings").with(admin()))
                .andExpect(jsonPath("$[0].type").value("STUDENT"))
                .andExpect(jsonPath("$[0].title").value("Студент · 4КІ1"))
                .andExpect(jsonPath("$[0].studentId").value(STUDENT.toString()));
    }

    private OutboundMessage enqueue(String text, NotificationKind kind) {
        ChatBinding chat = bindings.studentBinding(PHONE).orElseThrow();
        return outbox.enqueue(OutboundDraft.routed(Recipient.of(chat), kind.name(), ACCOUNT, text)).getFirst();
    }

    private String lastCodeJson;

    /** {@code POST /api/notify/bindings/me/code} as the student; returns the raw code of the deep link. */
    private String myCode(JwtRequestPostProcessor token) throws Exception {
        lastCodeJson = mockMvc.perform(post("/api/notify/bindings/me/code").with(token))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.type").value("STUDENT"))
                .andExpect(jsonPath("$.groupLink").doesNotExist())
                .andReturn().getResponse().getContentAsString();
        String deepLink = JsonPath.read(lastCodeJson, "$.deepLink");
        return deepLink.substring(deepLink.indexOf("?start=") + "?start=".length());
    }

    private FakeSent sent(long chatId) {
        var last = telegram.lastSentTo(chatId);
        List<String> buttons = last.markup() instanceof ReplyKeyboard keyboard
                ? keyboard.rows().stream().flatMap(List::stream).toList()
                : last.buttons();
        return new FakeSent(last.text(), buttons);
    }

    private record FakeSent(String text, List<String> buttons) {
    }

    private static JwtRequestPostProcessor student(UUID accountId) {
        return jwt().jwt(token -> token.tokenValue("student-token-" + accountId)
                        .subject(accountId.toString())
                        .claim("roles", List.of("STUDENT"))
                        .claim("preferred_username", "student-" + accountId.toString().substring(34)))
                .authorities(TokenRoles::authorities);
    }
}
