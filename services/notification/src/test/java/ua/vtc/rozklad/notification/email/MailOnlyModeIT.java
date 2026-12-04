package ua.vtc.rozklad.notification.email;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.hasItem;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.context.TestPropertySource;
import ua.vtc.rozklad.contracts.AbsenceSource;
import ua.vtc.rozklad.contracts.SubstitutionRequestMode;
import ua.vtc.rozklad.contracts.events.AbsenceCancelled;
import ua.vtc.rozklad.contracts.events.AbsenceReported;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.contracts.events.OrderPublished;
import ua.vtc.rozklad.contracts.events.SubstitutionConfirmationRequested;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.config.TelegramProperties;
import ua.vtc.rozklad.notification.config.TokenRoles;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.delivery.OutboundMessageRepository;
import ua.vtc.rozklad.notification.events.EventHandlers;
import ua.vtc.rozklad.notification.substitution.SubstitutionJobs;
import ua.vtc.rozklad.notification.substitution.SubstitutionRequest;
import ua.vtc.rozklad.notification.substitution.SubstitutionRequestRepository;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.IntegrationTest;
import ua.vtc.rozklad.notification.support.MutableClock;
import ua.vtc.rozklad.notification.support.Order35;

import static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.jwt;

/**
 * The coursework: the bot is switched off ({@code TELEGRAM_ENABLED=false}) although a token is set, and e-mail is
 * the only push channel. Nothing goes into the Telegram queue even for chats left in the database, binding writes are
 * refused, the teacher's order rows and the absence letters are on by default, and «unreachable» means that no
 * letter reaches the teacher.
 */
@TestPropertySource(properties = "app.telegram.enabled=false")
class MailOnlyModeIT extends IntegrationTest {

    private static final UUID CHANGE = Order35.CHANGE_4KI1;
    private static final UUID NEPYIVODA_ACCOUNT = UUID.fromString("11111111-1111-4111-8111-111111111111");
    private static final UUID KRENTSIN_ACCOUNT = UUID.fromString("22222222-2222-4222-8222-222222222222");
    private static final UUID ADMIN_ACCOUNT = UUID.fromString("33333333-3333-4333-8333-333333333333");
    private static final String NEPYIVODA = "nepyivoda@vtc.vn.ua";
    private static final String KRENTSIN = "krentsin@vtc.vn.ua";
    private static final String DISPATCHER = "dispatcher@vtc.vn.ua";
    private static final Duration SETTLE = Duration.ofMinutes(2);

    @Autowired
    private TelegramProperties telegramProperties;
    @Autowired
    private EventHandlers handlers;
    @Autowired
    private SubstitutionJobs jobs;
    @Autowired
    private SubstitutionRequestRepository requests;
    @Autowired
    private OutboundMessageRepository outbound;
    @Autowired
    private EmailMessageRepository letters;

    private ChatBinding teacherChat;

    @BeforeEach
    void people() {
        // chats left in the database from a time with the bot: they must not get anything now
        owner();
        teacherChat = teacherChat(2001, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        groupChatOf(-5001, Order35.GROUP_4KI1, "4КІ1");
        core.addMailRecipient(person(NEPYIVODA_ACCOUNT, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода Марія",
                NEPYIVODA, "TEACHER"));
        core.addMailRecipient(person(ADMIN_ACCOUNT, null, "Диспетчер", DISPATCHER, "ADMIN"));
    }

    @Test
    void aTokenAloneDoesNotStartTheBot() throws Exception {
        assertThat(telegramProperties.hasToken()).isTrue();
        assertThat(telegramProperties.enabled()).isFalse();
        mockMvc.perform(get("/api/notify/bot").with(admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.enabled").value(false))
                .andExpect(jsonPath("$.connected").value(false));
    }

    @Test
    void bindingWritesAreRefusedButReadsWork() throws Exception {
        mockMvc.perform(post("/api/notify/bindings/codes").with(admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"type\":\"ADMIN_CHAT\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("TELEGRAM_DISABLED"));
        mockMvc.perform(patch("/api/notify/bindings/" + teacherChat.getId()).with(admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"digestEnabled\":true}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("TELEGRAM_DISABLED"));
        mockMvc.perform(get("/api/notify/bindings").with(admin()))
                .andExpect(status().isOk());
        mockMvc.perform(post("/api/notify/test").with(admin()))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("TELEGRAM_DISABLED"));
    }

    @Test
    void aNoticeGoesByMailOnlyAndNobodyIsMarkedWithoutTelegram() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA));

        assertThat(outbound.count()).as("nothing waits in the Telegram queue").isZero();
        SubstitutionRequest request = requests.findById(CHANGE).orElseThrow();
        assertThat(request.isWithoutTelegram()).isFalse();
        deliverMail();
        assertThat(mail.sentTo(NEPYIVODA)).singleElement()
                .satisfies(letter -> assertThat(letter.text()).contains("«Не можу» в кабінеті")
                        .doesNotContain("Telegram"));
        // a teacher with a verified address is reachable: no warning to the dispatcher
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();
        assertThat(jobs.reportTeachersWithoutTelegram()).isZero();
        assertThat(letters.findAll()).extracting(EmailMessage::getKind)
                .doesNotContain(EmailKind.TEACHER_NO_EMAIL, EmailKind.TEACHER_UNREACHABLE);
    }

    @Test
    void theDispatchersReminderReachesTheTeacherByMail() {
        Instant firstDeadline = MutableClock.START.plus(Duration.ofMinutes(30));
        handlers.handle(request(firstDeadline));
        deliverMail();
        assertThat(mail.sentTo(NEPYIVODA)).singleElement()
                .satisfies(letter -> assertThat(letter.subject()).startsWith("Підтвердіть заміну"));

        // the deadline passed; the dispatcher clicks «Нагадати»: core starts a new round with a new deadline
        clock.advance(Duration.ofMinutes(40));
        handlers.handle(request(clock.instant().plus(Duration.ofMinutes(20))));
        deliverMail();

        assertThat(mail.sentTo(NEPYIVODA)).hasSize(2).last()
                .satisfies(letter -> assertThat(letter.subject()).startsWith("Нагадування про заміну"));
        assertThat(outbound.count()).isZero();
    }

    @Test
    void aRepeatOfTheSameRoundWritesNoSecondReminder() {
        Instant deadline = MutableClock.START.plus(Duration.ofMinutes(30));
        handlers.handle(request(deadline));
        handlers.handle(request(deadline));
        deliverMail();

        assertThat(mail.sentTo(NEPYIVODA)).singleElement()
                .satisfies(letter -> assertThat(letter.subject()).startsWith("Підтвердіть заміну"));
    }

    @Test
    void aTeacherWhomNoLetterReachesIsReportedOnceAfterTheDelay() {
        // Кренцін has an account, but no address: nobody can tell him by mail
        core.addMailRecipient(person(KRENTSIN_ACCOUNT, CoreFixtures.TEACHER_KRENTSIN, "Кренцін Михайло", null,
                "TEACHER"));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_KRENTSIN));
        assertThat(jobs.reportTeachersUnreachableByMail()).as("not before the delay").isZero();

        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isEqualTo(1);
        assertThat(jobs.reportTeachersUnreachableByMail()).as("checked once").isZero();
        mailWorker.drain();

        assertThat(mail.sentTo(DISPATCHER)).singleElement().satisfies(letter -> {
            assertThat(letter.subject()).isEqualTo("Викладач не отримає листа: Кренцін М.Д., пн, 19 жовтня");
            assertThat(letter.text()).contains("Причина: Немає e-mail").contains("2 пара: 4КІ1 · ");
        });
        assertThat(outbound.count()).isZero();
    }

    @Test
    void aReassignedRequestWaitsTheDelayAgainBeforeTheCheck() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA));
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).as("Непийвода gets letters").isZero();

        // the dispatcher gives the change to Кренцін, who has no account: not reported on the next run
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_KRENTSIN));
        assertThat(jobs.reportTeachersUnreachableByMail()).as("calm-down window").isZero();
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isEqualTo(1);
    }

    @Test
    void theOtherKindOfLetterIsCheckedAgain() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_KRENTSIN));
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isEqualTo(1);

        // the same teacher is now asked to confirm: another letter, another warning
        handlers.handle(new SubstitutionConfirmationRequested(EventEnvelope.create(Clock.systemUTC()), CHANGE,
                CoreFixtures.TEACHER_KRENTSIN, Order35.DATE, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0,
                "Комп'ютерні мережі", "Кренцін М.Д.", "6", clock.instant().plus(Duration.ofMinutes(30)),
                SubstitutionRequestMode.CONFIRM, null, null, null));
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isEqualTo(1);
        mailWorker.drain();
        assertThat(mail.sentTo(DISPATCHER)).hasSize(2);
    }

    @Test
    void aTeacherWithoutAnAccountIsReportedAndCoreDownIsRetried() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_KRENTSIN));
        clock.advance(Duration.ofMinutes(3));
        core.setMailRecipientsUnavailable(true);
        assertThat(jobs.reportTeachersUnreachableByMail()).as("unknown: nothing marked").isZero();

        core.setMailRecipientsUnavailable(false);
        assertThat(jobs.reportTeachersUnreachableByMail()).isEqualTo(1);
        mailWorker.drain();
        assertThat(mail.sentTo(DISPATCHER)).singleElement()
                .satisfies(letter -> assertThat(letter.text()).contains("Причина: Немає облікового запису"));
    }

    @Test
    void anOrderReachesTheTeachersByMailByDefaultAndNoChat() {
        core.addMailRecipient(person(KRENTSIN_ACCOUNT, CoreFixtures.TEACHER_KRENTSIN, "Кренцін Михайло", KRENTSIN,
                "TEACHER"));
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));
        mailWorker.drain();

        assertThat(outbound.count()).as("no group, teacher or admin chat").isZero();
        assertThat(mail.sentTo(KRENTSIN)).singleElement().satisfies(letter -> assertThat(letter.subject())
                .isEqualTo("Розпорядження №35 на 19 жовтня: ваші зміни"));
    }

    @Test
    void absencesReachTheDispatchersByDefault() {
        handlers.handle(new AbsenceReported(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.", Order35.DATE, Order35.DATE, null, AbsenceSource.WEB));
        mailWorker.drain();

        assertThat(mail.sentTo(DISPATCHER)).singleElement()
                .satisfies(letter -> assertThat(letter.subject()).startsWith("Відсутність: Кренцін М.Д."));
        assertThat(outbound.count()).isZero();

        // a withdrawn absence reaches them the same way
        handlers.handle(new AbsenceCancelled(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.", Order35.DATE, Order35.DATE, null, AbsenceSource.WEB));
        mailWorker.drain();

        assertThat(mail.sentTo(DISPATCHER)).extracting(OutgoingMail::subject)
                .contains("Відсутність скасовано: Кренцін М.Д., понеділок, 19 жовтня");
        assertThat(outbound.count()).isZero();
    }

    @Test
    void settingsListTheMailKindsOfTheCoursework() throws Exception {
        mockMvc.perform(get("/api/notify/email/me").with(as(ADMIN_ACCOUNT, "ADMIN")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.kinds[*].kind").value(containsInAnyOrder("GENERATION_FINISHED",
                        "SUBSTITUTION_DECLINED", "SUBSTITUTION_OBJECTION", "REQUEST_OVERDUE", "ABSENCE_REPORTED",
                        "ABSENCE_CANCELLED", "TEACHER_NO_EMAIL")))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'ABSENCE_REPORTED')].enabled").value(hasItem(true)))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'ABSENCE_REPORTED')].defaultEnabled").value(hasItem(true)));
        mockMvc.perform(get("/api/notify/email/me").with(as(NEPYIVODA_ACCOUNT, "TEACHER")))
                .andExpect(jsonPath("$.kinds[*].kind").value(containsInAnyOrder("SUBSTITUTION_NOTICE",
                        "SUBSTITUTION_REQUEST", "SUBSTITUTION_CHANGED", "SUBSTITUTION_CANCELLED",
                        "SUBSTITUTION_REMINDER", "ORDER_TEACHER")))
                .andExpect(jsonPath("$.kinds[?(@.kind == 'ORDER_TEACHER')].enabled").value(hasItem(true)));
        // a Telegram kind cannot be saved without the bot
        mockMvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put("/api/notify/email/me")
                        .with(as(ADMIN_ACCOUNT, "ADMIN")).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"enabled\":true,\"kinds\":{\"TEACHER_UNREACHABLE\":true}}"))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("email-kind-not-allowed"));
    }

    private void deliverMail() {
        mailWorker.drain();
        clock.advance(SETTLE);
        mailWorker.drain();
    }

    private static JwtRequestPostProcessor as(UUID account, String role) {
        return jwt().jwt(token -> token.subject(account.toString())
                        .tokenValue("token-" + account)
                        .claim("roles", List.of(role))
                        .claim("preferred_username", "user"))
                .authorities(TokenRoles::authorities);
    }

    private static MailRecipient person(UUID account, UUID teacher, String name, String email, String role) {
        return new MailRecipient(account, teacher, name, null, email, false, List.of(role), true, false, false);
    }

    private static SubstitutionConfirmationRequested request(Instant deadline) {
        return new SubstitutionConfirmationRequested(EventEnvelope.create(Clock.systemUTC()), CHANGE,
                CoreFixtures.TEACHER_NEPYIVODA, Order35.DATE, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0,
                "Комп'ютерні мережі", "Кренцін М.Д.", "6", deadline, SubstitutionRequestMode.CONFIRM, null, null,
                null);
    }

    private static SubstitutionConfirmationRequested notice(UUID changeId, UUID teacherId) {
        return new SubstitutionConfirmationRequested(EventEnvelope.create(Clock.systemUTC()), changeId, teacherId,
                Order35.DATE, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0, "Комп'ютерні мережі",
                "Кренцін М.Д.", "6", null, SubstitutionRequestMode.NOTIFY, null, null, null);
    }
}
