package ua.vtc.rozklad.notification.email;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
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
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.contracts.SubstitutionRequestMode;
import ua.vtc.rozklad.contracts.events.AbsenceCancelled;
import ua.vtc.rozklad.contracts.events.AbsenceReported;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.contracts.events.OrderPublished;
import ua.vtc.rozklad.contracts.events.SubstitutionConfirmationRequested;
import ua.vtc.rozklad.contracts.events.SubstitutionStatusChanged;
import ua.vtc.rozklad.contracts.events.SubstitutionTeacherReplied;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.config.TelegramProperties;
import ua.vtc.rozklad.notification.config.TokenRoles;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.core.CoreDtos.PublicTeacher;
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
    private static final LocalDate TOMORROW = Order35.DATE.plusDays(1);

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
    @Autowired
    private EmailNoticeRepository intents;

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

    /** A chat linked while the bot was on: the binding goes, and nobody tries to tell the chat. */
    @Test
    void aRevokedAccessUnlinksTheOldChatWithoutTelegram() {
        bindings.unlinkFormerTeacher(teacherChat.getTeacherId());

        assertThat(teacherMenu.awaitIdle(Duration.ofSeconds(10))).isTrue();
        assertThat(bindings.teacherChat(teacherChat.getTeacherId())).isEmpty();
        assertThat(telegram.calls()).isEmpty();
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
        assertThat(letterIntents()).as("he has his letter: no second one").containsExactly(
                EmailKind.SUBSTITUTION_NOTICE);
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
    void theWarningAboutOneAdditionalPairCallsItByItsName() {
        handlers.handle(new SubstitutionConfirmationRequested(EventEnvelope.create(Clock.systemUTC()), CHANGE,
                CoreFixtures.TEACHER_KRENTSIN, Order35.DATE, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0,
                "Комп'ютерні мережі", null, "6", null, SubstitutionRequestMode.NOTIFY, ChangeKind.ADDITIONAL, null,
                null));
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isEqualTo(1);
        mailWorker.drain();

        assertThat(mail.sentTo(DISPATCHER)).singleElement().satisfies(letter -> assertThat(letter.text())
                .contains("не\u00A0дізнається про додаткову пару з листа"));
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

    /** Changes of a date are decided one after another: the dispatcher gets a list of whom to phone, not a letter each. */
    @Test
    void teachersOfALaterDateShareALetterOnceTheDispatcherPauses() {
        UUID tkach = UUID.randomUUID();
        core.addTeacher(new PublicTeacher(tkach, "Ткач Ж.М.", "Ткач"));
        handlers.handle(notice(UUID.randomUUID(), CoreFixtures.TEACHER_KRENTSIN, TOMORROW, 3));
        clock.advance(Duration.ofSeconds(90));
        handlers.handle(notice(UUID.randomUUID(), tkach, TOMORROW, 1));
        clock.advance(Duration.ofSeconds(60));
        assertThat(jobs.reportTeachersUnreachableByMail()).as("the date is still being decided").isZero();

        clock.advance(Duration.ofMinutes(2));
        assertThat(jobs.reportTeachersUnreachableByMail()).isEqualTo(1);
        assertThat(jobs.reportTeachersUnreachableByMail()).as("checked once").isZero();
        mailWorker.drain();
        assertThat(mail.sentTo(DISPATCHER)).singleElement().satisfies(letter -> {
            assertThat(letter.subject())
                    .isEqualTo("Викладачі не отримають листів: Ткач Ж.М., Кренцін М.Д., вт, 20 жовтня");
            assertThat(letter.text()).containsSubsequence("Причина: Немає облікового запису",
                    "• Ткач\u00A0Ж.М.: 1 пара · 4КІ1", "• Кренцін\u00A0М.Д.: 3 пара · 4КІ1");
        });
    }

    @Test
    void aLetterAboutALaterDateWaitsForTheRestTenMinutesAtMost() {
        for (int minute = 0; minute < 12; minute++) {
            handlers.handle(notice(UUID.randomUUID(), CoreFixtures.TEACHER_KRENTSIN, TOMORROW, 1 + minute % 8));
            assertThat(jobs.reportTeachersUnreachableByMail()).as("minute %d", minute).isZero();
            clock.advance(Duration.ofMinutes(1));
        }
        assertThat(jobs.reportTeachersUnreachableByMail()).as("the first change has waited long enough").isEqualTo(1);
    }

    @Test
    void aLessonOfTodayIsReportedWithoutWaitingForTheRest() {
        handlers.handle(notice(UUID.randomUUID(), CoreFixtures.TEACHER_KRENTSIN, Order35.DATE, 4));
        clock.advance(Duration.ofSeconds(90));
        handlers.handle(notice(UUID.randomUUID(), CoreFixtures.TEACHER_KRENTSIN, Order35.DATE, 5));
        clock.advance(Duration.ofSeconds(60));
        assertThat(jobs.reportTeachersUnreachableByMail()).isEqualTo(1);

        // the second one is news too: the dispatcher has phoned about the first lesson only
        clock.advance(Duration.ofMinutes(2));
        assertThat(jobs.reportTeachersUnreachableByMail()).isEqualTo(1);
        mailWorker.drain();
        assertThat(mail.sentTo(DISPATCHER)).hasSize(2).last()
                .satisfies(letter -> assertThat(letter.text()).contains("5 пара: 4КІ1").doesNotContain("4 пара"));
    }

    /** The decision card asks this, so it says to phone a teacher who gets no letter. */
    @Test
    void theOfficeAsksWhetherLettersReachATeacher() throws Exception {
        mockMvc.perform(put("/api/notify/email/me").with(as(NEPYIVODA_ACCOUNT, "TEACHER"))
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"enabled\":true,\"kinds\":{\"SUBSTITUTION_REQUEST\":false}}"))
                .andExpect(status().isOk());
        String both = "/api/notify/email/reach?teacherId=" + CoreFixtures.TEACHER_NEPYIVODA + "&teacherId="
                + CoreFixtures.TEACHER_KRENTSIN;
        mockMvc.perform(get(both).with(as(ADMIN_ACCOUNT, "DISPATCHER")))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(2))
                .andExpect(jsonPath("$[0].teacherId").value(CoreFixtures.TEACHER_NEPYIVODA.toString()))
                .andExpect(jsonPath("$[0].reached").value(true))
                .andExpect(jsonPath("$[0].obstacle").value(nullValue()))
                .andExpect(jsonPath("$[1].reached").value(false))
                .andExpect(jsonPath("$[1].obstacle").value("NO_ACCOUNT"));
        mockMvc.perform(get(both + "&mode=CONFIRM").with(admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].reached").value(false))
                .andExpect(jsonPath("$[0].obstacle").value("OPTED_OUT"));

        mockMvc.perform(get(both).with(as(NEPYIVODA_ACCOUNT, "TEACHER"))).andExpect(status().isForbidden());
        mockMvc.perform(get(both)).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/notify/email/reach").with(as(ADMIN_ACCOUNT, "DISPATCHER"))).andExpect(status().isBadRequest());
        core.setMailRecipientsUnavailable(true);
        mockMvc.perform(get("/api/notify/email/reach?teacherId=" + UUID.randomUUID()).with(as(ADMIN_ACCOUNT, "DISPATCHER")))
                .andExpect(status().isServiceUnavailable());
    }

    /** The card had asked core before the address was there: the answer of that moment must not hide the address. */
    @Test
    void anAddressAddedAfterTheCardAskedCountsAtOnce() throws Exception {
        core.addMailRecipient(krentsin(null));
        String reach = "/api/notify/email/reach?teacherId=" + CoreFixtures.TEACHER_KRENTSIN;
        mockMvc.perform(get(reach).with(admin())).andExpect(jsonPath("$[0].obstacle").value("NO_ADDRESS"));

        core.changeMailRecipient(krentsin(KRENTSIN));
        mockMvc.perform(get(reach).with(admin())).andExpect(jsonPath("$[0].reached").value(true));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_KRENTSIN));
        deliverMail();

        assertThat(mail.sentTo(KRENTSIN)).hasSize(1);
    }

    /** The notice found no address, and by the check there is one: neither he nor the dispatcher would hear of it. */
    @Test
    void aNoticeThatFoundNoAddressIsWrittenAgainOnceThereIsOne() {
        core.addMailRecipient(krentsin(null));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_KRENTSIN));
        mailWorker.drain();
        clock.advance(Duration.ofMinutes(1));
        core.changeMailRecipient(krentsin(KRENTSIN));

        clock.advance(Duration.ofMinutes(2));
        assertThat(jobs.reportTeachersUnreachableByMail()).as("he is reachable: no warning").isZero();
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();
        deliverMail();
        clock.advance(Duration.ofMinutes(5));
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();
        deliverMail();

        assertThat(mail.sentTo(KRENTSIN)).singleElement().satisfies(letter -> assertThat(letter.text())
                .contains("2 пара").contains("«Не можу» в кабінеті"));
        assertThat(mail.sentTo(DISPATCHER)).isEmpty();
    }

    /** The room changed before the check: «Заміну змінено» is nothing to him, the late notice says the new room. */
    @Test
    void aMissedNoticeIsWrittenAgainWithTheDetailsOfNow() {
        core.addMailRecipient(krentsin(null));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_KRENTSIN));
        mailWorker.drain();
        core.changeMailRecipient(krentsin(KRENTSIN));
        clock.advance(Duration.ofMinutes(1));
        handlers.handle(new SubstitutionConfirmationRequested(EventEnvelope.create(Clock.systemUTC()), CHANGE,
                CoreFixtures.TEACHER_KRENTSIN, Order35.DATE, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0,
                "Комп'ютерні мережі", "Кренцін М.Д.", "214", null, SubstitutionRequestMode.NOTIFY, null, null, null));
        mailWorker.drain();
        assertThat(letters.findAll()).as("he never read of it, so nothing changed for him").isEmpty();
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();
        deliverMail();

        assertThat(mail.sentTo(KRENTSIN)).singleElement().satisfies(letter -> {
            assertThat(letter.subject()).doesNotContain("змінено");
            assertThat(letter.text()).contains("214");
        });
    }

    /** Two changes of a later date: the check waits for the dispatcher to finish, and then each has its letter. */
    @Test
    void missedNoticesOfADateStillBeingDecidedAreWrittenAfterIt() {
        core.addMailRecipient(krentsin(null));
        handlers.handle(notice(UUID.randomUUID(), CoreFixtures.TEACHER_KRENTSIN, TOMORROW, 2));
        handlers.handle(notice(UUID.randomUUID(), CoreFixtures.TEACHER_KRENTSIN, TOMORROW, 3));
        mailWorker.drain();
        core.changeMailRecipient(krentsin(KRENTSIN));
        clock.advance(Duration.ofSeconds(90));
        handlers.handle(notice(UUID.randomUUID(), CoreFixtures.TEACHER_NEPYIVODA, TOMORROW, 4));
        clock.advance(Duration.ofSeconds(60));
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();
        deliverMail();
        assertThat(mail.sentTo(KRENTSIN)).as("the date is still being decided").isEmpty();

        clock.advance(Duration.ofMinutes(1));
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();
        deliverMail();
        assertThat(mail.sentTo(KRENTSIN)).hasSize(2);
        assertThat(mail.sentTo(DISPATCHER)).isEmpty();
    }

    /** The late notice settles like any other: a change cancelled meanwhile sends nothing at all. */
    @Test
    void aLateNoticeOfAChangeCancelledMeanwhileIsNotSent() {
        core.changeMailRecipient(person(NEPYIVODA_ACCOUNT, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода Марія", null,
                "TEACHER"));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA));
        mailWorker.drain();
        core.changeMailRecipient(person(NEPYIVODA_ACCOUNT, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода Марія",
                NEPYIVODA, "TEACHER"));
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();
        mailWorker.drain();
        assertThat(letters.findAll()).hasSize(1);
        handlers.handle(statusChanged(ChangeStatus.CANCELLED));
        deliverMail();

        assertThat(mail.sentTo(NEPYIVODA)).isEmpty();
    }

    @Test
    void aRequestThatFoundNoAddressIsWrittenAgainAsARequest() {
        core.changeMailRecipient(person(NEPYIVODA_ACCOUNT, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода Марія", null,
                "TEACHER"));
        handlers.handle(request(clock.instant().plus(Duration.ofMinutes(30))));
        mailWorker.drain();
        core.changeMailRecipient(person(NEPYIVODA_ACCOUNT, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода Марія",
                NEPYIVODA, "TEACHER"));
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();
        deliverMail();

        assertThat(mail.sentTo(NEPYIVODA)).singleElement()
                .satisfies(letter -> assertThat(letter.subject()).startsWith("Підтвердіть заміну"));
    }

    /** The dispatcher clicked «Нагадати» after adding the address: the reminder has told him already. */
    @Test
    void aReminderThatReachedHimNeedsNoSecondRequest() {
        core.changeMailRecipient(person(NEPYIVODA_ACCOUNT, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода Марія", null,
                "TEACHER"));
        handlers.handle(request(clock.instant().plus(Duration.ofMinutes(30))));
        mailWorker.drain();
        core.changeMailRecipient(person(NEPYIVODA_ACCOUNT, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода Марія",
                NEPYIVODA, "TEACHER"));
        clock.advance(Duration.ofMinutes(1));
        handlers.handle(request(clock.instant().plus(Duration.ofMinutes(30))));
        mailWorker.drain();
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();
        deliverMail();

        assertThat(mail.sentTo(NEPYIVODA)).singleElement()
                .satisfies(letter -> assertThat(letter.subject()).startsWith("Нагадування про заміну"));
    }

    /** core was down when the notice was expanded: it waits for its own retry, a second letter would be too many. */
    @Test
    void aNoticeStillWaitingForItsRetryIsNotWrittenAgain() {
        core.setMailRecipientsUnavailable(true);
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA));
        mailWorker.drain();
        core.setMailRecipientsUnavailable(false);
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();
        assertThat(letterIntents()).containsExactly(EmailKind.SUBSTITUTION_NOTICE);
        clock.advance(Duration.ofMinutes(10));
        deliverMail();

        assertThat(mail.sentTo(NEPYIVODA)).hasSize(1);
    }

    /** core was down until the notice became too old to retry: the first check after that writes it anew. */
    @Test
    void aNoticeGivenUpDuringALongOutageIsWrittenAgain() {
        core.setMailRecipientsUnavailable(true);
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, TOMORROW, 2));
        mailWorker.drain();
        clock.advance(Duration.ofHours(13));
        mailWorker.drain();
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();

        core.setMailRecipientsUnavailable(false);
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();
        deliverMail();
        assertThat(mail.sentTo(NEPYIVODA)).hasSize(1);
    }

    /** He had a letter and its cancellation; the change came back to him when he had no address. */
    @Test
    void aChangeThatCameBackIsWrittenAgainAlthoughTheFirstRoundHadLetters() {
        core.addMailRecipient(krentsin(KRENTSIN));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_KRENTSIN));
        deliverMail();
        clock.advance(Duration.ofMinutes(1));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA));
        deliverMail();
        assertThat(mail.sentTo(KRENTSIN)).hasSize(2);

        core.changeMailRecipient(krentsin(null));
        clock.advance(Duration.ofMinutes(1));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_KRENTSIN));
        mailWorker.drain();
        core.changeMailRecipient(krentsin(KRENTSIN));
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();
        deliverMail();

        assertThat(mail.sentTo(KRENTSIN)).hasSize(3);
    }

    /** The dispatcher enters this morning's change for the record: there is nobody to phone about it any more. */
    @Test
    void aLessonOfTodayThatIsOverIsNotReported() {
        clock.advance(Duration.ofHours(3)); // 11:00, the pair ended at 10:40
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_KRENTSIN));
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();
        assertThat(letterIntents()).isEmpty();

        // a pair of tomorrow with the same teacher is still worth a word
        handlers.handle(notice(UUID.randomUUID(), CoreFixtures.TEACHER_KRENTSIN, TOMORROW, 2));
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isEqualTo(1);
    }

    /** The address came in time for the check, but the lesson ended meanwhile: no late letter either. */
    @Test
    void aMissedNoticeOfALessonThatIsOverIsNotWrittenAgain() {
        clock.advance(Duration.ofMinutes(159)); // 10:39
        core.addMailRecipient(krentsin(null));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_KRENTSIN));
        mailWorker.drain();
        core.changeMailRecipient(krentsin(KRENTSIN));
        clock.advance(Duration.ofMinutes(3));
        assertThat(jobs.reportTeachersUnreachableByMail()).isZero();

        assertThat(letterIntents()).containsExactly(EmailKind.SUBSTITUTION_NOTICE);
    }

    /** REL-M3: the address looked fine, but the server refused it: without the bot nobody else would tell him. */
    @Test
    void aLetterThatFinallyFailedIsReportedToTheDispatcherOnce() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA));
        mail.failNext(MailTransportException.permanentFailure("Сервер відхилив адресата: 550 5.1.1 User unknown"));
        deliverMail();
        assertThat(mail.sentTo(NEPYIVODA)).isEmpty();
        assertThat(mail.sentTo(DISPATCHER)).singleElement().satisfies(letter -> {
            assertThat(letter.subject()).startsWith("Викладач не отримає листа: ").endsWith("пн, 19 жовтня");
            assertThat(letter.text()).contains("Причина: Лист не вдалося доставити")
                    .contains("2 пара: 4КІ1 · Комп'ютерні мережі")
                    .contains("Повідомте викладача самі");
        });

        // the next letter of the same change fails too: he is told already
        clock.advance(Duration.ofMinutes(1));
        handlers.handle(statusChanged(ChangeStatus.APPLIED));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA));
        mail.failNext(MailTransportException.permanentFailure("Сервер відхилив адресата: 550 5.1.1 User unknown"));
        deliverMail();
        assertThat(mail.sentTo(DISPATCHER)).hasSize(1);
    }

    @Test
    void oneAccountThatGetsTheLetterIsEnough() {
        core.addMailRecipient(person(KRENTSIN_ACCOUNT, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода Марія",
                "second@vtc.vn.ua", "TEACHER"));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA));
        mail.failNext(MailTransportException.permanentFailure("Сервер відхилив адресата: 550 5.1.1 User unknown"));
        deliverMail();
        assertThat(mail.sent()).hasSize(1);
        assertThat(mail.sentTo(DISPATCHER)).isEmpty();
    }

    /** Three letters wait for 13 h; only the one about a change that still waits is worth a warning. */
    @Test
    void aFailedLetterAboutAChangeThatNoLongerWaitsWarnsNobody() {
        UUID answered = UUID.randomUUID();
        handlers.handle(notice(answered, Order35.DATE.plusDays(1), 2));
        handlers.handle(notice(UUID.randomUUID(), Order35.DATE, 3));
        handlers.handle(notice(UUID.randomUUID(), Order35.DATE.plusDays(1), 4));
        mailWorker.drain();
        handlers.handle(new SubstitutionTeacherReplied(EventEnvelope.create(Clock.systemUTC()), answered,
                CoreFixtures.TEACHER_NEPYIVODA, ConfirmationDecision.CONFIRM, ChangeStatus.CONFIRMED,
                Order35.DATE.plusDays(1), 2, "4КІ1"));
        clock.advance(Duration.ofHours(13));
        mailWorker.drain();

        assertThat(letters.findAll()).filteredOn(letter -> letter.getKind() == EmailKind.SUBSTITUTION_NOTICE)
                .hasSize(3).allSatisfy(letter -> {
                    boolean waits = !answered.equals(letter.getCorrelationId());
                    assertThat(letter.getStatus())
                            .isEqualTo(waits ? EmailMessageStatus.FAILED : EmailMessageStatus.NOT_NEEDED);
                    assertThat(letter.getLastError()).startsWith(waits ? "Застаріле" : "Неактуальне");
                });
        assertThat(mail.sentTo(DISPATCHER)).singleElement()
                .satisfies(letter -> assertThat(letter.text()).contains("4 пара: 4КІ1"));
    }

    /** The reminder replaced the request that had not left and was refused: he has heard nothing of the change. */
    @Test
    void anUndeliveredReminderIsReportedWhenTheRequestNeverLeft() {
        handlers.handle(request(clock.instant().plus(Duration.ofMinutes(20))));
        mailWorker.drain();
        clock.advance(Duration.ofSeconds(1));
        handlers.handle(request(clock.instant().plus(Duration.ofMinutes(40))));
        mail.failNext(MailTransportException.permanentFailure("Сервер відхилив адресата: 550 5.1.1 User unknown"));
        deliverMail();
        assertThat(mail.sentTo(DISPATCHER)).singleElement().satisfies(letter -> assertThat(letter.text())
                .contains("отримає запиту на заміну").contains("Причина: Лист не вдалося доставити"));
    }

    @Test
    void anUndeliveredReminderOfARequestThatArrivedIsNotReported() {
        handlers.handle(request(clock.instant().plus(Duration.ofMinutes(20))));
        deliverMail();
        assertThat(mail.sentTo(NEPYIVODA)).hasSize(1);
        handlers.handle(request(clock.instant().plus(Duration.ofMinutes(40))));
        mail.failNext(MailTransportException.permanentFailure("Сервер відхилив адресата: 550 5.1.1 User unknown"));
        deliverMail();
        assertThat(letters.findAll()).extracting(EmailMessage::getKind)
                .containsExactlyInAnyOrder(EmailKind.SUBSTITUTION_REQUEST, EmailKind.SUBSTITUTION_REMINDER);
    }

    @Test
    void anOrderReachesTheTeachersByMailByDefaultAndNoChat() {
        core.addMailRecipient(person(KRENTSIN_ACCOUNT, CoreFixtures.TEACHER_KRENTSIN, "Кренцін Михайло", KRENTSIN,
                "TEACHER"));
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));
        int letterIntents = letterIntents().size();
        mailWorker.drain();

        assertThat(core.mailRecipientCalls()).as("one question to core per teacher of the order")
                .isEqualTo(letterIntents);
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

    private List<EmailKind> letterIntents() {
        return intents.findAll().stream().map(EmailNotice::getKind).toList();
    }

    private static MailRecipient krentsin(String email) {
        return person(KRENTSIN_ACCOUNT, CoreFixtures.TEACHER_KRENTSIN, "Кренцін Михайло", email, "TEACHER");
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

    private static SubstitutionStatusChanged statusChanged(ChangeStatus status) {
        return new SubstitutionStatusChanged(EventEnvelope.create(Clock.systemUTC()), CHANGE, status,
                CoreFixtures.TEACHER_NEPYIVODA, Order35.DATE, "4КІ1");
    }

    private static SubstitutionConfirmationRequested request(Instant deadline) {
        return new SubstitutionConfirmationRequested(EventEnvelope.create(Clock.systemUTC()), CHANGE,
                CoreFixtures.TEACHER_NEPYIVODA, Order35.DATE, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0,
                "Комп'ютерні мережі", "Кренцін М.Д.", "6", deadline, SubstitutionRequestMode.CONFIRM, null, null,
                null);
    }

    /** To Непийвода about {@code pair} of {@code date}. */
    private static SubstitutionConfirmationRequested notice(UUID changeId, LocalDate date, int pair) {
        return new SubstitutionConfirmationRequested(EventEnvelope.create(Clock.systemUTC()), changeId,
                CoreFixtures.TEACHER_NEPYIVODA, date, pair, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0,
                "Комп'ютерні мережі", "Кренцін М.Д.", "6", null, SubstitutionRequestMode.NOTIFY, null, null, null);
    }

    private static SubstitutionConfirmationRequested notice(UUID changeId, UUID teacherId) {
        return notice(changeId, teacherId, Order35.DATE, 2);
    }

    private static SubstitutionConfirmationRequested notice(UUID changeId, UUID teacherId, LocalDate date, int pair) {
        return new SubstitutionConfirmationRequested(EventEnvelope.create(Clock.systemUTC()), changeId, teacherId,
                date, pair, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0, "Комп'ютерні мережі",
                "Кренцін М.Д.", "6", null, SubstitutionRequestMode.NOTIFY, null, null, null);
    }
}
