package ua.vtc.rozklad.notification.email;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.data.redis.core.StringRedisTemplate;
import ua.vtc.rozklad.contracts.AbsenceSource;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.ConfirmationDecision;
import ua.vtc.rozklad.contracts.GenerationStatus;
import ua.vtc.rozklad.contracts.GenerationStopReason;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.contracts.SubstitutionRequestMode;
import ua.vtc.rozklad.contracts.events.AbsenceCancelled;
import ua.vtc.rozklad.contracts.events.AbsenceReported;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.contracts.events.GenerationCompleted;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.contracts.events.OrderPublished;
import ua.vtc.rozklad.contracts.events.SubstitutionConfirmationRequested;
import ua.vtc.rozklad.contracts.events.SubstitutionDetailsChanged;
import ua.vtc.rozklad.contracts.events.SubstitutionStatusChanged;
import ua.vtc.rozklad.contracts.events.SubstitutionTeacherReplied;
import ua.vtc.rozklad.notification.binding.BindingTarget;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.events.EventHandlers;
import ua.vtc.rozklad.notification.substitution.SubstitutionJobs;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.FakeTelegramClient.Sent;
import ua.vtc.rozklad.notification.support.IntegrationTest;
import ua.vtc.rozklad.notification.support.Order35;

/**
 * Every e-mail hook end to end: event → intent in the event's transaction → recipients from core → letter in
 * {@code FakeMailTransport}; settle delay and replacement, relevance, settings, unverified addresses, core and SMTP
 * failures, idempotency — with Telegram working as before next to it.
 */
@ExtendWith(OutputCaptureExtension.class)
class EmailFlowIT extends IntegrationTest {

    private static final long TEACHER_CHAT = 2001;
    private static final UUID CHANGE = Order35.CHANGE_4KI1;
    private static final UUID NEPYIVODA_ACCOUNT = UUID.fromString("11111111-1111-4111-8111-111111111111");
    private static final UUID KRENTSIN_ACCOUNT = UUID.fromString("22222222-2222-4222-8222-222222222222");
    private static final UUID ADMIN_ACCOUNT = UUID.fromString("33333333-3333-4333-8333-333333333333");
    private static final UUID SECOND_ADMIN = UUID.fromString("44444444-4444-4444-8444-444444444444");
    private static final String NEPYIVODA = "nepyivoda@vtc.vn.ua";
    private static final String KRENTSIN = "krentsin@vtc.vn.ua";
    private static final String DISPATCHER = "dispatcher@vtc.vn.ua";
    private static final Duration SETTLE = Duration.ofMinutes(2);
    private static final String DISCIPLINE = "Надійність, діагностика та експлуатація комп'ютерних систем і мереж";

    @Autowired
    private EventHandlers handlers;
    @Autowired
    private SubstitutionJobs jobs;
    @Autowired
    private EmailMessageRepository letters;
    @Autowired
    private EmailNoticeRepository intents;
    @Autowired
    private EmailPreferences preferences;
    @Autowired
    private MailChannel channel;
    @Autowired
    private StringRedisTemplate redis;

    @BeforeEach
    void people() {
        owner();
        teacherChat(TEACHER_CHAT, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        core.addMailRecipient(person(NEPYIVODA_ACCOUNT, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода Марія Василівна",
                NEPYIVODA, false, "TEACHER"));
        core.addMailRecipient(person(KRENTSIN_ACCOUNT, CoreFixtures.TEACHER_KRENTSIN, "Кренцін Михайло",
                KRENTSIN, true, "TEACHER"));
        core.addMailRecipient(person(ADMIN_ACCOUNT, null, "Диспетчер", DISPATCHER, false, "ADMIN"));
    }

    @Test
    void aNoticeReachesTheTeacherByMailAfterTheSettleDelayAndTelegramAsBefore() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        worker.drain();
        assertThat(telegram.lastSentTo(TEACHER_CHAT).text()).startsWith("📌 <b>Вам поставили заміну</b>");

        mailWorker.drain();
        assertThat(mail.sent()).as("waits for the settle delay").isEmpty();
        assertThat(letters.findAll()).singleElement().returns(EmailMessageStatus.QUEUED, EmailMessage::getStatus);

        clock.advance(SETTLE);
        mailWorker.drain();
        OutgoingMail letter = single(NEPYIVODA);
        assertThat(letter.subject()).isEqualTo("Вам поставили заміну: пн, 19 жовтня, 2 пара, 4КІ1");
        assertThat(letter.toName()).isEqualTo("Непийвода Марія Василівна");
        assertThat(letter.text()).startsWith("Вам поставили заміну\n\n"
                        + "2 пара · 09:40–10:40\nПонеділок, 19 жовтня\nГрупа: 4КІ1\nАудиторія: 6\nДисципліна: "
                        + DISCIPLINE + "\nЗамість: Кренцін\u00A0М.Д.\n\n")
                .contains("Переглянути заміну: http://localhost:5180/me?change=" + CHANGE)
                .doesNotContain("Добрий день");
        assertThat(letter.html()).contains("src=\"cid:" + MailTemplates.LOGO_CID + "\"");
        assertThat(letter.threadId()).isEqualTo("change-" + CHANGE + "@rozklad.local");
        assertThat(letter.messageId()).endsWith("@rozklad.local");
        assertThat(letter.unsubscribeUrl()).isEqualTo("http://localhost:5180/me/notifications");
        assertThat(letters.findAll()).singleElement().returns(EmailMessageStatus.SENT, EmailMessage::getStatus);
        assertThat(core.mailRecipientCallsInTransaction()).as("core is never asked under a row lock").isZero();
    }

    @Test
    void aTeacherWithoutTelegramGetsTheRequestByMail() {
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_KRENTSIN, Instant.parse("2026-10-19T07:00:00Z")));
        worker.drain();
        assertThat(telegram.sentTo(TEACHER_CHAT)).isEmpty();

        deliverMail();
        assertThat(single(KRENTSIN).subject()).isEqualTo("Підтвердіть заміну до 10:00 — пн, 19 жовтня, 2 пара, 4КІ1");
        assertThat(single(KRENTSIN).text()).contains("Відповісти до: пн, 19 жовтня, 10:00");
    }

    @Test
    void aQuickRoomChangeGivesOneLetterWithTheFinalRoom() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        mailWorker.drain();
        clock.advance(Duration.ofMinutes(1));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214"));
        deliverMail();

        OutgoingMail letter = single(NEPYIVODA);
        assertThat(letter.subject()).startsWith("Вам поставили заміну:");
        assertThat(letter.text()).contains("Аудиторія: 214").doesNotContain("Аудиторія: 6");
        assertThat(letters.findAll()).extracting(EmailMessage::getStatus)
                .containsExactlyInAnyOrder(EmailMessageStatus.SUPERSEDED, EmailMessageStatus.SENT);
    }

    @Test
    void aNoticeCancelledWithinTheDelaySendsNothing() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        mailWorker.drain();
        handlers.handle(statusChanged(CHANGE, ChangeStatus.CANCELLED, CoreFixtures.TEACHER_NEPYIVODA));
        deliverMail();

        assertThat(mail.sent()).isEmpty();
        assertThat(letters.findAll()).singleElement()
                .returns(EmailMessageStatus.SUPERSEDED, EmailMessage::getStatus);
    }

    @Test
    void afterTheNoticeWentOutAChangeAndTheCancellationFollow() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214"));
        deliverMail();
        handlers.handle(statusChanged(CHANGE, ChangeStatus.CANCELLED, CoreFixtures.TEACHER_NEPYIVODA));
        deliverMail();

        assertThat(mail.sentTo(NEPYIVODA)).extracting(OutgoingMail::subject).containsExactly(
                "Вам поставили заміну: пн, 19 жовтня, 2 пара, 4КІ1",
                "Заміну змінено: пн, 19 жовтня, 2 пара, 4КІ1",
                "Заміну скасовано: пн, 19 жовтня, 2 пара, 4КІ1");
        assertThat(mail.sentTo(NEPYIVODA).get(1).text()).startsWith("Нова аудиторія: 214 (була 6)\n")
                .contains(MailTexts.NOTICE_HINT);
        assertThat(mail.sentTo(NEPYIVODA).get(2).text()).contains("(більше не актуально)");
        // a pure repeat of the notice writes nothing new
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214"));
        deliverMail();
        assertThat(mail.sentTo(NEPYIVODA)).hasSize(3);
    }

    /** «Не можу» settled it for the teacher: «Заміну скасовано» would be no news (Telegram is silent too). */
    @Test
    void aCancellationIsNotMailedToTheTeacherWhoRefused() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();
        handlers.handle(statusChanged(CHANGE, ChangeStatus.DECLINED, CoreFixtures.TEACHER_NEPYIVODA));
        handlers.handle(statusChanged(CHANGE, ChangeStatus.CANCELLED, CoreFixtures.TEACHER_NEPYIVODA));
        deliverMail();
        assertThat(single(NEPYIVODA).subject()).startsWith("Вам поставили заміну:");
    }

    @Test
    void aNoticeAnsweredInTelegramDuringTheDelayIsNotSent() {
        core.answerAsNotice(ChangeStatus.CONFIRMED);
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        worker.drain();
        Sent notice = telegram.lastSentTo(TEACHER_CHAT);
        press(TEACHER_CHAT, notice.messageId(), notice.callbackOf("👍 Добре").orElseThrow());

        deliverMail();
        assertThat(mail.sent()).isEmpty();
        assertThat(letters.findAll()).as("nobody misses anything: not a failure").singleElement()
                .returns(EmailMessageStatus.NOT_NEEDED, EmailMessage::getStatus)
                .returns("Неактуальне: заміна вже не чекає відповіді.", EmailMessage::getLastError);
    }

    /** The teacher never heard of the change by mail, so the dispatcher sees it among the letters that did not go. */
    @Test
    void aLetterTooLateForTheLessonStaysAFailure() {
        clock.set(Instant.parse("2026-10-19T07:39:00Z")); // 10:39, the second pair ends at 10:40
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();

        assertThat(mail.sent()).isEmpty();
        assertThat(letters.findAll()).singleElement()
                .returns(EmailMessageStatus.FAILED, EmailMessage::getStatus)
                .returns("Неактуальне: пара вже минула.", EmailMessage::getLastError);
    }

    /** The limit per address lets one letter through every few minutes: a refusal must not wait behind absences. */
    @Test
    void aRefusalGoesBeforeTheAbsenceLettersQueuedEarlier() {
        preferences.update(ADMIN_ACCOUNT, true, Map.of(EmailKind.ABSENCE_REPORTED, true), null);
        for (int i = 0; i < 4; i++) {
            handlers.handle(new AbsenceReported(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                    CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.", Order35.DATE, Order35.DATE, null,
                    AbsenceSource.WEB));
        }
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, Instant.parse("2026-10-19T07:00:00Z")));
        handlers.handle(statusChanged(CHANGE, ChangeStatus.DECLINED, CoreFixtures.TEACHER_NEPYIVODA));
        mailWorker.drain();

        assertThat(mail.sentTo(DISPATCHER)).extracting(OutgoingMail::subject).hasSize(5)
                .first().asString().startsWith("Відмова від заміни");
    }

    /** The refusal waited for the address limit while the dispatcher had already asked again: nothing left to do. */
    @Test
    void aRefusalTheDispatcherHasSettledIsNotMailed() {
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, Instant.parse("2026-10-19T07:00:00Z")));
        handlers.handle(statusChanged(CHANGE, ChangeStatus.DECLINED, CoreFixtures.TEACHER_NEPYIVODA));
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_KRENTSIN, Instant.parse("2026-10-19T07:20:00Z")));
        mailWorker.drain();

        assertThat(mail.sentTo(DISPATCHER)).isEmpty();
        assertThat(letters.findAll()).filteredOn(letter -> letter.getKind() == EmailKind.SUBSTITUTION_DECLINED)
                .singleElement()
                .returns(EmailMessageStatus.NOT_NEEDED, EmailMessage::getStatus)
                .returns("Неактуальне: диспетчер уже вирішив цю пару.", EmailMessage::getLastError);
    }

    /** «Немає відповіді» is written at the deadline; the teacher answers before the letter leaves. */
    @Test
    void anUnansweredRequestThatIsAnsweredMeanwhileIsNotMailed() {
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, Instant.parse("2026-10-19T06:00:00Z")));
        clock.set(Instant.parse("2026-10-19T06:01:00Z"));
        assertThat(jobs.remindOverdue()).isPositive();
        handlers.handle(statusChanged(CHANGE, ChangeStatus.CONFIRMED, CoreFixtures.TEACHER_NEPYIVODA));
        mailWorker.drain();

        assertThat(mail.sentTo(DISPATCHER)).isEmpty();
        assertThat(letters.findAll()).filteredOn(letter -> letter.getKind() == EmailKind.REQUEST_OVERDUE)
                .singleElement()
                .returns(EmailMessageStatus.NOT_NEEDED, EmailMessage::getStatus)
                .returns("Неактуальне: запит уже не чекає відповіді.", EmailMessage::getLastError);
    }

    @Test
    void theChangeMovedToAnotherTeacherTellsThePreviousOne() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_KRENTSIN, "6"));
        deliverMail();

        assertThat(mail.sentTo(NEPYIVODA)).extracting(OutgoingMail::subject).containsExactly(
                "Вам поставили заміну: пн, 19 жовтня, 2 пара, 4КІ1",
                "Заміну передано іншому викладачу: пн, 19 жовтня, 2 пара, 4КІ1");
        assertThat(single(KRENTSIN).subject()).startsWith("Вам поставили заміну:");
    }

    @Test
    void aChangeThatCameBackAndWasCancelledInTheDelaySendsNoCancellation() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_KRENTSIN, "6"));
        deliverMail();
        // back to her: a new notice waits for the settle delay, and the change is cancelled before it goes
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        mailWorker.drain();
        handlers.handle(statusChanged(CHANGE, ChangeStatus.CANCELLED, CoreFixtures.TEACHER_NEPYIVODA));
        deliverMail();

        // she never got the second notice, so there is nothing to cancel for her
        assertThat(mail.sentTo(NEPYIVODA)).extracting(OutgoingMail::subject).containsExactly(
                "Вам поставили заміну: пн, 19 жовтня, 2 пара, 4КІ1",
                "Заміну передано іншому викладачу: пн, 19 жовтня, 2 пара, 4КІ1");
    }

    @Test
    void aChangeFoldedIntoAWaitingNoticeFollowsTheNoticeSetting() {
        // «changed» letters off, notices on: the notice still waiting goes out with the new room
        preferences.update(NEPYIVODA_ACCOUNT, true, Map.of(EmailKind.SUBSTITUTION_CHANGED, false), null);
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        mailWorker.drain();
        clock.advance(Duration.ofMinutes(1));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214"));
        deliverMail();

        OutgoingMail letter = single(NEPYIVODA);
        assertThat(letter.subject()).startsWith("Вам поставили заміну:");
        assertThat(letter.text()).contains("Аудиторія: 214").doesNotContain("Аудиторія: 6");

        // a change after the notice went out is a «changed» letter: switched off, nothing more
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "302"));
        deliverMail();
        assertThat(mail.sentTo(NEPYIVODA)).hasSize(1);
    }

    @Test
    void switchedOffUnverifiedOrMissingAddressesGetNothingAndTheLogNeverShowsThem(CapturedOutput output) {
        core.reset();
        core.addMailRecipient(person(NEPYIVODA_ACCOUNT, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода",
                "maria.private@gmail.com", false, "TEACHER"));
        core.addMailRecipient(person(KRENTSIN_ACCOUNT, CoreFixtures.TEACHER_KRENTSIN, "Кренцін", null, false,
                "TEACHER"));
        UUID optedOut = UUID.fromString("55555555-5555-4555-8555-555555555555");
        UUID teacher = UUID.fromString("6f7a8b9c-0d1e-4f2a-8b3c-4d5e6f7a8b9c");
        core.addMailRecipient(person(optedOut, teacher, "Вимкнув", "off@vtc.vn.ua", true, "TEACHER"));
        preferences.update(optedOut, true, Map.of(EmailKind.SUBSTITUTION_REQUEST, false), null);

        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, null));
        handlers.handle(request(UUID.randomUUID(), CoreFixtures.TEACHER_KRENTSIN, null));
        handlers.handle(request(UUID.randomUUID(), teacher, null));
        deliverMail();

        assertThat(mail.sent()).isEmpty();
        assertThat(letters.count()).isZero();
        assertThat(intents.findAll()).hasSize(3).allSatisfy(intent ->
                assertThat(intent.getStatus()).isEqualTo(EmailNoticeStatus.EXPANDED));
        assertThat(output.getOut()).contains(NEPYIVODA_ACCOUNT + ": unverified", KRENTSIN_ACCOUNT + ": no_address",
                        optedOut + ": opted_out")
                .doesNotContain("maria.private", "off@vtc.vn.ua");
    }

    @Test
    void coreDownRetriesTheIntentWhileTelegramGoesOn() {
        core.setMailRecipientsUnavailable(true);
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        worker.drain();
        assertThat(telegram.sentTo(TEACHER_CHAT)).hasSize(1);
        mailWorker.drain();
        assertThat(intents.findAll()).singleElement()
                .returns(EmailNoticeStatus.RETRYING, EmailNotice::getStatus)
                .satisfies(intent -> assertThat(intent.getLastError()).startsWith("Не вдалося дізнатися адресатів"));

        core.setMailRecipientsUnavailable(false);
        clock.advance(Duration.ofSeconds(30));
        deliverMail();
        assertThat(single(NEPYIVODA).subject()).startsWith("Вам поставили заміну:");
    }

    @Test
    void aRedeliveredEventQueuesOneLetter() {
        SubstitutionConfirmationRequested event = notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6");
        handlers.handle(event);
        handlers.handle(event);
        deliverMail();
        assertThat(mail.sentTo(NEPYIVODA)).hasSize(1);
        assertThat(intents.count()).isOne();
    }

    @Test
    void smtpFailuresAreRetriedAndARefusedRecipientFailsAtOnce() {
        mail.failNext(MailTransportException.transientFailure("SMTP недоступний: timeout"));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();
        assertThat(letters.findAll()).singleElement()
                .returns(EmailMessageStatus.RETRYING, EmailMessage::getStatus)
                .returns(1, EmailMessage::getAttempts);
        clock.advance(Duration.ofSeconds(30));
        mailWorker.drain();
        assertThat(mail.sentTo(NEPYIVODA)).hasSize(1);

        mail.failNext(new MailTransportException("Сервер відхилив адресата: 550 5.1.1 <k•••@vtc.vn.ua>", true, false,
                550, null));
        handlers.handle(request(UUID.randomUUID(), CoreFixtures.TEACHER_KRENTSIN, null));
        deliverMail();
        assertThat(mail.sentTo(KRENTSIN)).isEmpty();
        assertThat(letters.findAll()).filteredOn(letter -> letter.getToAddress().equals(KRENTSIN)).singleElement()
                .returns(EmailMessageStatus.FAILED, EmailMessage::getStatus);
    }

    @Test
    void aWrongSmtpPasswordKeepsLettersWaitingForTheFixAndNeverUsesUpTheDailyCap() {
        for (int i = 0; i < 9; i++) {
            mail.failNext(wrongPassword());
        }
        handlers.handle(generationFinished());
        mailWorker.drain();
        for (int i = 0; i < 8; i++) {
            clock.advance(Duration.ofMinutes(30));
            mailWorker.drain();
        }
        // past max-attempts (6): still waiting, the dispatcher sees why, no failed attempt counted against the cap
        assertThat(mail.calls()).isEqualTo(9);
        assertThat(letters.findAll()).singleElement()
                .returns(EmailMessageStatus.RETRYING, EmailMessage::getStatus)
                .returns(0, EmailMessage::getAttempts);
        assertThat(channel.problem()).contains("логін або пароль");
        assertThat(redis.keys(EmailRateGuard.DAY_PREFIX + "*")).isEmpty();

        // the password is fixed: the letter goes out, is counted once and the problem is gone
        clock.advance(Duration.ofMinutes(30));
        mailWorker.drain();
        assertThat(mail.sentTo(DISPATCHER)).hasSize(1);
        assertThat(redis.keys(EmailRateGuard.DAY_PREFIX + "*")).singleElement()
                .satisfies(key -> assertThat(redis.opsForValue().get(key)).isEqualTo("1"));
        assertThat(channel.problem()).isNull();
    }

    @Test
    void afterTheSmtpFixALetterStillHasAllItsRetries() {
        for (int i = 0; i < 7; i++) {
            mail.failNext(wrongPassword());
        }
        mail.failNext(MailTransportException.transientFailure("SMTP недоступний: timeout"));
        handlers.handle(generationFinished());
        mailWorker.drain();
        for (int i = 0; i < 7; i++) {
            clock.advance(Duration.ofMinutes(30));
            mailWorker.drain();
        }
        // seven refused logins, then a timeout once the password is fixed: one attempt spent, not eight
        assertThat(mail.calls()).isEqualTo(8);
        assertThat(letters.findAll()).singleElement()
                .returns(EmailMessageStatus.RETRYING, EmailMessage::getStatus)
                .returns(1, EmailMessage::getAttempts);

        clock.advance(Duration.ofMinutes(30));
        mailWorker.drain();
        assertThat(mail.sentTo(DISPATCHER)).hasSize(1);
        assertThat(channel.problem()).isNull();
    }

    @Test
    void aWrongSmtpPasswordCostsOneLoginPerIntervalNotOnePerLetter() {
        for (int i = 0; i < 3; i++) {
            mail.failNext(wrongPassword());
        }
        for (int i = 0; i < 5; i++) {
            handlers.handle(generationFinished());
        }
        mailWorker.drain();
        assertThat(mail.calls()).as("the first letter finds the problem, the others wait").isOne();
        assertThat(letters.findAll()).hasSize(5).allSatisfy(letter -> assertThat(letter.getAttempts()).isZero());

        // the backoff of the channel: 30 s, then 1 min; one letter tries each time
        clock.advance(Duration.ofSeconds(30));
        mailWorker.drain();
        assertThat(mail.calls()).isEqualTo(2);
        clock.advance(Duration.ofSeconds(45));
        mailWorker.drain();
        assertThat(mail.calls()).as("still within the interval").isEqualTo(2);
        clock.advance(Duration.ofMinutes(2));
        mailWorker.drain();
        assertThat(mail.calls()).isEqualTo(3);

        // fixed: the next probe succeeds and the rest follow, as fast as the rate limits allow
        for (int i = 0; i < 10; i++) {
            clock.advance(Duration.ofMinutes(1));
            mailWorker.drain();
        }
        assertThat(mail.sentTo(DISPATCHER)).hasSize(5);
        assertThat(mail.calls()).isEqualTo(8);
        assertThat(channel.problem()).isNull();
    }

    @Test
    void aLetterWaitingForTheSmtpFixExpiresAfterTheMaxAge() {
        for (int i = 0; i < 40; i++) {
            mail.failNext(wrongPassword());
        }
        handlers.handle(generationFinished());
        mailWorker.drain();
        for (int i = 0; i < 25; i++) { // 12 h 30 min
            clock.advance(Duration.ofMinutes(30));
            mailWorker.drain();
        }
        assertThat(letters.findAll()).singleElement()
                .returns(EmailMessageStatus.FAILED, EmailMessage::getStatus)
                .satisfies(letter -> assertThat(letter.getLastError()).startsWith("Застаріле"));
        assertThat(mail.sent()).isEmpty();

        // the next letter after the fix clears the channel's problem (the channel is shared by the tests)
        mail.reset();
        handlers.handle(generationFinished());
        mailWorker.drain();
        assertThat(mail.sentTo(DISPATCHER)).hasSize(1);
        assertThat(channel.problem()).isNull();
    }

    @Test
    void aFinishedGenerationReachesEveryDispatcherWithAVerifiedAddress() {
        core.addMailRecipient(person(SECOND_ADMIN, null, "Без пошти", null, false, "ADMIN"));
        UUID job = UUID.randomUUID();
        handlers.handle(new GenerationCompleted(EventEnvelope.create(Clock.systemUTC()), job, GenerationStatus.SOLVED,
                0, -35, List.of(), List.of(new GenerationCompleted.ConstraintScore("Вікна в групи", 3, "0hard/-30soft"),
                new GenerationCompleted.ConstraintScore("Бонус", 9, "0hard/+9soft", "bonus", true, null),
                new GenerationCompleted.ConstraintScore("4-та пара зміни", 212, "0hard/0soft", "Late pair", false, 212)),
                null));
        mailWorker.drain();

        OutgoingMail letter = single(DISPATCHER);
        assertThat(mail.sent()).hasSize(1);
        assertThat(letter.subject()).isEqualTo("Розклад згенеровано без конфліктів, штраф 35");
        assertThat(letter.text()).contains("Найчастіші порушення:\n• Вікна в групи — 3 випадки\n")
                .doesNotContain("Бонус", "4-та пара зміни")
                .contains("http://localhost:5180/admin/generation?job=" + job);
        assertThat(letter.threadId()).isNull();
        assertThat(letter.unsubscribeUrl()).isEqualTo("http://localhost:5180/admin/notifications");
    }

    @Test
    void aStoppedGenerationTellsTheDispatcherItsBestTimetableWasKept() {
        UUID kept = UUID.randomUUID();
        handlers.handle(new GenerationCompleted(EventEnvelope.create(Clock.systemUTC()), kept,
                GenerationStatus.CANCELLED, -2, -80, List.of(new GenerationCompleted.Assignment("u1", 1, 2,
                Parity.BOTH, null)), List.of(new GenerationCompleted.ConstraintScore("Накладка викладача", 2,
                "-2hard/0soft")), null, GenerationStopReason.STOPPED));
        UUID nothing = UUID.randomUUID();
        handlers.handle(new GenerationCompleted(EventEnvelope.create(Clock.systemUTC()), nothing,
                GenerationStatus.CANCELLED, 0, 0, List.of(), List.of(), null, null));
        mailWorker.drain();

        assertThat(mail.sentTo(DISPATCHER)).extracting(OutgoingMail::subject).containsExactlyInAnyOrder(
                "Генерацію зупинено: у збереженому розкладі 2 жорсткі порушення",
                "Генерацію розкладу скасовано");
        assertThat(mail.sentTo(DISPATCHER)).filteredOn(letter -> letter.text().contains("job=" + kept)).singleElement()
                .satisfies(letter -> assertThat(letter.text())
                        .contains("Генерацію зупинили вручну. Найкращий знайдений розклад збережено.")
                        .contains(MailTexts.REVIEW_CONFLICTS));
    }

    @Test
    void refusalsAndUnansweredRequestsReachTheDispatcher() {
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, Instant.parse("2026-10-19T07:00:00Z")));
        handlers.handle(statusChanged(CHANGE, ChangeStatus.DECLINED, CoreFixtures.TEACHER_NEPYIVODA));
        mailWorker.drain();
        assertThat(single(DISPATCHER).subject()).isEqualTo("Відмова від заміни: Непийвода М.В., пн, 19 жовтня, 2 пара, 4КІ1");

        UUID other = UUID.randomUUID();
        Instant deadline = Instant.parse("2026-10-19T06:30:00Z");
        handlers.handle(request(other, CoreFixtures.TEACHER_KRENTSIN, deadline));
        deliverMail();
        clock.set(Instant.parse("2026-10-19T06:31:00Z"));
        jobs.remindOverdue();
        // core's own re-sent request with the same passed deadline is the same reminder round
        handlers.handle(request(other, CoreFixtures.TEACHER_KRENTSIN, deadline));
        deliverMail();

        assertThat(mail.sentTo(KRENTSIN)).extracting(OutgoingMail::subject).containsExactly(
                "Підтвердіть заміну до 09:30 — пн, 19 жовтня, 2 пара, 4КІ1",
                "Нагадування про заміну: пн, 19 жовтня, 2 пара, 4КІ1");
        assertThat(mail.sentTo(DISPATCHER)).extracting(OutgoingMail::subject).containsExactly(
                "Відмова від заміни: Непийвода М.В., пн, 19 жовтня, 2 пара, 4КІ1",
                "Немає відповіді на запит заміни: Кренцін М.Д., пн, 19 жовтня, 2 пара, 4КІ1");
    }

    /**
     * The dispatcher's office is the roles ADMIN and DISPATCHER: a refusal reaches a DISPATCHER account too, and an
     * account holding both roles gets one letter, not two.
     */
    @Test
    void aRefusalReachesEveryoneInTheOfficeOnce() {
        String office = "office@vtc.vn.ua";
        String both = "both@vtc.vn.ua";
        core.addMailRecipient(person(UUID.fromString("77777777-7777-4777-8777-777777777777"), null, "Диспетчерка",
                office, false, "DISPATCHER"));
        core.addMailRecipient(person(UUID.fromString("88888888-8888-4888-8888-888888888888"), null, "Обидві ролі",
                both, false, "ADMIN", "DISPATCHER"));

        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, Instant.parse("2026-10-19T07:00:00Z")));
        handlers.handle(statusChanged(CHANGE, ChangeStatus.DECLINED, CoreFixtures.TEACHER_NEPYIVODA));
        mailWorker.drain();

        String subject = "Відмова від заміни: Непийвода М.В., пн, 19 жовтня, 2 пара, 4КІ1";
        assertThat(single(DISPATCHER).subject()).isEqualTo(subject);
        assertThat(single(office).subject()).isEqualTo(subject);
        assertThat(single(office).unsubscribeUrl()).isEqualTo("http://localhost:5180/admin/notifications");
        assertThat(mail.sentTo(both)).extracting(OutgoingMail::subject).containsExactly(subject);
    }

    @Test
    void withTheBotOffTheDeadlineJobWritesLettersAndQueuesNothingForTelegram() {
        Instant deadline = Instant.parse("2026-10-19T06:30:00Z");
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, deadline));
        worker.drain();
        deliverMail();
        int telegramBefore = telegram.sentTo(TEACHER_CHAT).size();

        clock.set(Instant.parse("2026-10-19T06:31:00Z"));
        assertThat(jobs.remindOverdue(false)).isOne();
        worker.drain();
        deliverMail();

        assertThat(telegram.sentTo(TEACHER_CHAT)).hasSize(telegramBefore);
        assertThat(telegram.sentTo(OWNER_CHAT)).isEmpty();
        assertThat(mail.sentTo(NEPYIVODA)).extracting(OutgoingMail::subject)
                .contains("Нагадування про заміну: пн, 19 жовтня, 2 пара, 4КІ1");
        assertThat(mail.sentTo(DISPATCHER)).extracting(OutgoingMail::subject)
                .containsExactly("Немає відповіді на запит заміни: Непийвода М.В., пн, 19 жовтня, 2 пара, 4КІ1");
    }

    @Test
    void absenceLettersAreForThoseWhoSwitchedThemOn() {
        AbsenceReported absence = new AbsenceReported(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.", Order35.DATE, Order35.DATE, List.of(1, 2),
                AbsenceSource.BOT);
        handlers.handle(absence);
        assertThat(intents.count()).as("off by default: not even an intent").isZero();

        preferences.update(ADMIN_ACCOUNT, true, Map.of(EmailKind.ABSENCE_REPORTED, true), null);
        handlers.handle(new AbsenceReported(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.", Order35.DATE, Order35.DATE, null, AbsenceSource.WEB));
        mailWorker.drain();
        assertThat(single(DISPATCHER).subject()).isEqualTo("Відсутність: Кренцін М.Д., понеділок, 19 жовтня");
        assertThat(single(DISPATCHER).text()).contains("Пари: Увесь день").contains("Джерело: Кабінет викладача")
                .startsWith("Потрібні заміни: ");
    }

    /** The count of the event travels through the stored intent to the letter. */
    @Test
    void anAbsenceWithoutLessonsIsNotALetterAboutSubstitutions() {
        preferences.update(ADMIN_ACCOUNT, true, Map.of(EmailKind.ABSENCE_REPORTED, true), null);
        handlers.handle(new AbsenceReported(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.", Order35.DATE, Order35.DATE, null, AbsenceSource.WEB,
                null, 0));
        mailWorker.drain();
        assertThat(single(DISPATCHER).text()).startsWith("Заміни поки не\u00A0потрібні: Кренцін\u00A0М.Д.\n")
                .doesNotContain("Потрібні заміни");
    }

    @Test
    void aWithdrawnAbsenceIsALetterOnlyWhenTheTeacherDidIt() {
        preferences.update(ADMIN_ACCOUNT, true, Map.of(EmailKind.ABSENCE_CANCELLED, true), null);
        // the dispatcher cancelled it himself: nobody is told
        handlers.handle(new AbsenceCancelled(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.", Order35.DATE, Order35.DATE, null, AbsenceSource.ADMIN));
        assertThat(intents.count()).isZero();

        handlers.handle(new AbsenceCancelled(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.", Order35.DATE, Order35.DATE, List.of(2),
                AbsenceSource.WEB));
        mailWorker.drain();
        OutgoingMail letter = single(DISPATCHER);
        assertThat(letter.subject()).isEqualTo("Відсутність скасовано: Кренцін М.Д., понеділок, 19 жовтня");
        assertThat(letter.text()).contains("Пари: 2 пара").contains("Джерело: Кабінет викладача")
                .contains(MailTexts.MAIL_ABSENCE_CHANGES)
                .contains(MailTexts.MAIL_ABSENCE_CHECK);
    }

    /** The limit per address holds a letter for hours: an absence withdrawn by then is no news, nor is its end. */
    @Test
    void anAbsenceWithdrawnBeforeItsLetterLeftSendsNothing() {
        preferences.update(ADMIN_ACCOUNT, true, Map.of(EmailKind.ABSENCE_REPORTED, true,
                EmailKind.ABSENCE_CANCELLED, true), null);
        for (AbsenceSource by : List.of(AbsenceSource.WEB, AbsenceSource.ADMIN)) {
            UUID absence = UUID.randomUUID();
            mail.failNext(noConnection());
            handlers.handle(absenceReported(absence));
            mailWorker.drain();
            handlers.handle(absenceCancelled(absence, by));
            afterTheOutage();

            assertThat(mail.sentTo(DISPATCHER)).as("cancelled by " + by).isEmpty();
            assertThat(letters.findAll()).filteredOn(letter -> absence.equals(letter.getCorrelationId())).isNotEmpty()
                    .allSatisfy(letter -> assertThat(letter.getStatus()).isEqualTo(EmailMessageStatus.NOT_NEEDED));
        }
    }

    /** The intent was not even expanded when the dispatcher took the absence back. */
    @Test
    void anAbsenceCancelledByTheDispatcherAtOnceSendsNothing() {
        preferences.update(ADMIN_ACCOUNT, true, Map.of(EmailKind.ABSENCE_REPORTED, true), null);
        UUID absence = UUID.randomUUID();
        handlers.handle(absenceReported(absence));
        handlers.handle(absenceCancelled(absence, AbsenceSource.ADMIN));
        mailWorker.drain();
        assertThat(mail.sentTo(DISPATCHER)).isEmpty();
    }

    @Test
    void anAbsenceWithdrawnAfterItsLetterIsALetterToo() {
        preferences.update(ADMIN_ACCOUNT, true, Map.of(EmailKind.ABSENCE_REPORTED, true,
                EmailKind.ABSENCE_CANCELLED, true), null);
        UUID absence = UUID.randomUUID();
        handlers.handle(absenceReported(absence));
        mailWorker.drain();
        handlers.handle(absenceCancelled(absence, AbsenceSource.WEB));
        mailWorker.drain();
        assertThat(mail.sentTo(DISPATCHER)).extracting(OutgoingMail::subject).containsExactly(
                "Відсутність: Кренцін М.Д., понеділок, 19 жовтня",
                "Відсутність скасовано: Кренцін М.Д., понеділок, 19 жовтня");
    }

    private static AbsenceReported absenceReported(UUID absence) {
        return new AbsenceReported(EventEnvelope.create(Clock.systemUTC()), absence, CoreFixtures.TEACHER_KRENTSIN,
                "Кренцін М.Д.", Order35.DATE, Order35.DATE, null, AbsenceSource.WEB);
    }

    private static AbsenceCancelled absenceCancelled(UUID absence, AbsenceSource by) {
        return new AbsenceCancelled(EventEnvelope.create(Clock.systemUTC()), absence, CoreFixtures.TEACHER_KRENTSIN,
                "Кренцін М.Д.", Order35.DATE, Order35.DATE, null, by);
    }

    /** The kind comes with the request and stays with the stored copy: the dispatchers read it too. */
    @Test
    void dispatchersReadWhatWasRefusedByItsKind() {
        handlers.handle(ofKind(ChangeKind.ADDITIONAL));
        handlers.handle(statusChanged(CHANGE, ChangeStatus.DECLINED, CoreFixtures.TEACHER_NEPYIVODA));
        worker.drain();
        mailWorker.drain();
        assertThat(telegram.lastSentTo(OWNER_CHAT).text()).startsWith("❌ <b>Відмова від додаткової пари</b>");
        assertThat(single(DISPATCHER).subject())
                .isEqualTo("Відмова від додаткової пари: Непийвода М.В., пн, 19 жовтня, 2 пара, 4КІ1");
        assertThat(single(DISPATCHER).text()).startsWith("Непийвода\u00A0М.В. не\u00A0може взяти додаткову пару\n");
    }

    @Test
    void anObjectionToAPublishedBlockCallsItABlock() {
        handlers.handle(ofKind(ChangeKind.BLOCK));
        handlers.handle(new SubstitutionTeacherReplied(EventEnvelope.create(Clock.systemUTC()), CHANGE,
                CoreFixtures.TEACHER_NEPYIVODA, ConfirmationDecision.DECLINE, ChangeStatus.APPLIED, Order35.DATE, 2,
                "4КІ1"));
        worker.drain();
        mailWorker.drain();
        assertThat(telegram.lastSentTo(OWNER_CHAT).text()).contains("а блок пар уже в опублікованому розпорядженні");
        assertThat(single(DISPATCHER).text())
                .startsWith("Непийвода\u00A0М.В. не\u00A0може взяти блок пар з розпорядження\n")
                .contains("Блок пар уже в опублікованому розпорядженні, тому потрібне виправлення.");
    }

    private static SubstitutionConfirmationRequested ofKind(ChangeKind kind) {
        return new SubstitutionConfirmationRequested(EventEnvelope.create(Clock.systemUTC()), CHANGE,
                CoreFixtures.TEACHER_NEPYIVODA, Order35.DATE, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0,
                DISCIPLINE, null, "6", null, SubstitutionRequestMode.NOTIFY, kind, null, null);
    }

    /** A dispatcher who is also a teacher: no letter about the absence he registered or withdrew himself. */
    @Test
    void theDispatcherWhoReportedHisOwnAbsenceGetsNoLetterAboutIt() {
        UUID selfAccount = UUID.fromString("55555555-5555-4555-8555-555555555555");
        UUID selfTeacher = UUID.fromString("66666666-6666-4666-8666-666666666666");
        String self = "zavuch@vtc.vn.ua";
        core.addMailRecipient(person(selfAccount, selfTeacher, "Завуч", self, false, "ADMIN", "TEACHER"));
        Map<EmailKind, Boolean> on = Map.of(EmailKind.ABSENCE_REPORTED, true, EmailKind.ABSENCE_CANCELLED, true);
        preferences.update(ADMIN_ACCOUNT, true, on, null);
        preferences.update(selfAccount, true, on, null);

        // власна відсутність у кабінеті: лист лише іншому диспетчеру
        handlers.handle(new AbsenceReported(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(), selfTeacher,
                "Завуч З.З.", Order35.DATE, Order35.DATE, null, AbsenceSource.WEB, selfAccount));
        handlers.handle(new AbsenceCancelled(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(), selfTeacher,
                "Завуч З.З.", Order35.DATE, Order35.DATE, null, AbsenceSource.WEB, selfAccount));
        mailWorker.drain();
        assertThat(mail.sentTo(self)).isEmpty();
        assertThat(mail.sentTo(DISPATCHER)).extracting(OutgoingMail::subject).containsExactlyInAnyOrder(
                "Відсутність: Завуч З.З., понеділок, 19 жовтня",
                "Відсутність скасовано: Завуч З.З., понеділок, 19 жовтня");

        // відсутність завуча вніс інший диспетчер: core нікого не називає, тож лист отримують обидва
        handlers.handle(new AbsenceReported(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(), selfTeacher,
                "Завуч З.З.", Order35.DATE.plusDays(1), Order35.DATE.plusDays(1), List.of(3), AbsenceSource.ADMIN,
                null));
        mailWorker.drain();
        assertThat(mail.sentTo(self)).extracting(OutgoingMail::subject)
                .containsExactly("Відсутність: Завуч З.З., вівторок, 20 жовтня");
        assertThat(mail.sentTo(DISPATCHER)).hasSize(3);
    }

    @Test
    void aTakenOverTelegramChatIsReportedByMail() {
        String code = issue(BindingTarget.teacher(CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В."));
        say(3003, "/start " + code);
        mailWorker.drain();

        OutgoingMail letter = single(NEPYIVODA);
        assertThat(letter.subject()).isEqualTo("Ваш Telegram у «Розклад ВТФК» підключено в іншому чаті");
        assertThat(letter.text()).contains("Якщо це були не ви");
    }

    @Test
    void theSameChatTakingOverASecondTeacherWarnsThatOneToo() {
        teacherChat(2002, CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.");
        say(3003, "/start " + issue(BindingTarget.teacher(CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.")));
        // the chat's binding row is reused for the next teacher: its id must not make the letter a duplicate
        say(3003, "/start " + issue(BindingTarget.teacher(CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.")));
        mailWorker.drain();

        assertThat(single(NEPYIVODA).subject()).isEqualTo("Ваш Telegram у «Розклад ВТФК» підключено в іншому чаті");
        assertThat(single(KRENTSIN).subject()).isEqualTo("Ваш Telegram у «Розклад ВТФК» підключено в іншому чаті");
    }

    @Test
    void orderRowsGoToTeachersWhoAskedForThem() {
        preferences.update(KRENTSIN_ACCOUNT, true, Map.of(EmailKind.ORDER_TEACHER, true), null);
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));
        mailWorker.drain();

        assertThat(mail.sentTo(NEPYIVODA)).as("opt-in").isEmpty();
        OutgoingMail letter = single(KRENTSIN);
        assertThat(letter.subject()).isEqualTo("Розпорядження №35 на 19 жовтня: ваші зміни");
        assertThat(letter.text()).contains("4КІ1, 2 пара").contains("4КІ2, 4 пара")
                .contains("/api/documents/orders/" + Order35.ORDER_ID + ".pdf").doesNotContain("<b>", "<s>");
    }

    /** D3: a change over several pairs reads as in the order, in the teacher's and the dispatchers' letters. */
    @Test
    void aChangeOverSeveralPairsNamesThemAllInEveryLetter() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6").upToPair(3));
        deliverMail();
        assertThat(single(NEPYIVODA).subject()).isEqualTo("Вам поставили заміну: пн, 19 жовтня, 2–3 пари, 4КІ1");
        assertThat(single(NEPYIVODA).text()).startsWith("Вам поставили заміну\n\n2–3 пари · 09:40–10:40\n");

        // one pair less, nothing else: still news
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();
        assertThat(mail.sentTo(NEPYIVODA)).hasSize(2);
        assertThat(mail.sentTo(NEPYIVODA).getLast().text()).startsWith("Змінено: пари\n\n2 пара · ");

        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6").upToPair(3));
        handlers.handle(statusChanged(CHANGE, ChangeStatus.DECLINED, CoreFixtures.TEACHER_NEPYIVODA));
        mailWorker.drain();
        assertThat(single(DISPATCHER).subject()).isEqualTo("Відмова від заміни: Непийвода М.В., пн, 19 жовтня, "
                + "2–3 пари, 4КІ1");
        assertThat(single(DISPATCHER).html()).contains("не може взяти 2–3 пари 4КІ1 у понеділок");
    }

    /** R3: the server is down for longer than six attempts; afterwards the teacher gets one letter with the truth. */
    @Test
    void aLongOutageLosesNoLetterAndEndsWithOneTrueOne() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();
        mail.reset();
        serverDownFor(Duration.ofMinutes(40), () ->
                handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214")));
        serverDownFor(Duration.ofMinutes(10), () ->
                handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "302")));

        afterTheOutage();
        OutgoingMail letter = single(NEPYIVODA);
        assertThat(letter.subject()).startsWith("Заміну змінено:");
        assertThat(letter.text()).contains("Аудиторія: 302");
    }

    @Test
    void aFirstLetterHeldUpByALongOutageCarriesTheFinalRoom() {
        serverDownFor(Duration.ofMinutes(40), () ->
                handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6")));
        serverDownFor(Duration.ofMinutes(5), () ->
                handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214")));

        afterTheOutage();
        assertThat(single(NEPYIVODA).subject()).startsWith("Вам поставили заміну:");
        assertThat(single(NEPYIVODA).text()).contains("Аудиторія: 214");
    }

    @Test
    void aCancellationHeldUpByALongOutageStillGoes() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();
        mail.reset();
        serverDownFor(Duration.ofMinutes(40), () ->
                handlers.handle(statusChanged(CHANGE, ChangeStatus.CANCELLED, CoreFixtures.TEACHER_NEPYIVODA)));

        afterTheOutage();
        assertThat(single(NEPYIVODA).subject()).startsWith("Заміну скасовано:");
    }

    /** The first letter after the outage has a bad address: the server is back, so the others go at once. */
    @Test
    void aRefusedRecipientAfterAnOutageDoesNotKeepTheOthersWaiting() {
        mail.failNext(noConnection(), new MailTransportException("Сервер відхилив адресата: 550", true, false, 550,
                null));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        handlers.handle(notice(UUID.randomUUID(), CoreFixtures.TEACHER_KRENTSIN, "6"));
        handlers.handle(notice(UUID.randomUUID(), CoreFixtures.TEACHER_KRENTSIN, "7"));
        deliverMail();
        assertThat(mail.calls()).as("one connection, not one per letter").isEqualTo(1);
        clock.advance(Duration.ofMinutes(1));
        mailWorker.drain();
        assertThat(mail.calls()).isEqualTo(4);
        assertThat(mail.sent()).hasSize(2);
    }

    /** 421 to one recipient (a rate limit) is about that letter: the server is there, the others go at once. */
    @Test
    void aLetterTheServerPutsOffDoesNotKeepTheOthersWaiting() {
        MailTransportException later = new MailTransportException("SMTP не прийняв лист: 421 4.7.0 Try again later",
                false, false, 421, null);
        mail.failNext(later);
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        mailWorker.drain();
        clock.advance(Duration.ofSeconds(1));
        handlers.handle(notice(UUID.randomUUID(), CoreFixtures.TEACHER_KRENTSIN, "6"));
        deliverMail();

        assertThat(mail.sentTo(NEPYIVODA)).isEmpty();
        assertThat(mail.sentTo(KRENTSIN)).hasSize(1);
        clock.advance(Duration.ofSeconds(30));
        mailWorker.drain();
        assertThat(mail.sentTo(NEPYIVODA)).hasSize(1);
    }

    /** Two changes while the letter about the first one waits: the one letter names both. */
    @Test
    void foldedChangesAreToldAgainstTheLetterTheTeacherGot() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();
        mail.reset();
        serverDownFor(Duration.ofMinutes(40), () ->
                handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214")));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214").upToPair(3));
        mailWorker.drain();

        afterTheOutage();
        assertThat(single(NEPYIVODA).text()).startsWith("Нова аудиторія: 214 (була 6); змінено також: пари\n");
    }

    @Test
    void aRoomChangedThereAndBackBeforeTheLetterLeavesTellsNothing() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();
        mail.reset();
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214"));
        mailWorker.drain();
        clock.advance(Duration.ofSeconds(1));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();
        assertThat(mail.sent()).as("the letter about room 6 still holds").isEmpty();

        // the next change is again told against that letter
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "302"));
        deliverMail();
        assertThat(single(NEPYIVODA).text()).startsWith("Нова аудиторія: 302 (була 6)\n");
    }

    /** He agreed in the cabinet when it said 214, so the way back to 6 is news although no letter named 214. */
    @Test
    void whatTheTeacherAnsweredCountsAsReadWithoutALetter() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();
        mail.reset();
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214"));
        mailWorker.drain();
        handlers.handle(agreed());
        clock.advance(Duration.ofSeconds(1));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        deliverMail();
        assertThat(single(NEPYIVODA).text()).startsWith("Нова аудиторія: 6 (була 214)\n");
    }

    /** The same for a request he confirmed after the letter: confirmed once, he has not answered the room 214. */
    @Test
    void aConfirmedRequestThatGotItsRoomBackTellsNothing() {
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, Instant.parse("2026-10-19T07:00:00Z")));
        deliverMail();
        mail.reset();
        handlers.handle(statusChanged(CHANGE, ChangeStatus.CONFIRMED, CoreFixtures.TEACHER_NEPYIVODA));
        handlers.handle(newRoom("214"));
        mailWorker.drain();
        clock.advance(Duration.ofSeconds(1));
        handlers.handle(newRoom("6"));
        deliverMail();
        assertThat(mail.sent()).isEmpty();
        assertThat(intents.findAll()).extracting(EmailNotice::getLastError)
                .contains(NEPYIVODA_ACCOUNT + ": для викладача нічого не змінилося");
    }

    /** «Нагадати» while the letter about a new room waits: the reminder replaces it and says the room too. */
    @Test
    void aReminderThatReplacesAChangedLetterNamesTheChange() {
        Instant first = Instant.parse("2026-10-19T06:00:00Z");
        Instant second = Instant.parse("2026-10-19T06:30:00Z");
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6", first));
        deliverMail();
        mail.reset();
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214", first));
        mailWorker.drain();
        clock.advance(Duration.ofSeconds(1));
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214", second));
        deliverMail();
        assertThat(single(NEPYIVODA).subject()).startsWith("Нагадування про заміну:");
        assertThat(single(NEPYIVODA).text()).contains("Нова аудиторія: 214 (була 6)");
        // «Нагадати» gives a new deadline: the letter must not say that it has passed
        assertThat(single(NEPYIVODA).html()).contains("Відповісти до 09:30").doesNotContain("Строк минув");
    }

    /** The room went there and back, but the dispatcher also asked again: that question must not be lost. */
    @Test
    void aReminderReplacedByAChangeThatChangesNothingStillGoes() {
        Instant first = Instant.parse("2026-10-19T06:00:00Z");
        Instant second = Instant.parse("2026-10-19T06:30:00Z");
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6", first));
        deliverMail();
        mail.reset();
        for (SubstitutionConfirmationRequested event : List.of(
                request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214", first),
                request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214", second),
                request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6", second))) {
            handlers.handle(event);
            mailWorker.drain();
            clock.advance(Duration.ofSeconds(1));
        }
        deliverMail();
        assertThat(single(NEPYIVODA).subject()).startsWith("Нагадування про заміну:");
        assertThat(single(NEPYIVODA).text()).contains("Аудиторія: 6").doesNotContain("214");
    }

    /** The reminder took the place of the request and was refused: the change is still news to the teacher. */
    @Test
    void aChangeAfterAnUndeliveredReminderIsWrittenAsTheRequest() {
        Instant second = Instant.parse("2026-10-19T08:00:00Z");
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, Instant.parse("2026-10-19T07:00:00Z")));
        mailWorker.drain();
        clock.advance(Duration.ofSeconds(1));
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, second));
        mail.failNext(new MailTransportException("Сервер відхилив адресата: 550", true, false, 550, null));
        deliverMail();
        assertThat(letters.findAll()).extracting(EmailMessage::getKind, EmailMessage::getStatus)
                .containsExactlyInAnyOrder(tuple(EmailKind.SUBSTITUTION_REQUEST, EmailMessageStatus.SUPERSEDED),
                        tuple(EmailKind.SUBSTITUTION_REMINDER, EmailMessageStatus.FAILED));

        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214", second));
        deliverMail();
        assertThat(single(NEPYIVODA).subject()).startsWith("Підтвердіть заміну до ");
        assertThat(single(NEPYIVODA).text()).contains("Аудиторія: 214");
    }

    /** The first letter really failed (a server that breaks every letter off): the change is news from the start. */
    @Test
    void aChangeAfterAnUndeliveredNoticeIsWrittenAsTheNotice() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        mailWorker.drain();
        MailTransportException broken = MailTransportException.transientFailure("SMTP не прийняв лист: Read timed out");
        mail.failNext(broken, broken, broken, broken, broken, broken);
        for (int i = 0; i < 8; i++) {
            clock.advance(Duration.ofMinutes(5));
            mailWorker.drain();
        }
        assertThat(letters.findAll()).singleElement().returns(EmailMessageStatus.FAILED, EmailMessage::getStatus);

        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214"));
        deliverMail();
        assertThat(single(NEPYIVODA).subject()).startsWith("Вам поставили заміну:");
        assertThat(single(NEPYIVODA).text()).contains("Аудиторія: 214");
    }

    @Test
    void coreDownForLongerThanSixAttemptsLosesNoLetter() {
        core.setMailRecipientsUnavailable(true);
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        for (int i = 0; i < 8; i++) {
            mailWorker.drain();
            clock.advance(Duration.ofMinutes(5));
        }
        core.setMailRecipientsUnavailable(false);
        clock.advance(Duration.ofMinutes(30));
        deliverMail();
        assertThat(single(NEPYIVODA).subject()).startsWith("Вам поставили заміну:");
    }

    /** R4: the older intent waits for its retry while a newer one is due: the newer waits for it. */
    @Test
    void aRetriedIntentIsNotWrittenAfterANewerOne() {
        core.setMailRecipientsUnavailable(true);
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        mailWorker.drain();
        core.setMailRecipientsUnavailable(false);
        clock.advance(Duration.ofSeconds(5));
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214"));
        mailWorker.drain();
        clock.advance(Duration.ofMinutes(1));
        deliverMail();

        assertThat(single(NEPYIVODA).subject()).startsWith("Вам поставили заміну:");
        assertThat(single(NEPYIVODA).text()).contains("Аудиторія: 214");
    }

    /** R5: the order's letter still waits when the correction comes: one letter with the rows as they stand. */
    @Test
    void aCorrectionReplacesTheOrderLetterThatDidNotLeaveYet() {
        preferences.update(KRENTSIN_ACCOUNT, true, Map.of(EmailKind.ORDER_TEACHER, true), null);
        mail.failNext(MailTransportException.transientFailure("SMTP не прийняв лист: 451"));
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));
        mailWorker.drain();
        assertThat(mail.sent()).isEmpty();

        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), corrected()));
        mailWorker.drain();
        clock.advance(Duration.ofMinutes(5));
        mailWorker.drain();

        OutgoingMail letter = single(KRENTSIN);
        assertThat(letter.subject()).as("he never got the first one").isEqualTo("Розпорядження №35 на 19 жовтня: "
                + "ваші зміни");
        assertThat(letter.text()).contains("4КІ1, 2 пара").contains("ауд. 12").contains("4КІ2, 4 пара")
                .doesNotContain("ільше не діє");
    }

    /** Two corrections in a row while the first letter about them waits: one letter with everything that changed. */
    @Test
    void aSecondCorrectionKeepsTheNewsOfTheLetterItReplaces() {
        preferences.update(KRENTSIN_ACCOUNT, true, Map.of(EmailKind.ORDER_TEACHER, true), null);
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));
        mailWorker.drain();
        assertThat(single(KRENTSIN).subject()).startsWith("Розпорядження №35");
        mail.reset();

        mail.failNext(MailTransportException.transientFailure("SMTP не прийняв лист: 451"));
        clock.advance(Duration.ofSeconds(1));
        OrderPayload second = corrected();
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), second));
        mailWorker.drain();
        clock.advance(Duration.ofSeconds(1));
        OrderPayload.Item gone = second.items().stream()
                .filter(row -> "4КІ2".equals(row.groupCode()) && "4".equals(row.pairLabel())).findFirst().orElseThrow();
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), withRows(second,
                second.items().stream().filter(row -> row != gone).toList(), 3,
                new OrderPayload.Correction(List.of(), List.of(gone)))));
        mailWorker.drain();
        clock.advance(Duration.ofMinutes(5));
        mailWorker.drain();

        OutgoingMail letter = single(KRENTSIN);
        assertThat(letter.subject()).isEqualTo("Виправлено розпорядження №35 на 19 жовтня: ваші зміни");
        assertThat(letter.text()).contains("ауд. 12").contains("4КІ2, 4 пара: більше не діє");
    }

    /** Room 6 → 12 → 6 while the letter about room 12 waits: against the letter he got nothing changed. */
    @Test
    void aCorrectionTakenBackBeforeItsLetterLeavesTellsNothing() {
        OrderPayload second = theFirstOrderLetterIsSentAndTheCorrectionWaits();
        OrderPayload.Item twelve = second.correction().added().getFirst();
        OrderPayload.Item six = second.correction().removed().getFirst();
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), withRows(second,
                Order35.payload().items(), 3, new OrderPayload.Correction(List.of(six), List.of(twelve)))));
        mailWorker.drain();
        clock.advance(Duration.ofMinutes(5));
        mailWorker.drain();

        assertThat(mail.sentTo(KRENTSIN)).isEmpty();
        assertThat(letters.findAll()).filteredOn(letter -> letter.getStatus().isPending()).isEmpty();
    }

    /** Room 6 → 12 → 14: he reads about 6 and 14, never about the 12 no letter told him. */
    @Test
    void aCorrectionOfACorrectionNamesOnlyRowsTheTeacherWasTold() {
        OrderPayload second = theFirstOrderLetterIsSentAndTheCorrectionWaits();
        OrderPayload.Item twelve = second.correction().added().getFirst();
        OrderPayload.Item fourteen = new OrderPayload.Item(UUID.randomUUID(), twelve.groupCode(), twelve.pairLabel(),
                twelve.rowType(), twelve.fromDiscipline(), twelve.fromTeacher(), twelve.reasonText(),
                twelve.toDiscipline(), twelve.toTeacher(), "14", twelve.changeId());
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), withRows(second,
                second.items().stream().map(row -> row.equals(twelve) ? fourteen : row).toList(), 3,
                new OrderPayload.Correction(List.of(fourteen), List.of(twelve)))));
        mailWorker.drain();
        clock.advance(Duration.ofMinutes(5));
        mailWorker.drain();

        assertThat(single(KRENTSIN).text()).contains("ауд. 14").contains("4КІ1, 2 пара: більше не діє")
                .contains("ауд. 6").doesNotContain("ауд. 12").doesNotContain("4КІ2");
    }

    /** №35 reached Кренцін; the letter about revision 2 (room 12) waits after a 451. */
    private OrderPayload theFirstOrderLetterIsSentAndTheCorrectionWaits() {
        preferences.update(KRENTSIN_ACCOUNT, true, Map.of(EmailKind.ORDER_TEACHER, true), null);
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), Order35.payload()));
        mailWorker.drain();
        assertThat(single(KRENTSIN).text()).contains("ауд. 6");
        mail.reset();
        mail.failNext(MailTransportException.transientFailure("SMTP не прийняв лист: 451"));
        clock.advance(Duration.ofSeconds(1));
        OrderPayload second = corrected();
        handlers.handle(new OrderPublished(EventEnvelope.create(Clock.systemUTC()), second));
        mailWorker.drain();
        clock.advance(Duration.ofSeconds(1));
        return second;
    }

    /** REL-M1: «Добре» in the cabinet came before the letter: the letter is not needed, the later ones are. */
    @Test
    void anAnswerBeforeTheLetterLeavesDoesNotSilenceTheLaterLetters() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        mailWorker.drain();
        handlers.handle(agreed());
        deliverMail();
        assertThat(mail.sent()).isEmpty();

        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "214"));
        deliverMail();
        assertThat(single(NEPYIVODA).subject()).startsWith("Заміну змінено:");
        assertThat(single(NEPYIVODA).text()).contains("Нова аудиторія: 214 (була 6)");
    }

    @Test
    void anAnsweredNoticeWhoseLetterNeverLeftIsStillCancelledByMail() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        mailWorker.drain();
        handlers.handle(agreed());
        deliverMail();
        handlers.handle(statusChanged(CHANGE, ChangeStatus.CANCELLED, CoreFixtures.TEACHER_NEPYIVODA));
        deliverMail();
        assertThat(single(NEPYIVODA).subject()).startsWith("Заміну скасовано:");
    }

    @Test
    void aNewRoomOfARequestConfirmedBeforeItsLetterLeftIsToldByMail() {
        handlers.handle(request(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, Instant.parse("2026-10-19T07:00:00Z")));
        mailWorker.drain();
        handlers.handle(statusChanged(CHANGE, ChangeStatus.CONFIRMED, CoreFixtures.TEACHER_NEPYIVODA));
        handlers.handle(newRoom("214"));
        deliverMail();
        assertThat(single(NEPYIVODA).subject()).startsWith("Заміну змінено:");
        assertThat(single(NEPYIVODA).text()).contains("Нова аудиторія: 214 (була 6)")
                .contains(MailTexts.CONFIRMED_HINT);
    }

    /** Another worker is sending the notice right now: whether a cancellation is needed is known only afterwards. */
    @Test
    void anIntentWaitsForTheLetterThatIsBeingSent() {
        handlers.handle(notice(CHANGE, CoreFixtures.TEACHER_NEPYIVODA, "6"));
        mailWorker.drain();
        EmailMessage sending = letters.findAll().getFirst();
        sending.lease(clock.instant().plus(Duration.ofMinutes(5)), clock.instant());
        letters.save(sending);
        handlers.handle(statusChanged(CHANGE, ChangeStatus.CANCELLED, CoreFixtures.TEACHER_NEPYIVODA));
        mailWorker.drain();
        assertThat(letters.count()).isEqualTo(1);

        // it failed after all: nothing reached her, so there is nothing to cancel
        clock.advance(Duration.ofMinutes(6));
        deliverMail();
        assertThat(mail.sent()).isEmpty();
        assertThat(letters.findAll()).singleElement().returns(EmailMessageStatus.SUPERSEDED, EmailMessage::getStatus);
    }

    /** №35 with 4КІ1's pair 2 moved to room 12 (its rows too). */
    private static OrderPayload corrected() {
        OrderPayload order = Order35.corrected();
        OrderPayload.Item before = order.correction().removed().getFirst();
        OrderPayload.Item moved = order.correction().added().getFirst();
        return withRows(order, order.items().stream().map(row -> row.equals(before) ? moved : row).toList(),
                order.revision(), order.correction());
    }

    private static OrderPayload withRows(OrderPayload order, List<OrderPayload.Item> rows, int revision,
                                         OrderPayload.Correction correction) {
        return new OrderPayload(order.id(), order.number(), order.date(), order.kind(), null, order.status(),
                order.title(), order.weekdayLabel(), order.parityLabel(), rows, order.roomChanges(), order.notes(),
                order.signatoryPosition(), order.signatoryName(), order.semesterName(), order.affectedGroups(),
                order.affectedTeachers(), revision, correction);
    }

    /** Another room of a request already confirmed. */
    private static SubstitutionDetailsChanged newRoom(String room) {
        return new SubstitutionDetailsChanged(EventEnvelope.create(Clock.systemUTC()), CHANGE,
                CoreFixtures.TEACHER_NEPYIVODA, Order35.DATE, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0,
                DISCIPLINE, "Кренцін М.Д.", room, null, null, null);
    }

    /** «Добре» in the cabinet, as core reports it. */
    private static SubstitutionTeacherReplied agreed() {
        return new SubstitutionTeacherReplied(EventEnvelope.create(Clock.systemUTC()), CHANGE,
                CoreFixtures.TEACHER_NEPYIVODA, ConfirmationDecision.CONFIRM, ChangeStatus.CONFIRMED, Order35.DATE, 2,
                "4КІ1");
    }

    /** No connection for {@code time}, with polls every five minutes; {@code event} comes at its start. */
    private void serverDownFor(Duration time, Runnable event) {
        for (int i = 0; i < 60; i++) {
            mail.failNext(noConnection());
        }
        event.run();
        deliverMail();
        for (Duration left = time.minus(SETTLE); left.isPositive(); left = left.minusMinutes(5)) {
            clock.advance(Duration.ofMinutes(5));
            mailWorker.drain();
        }
        assertThat(mail.sent()).isEmpty();
        mail.reset();
    }

    private void afterTheOutage() {
        clock.advance(Duration.ofMinutes(31));
        mailWorker.drain();
    }

    private static MailTransportException noConnection() {
        return MailTransportException.connectionFailure("SMTP-сервер недоступний: Connection refused", null, null);
    }

    private static MailTransportException wrongPassword() {
        return new MailTransportException("SMTP-сервер не прийняв логін або пароль (MAIL_USERNAME, MAIL_PASSWORD)",
                false, true, 535, null);
    }

    private static GenerationCompleted generationFinished() {
        return new GenerationCompleted(EventEnvelope.create(Clock.systemUTC()), UUID.randomUUID(),
                GenerationStatus.SOLVED, 0, -35, List.of(), List.of(), null);
    }

    private void deliverMail() {
        mailWorker.drain();
        clock.advance(SETTLE);
        mailWorker.drain();
    }

    private OutgoingMail single(String address) {
        List<OutgoingMail> sent = mail.sentTo(address);
        assertThat(sent).hasSize(1);
        return sent.getFirst();
    }

    private static MailRecipient person(UUID account, UUID teacher, String name, String email, boolean google,
                                        String... roles) {
        return new MailRecipient(account, teacher, name, null, email, google, List.of(roles), true, false, false);
    }

    private static SubstitutionConfirmationRequested notice(UUID changeId, UUID teacherId, String room) {
        return new SubstitutionConfirmationRequested(EventEnvelope.create(Clock.systemUTC()), changeId, teacherId,
                Order35.DATE, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0, DISCIPLINE, "Кренцін М.Д.",
                room, null, SubstitutionRequestMode.NOTIFY, null, null, null);
    }

    private static SubstitutionConfirmationRequested request(UUID changeId, UUID teacherId, Instant deadline) {
        return request(changeId, teacherId, "6", deadline);
    }

    private static SubstitutionConfirmationRequested request(UUID changeId, UUID teacherId, String room,
                                                             Instant deadline) {
        return new SubstitutionConfirmationRequested(EventEnvelope.create(Clock.systemUTC()), changeId, teacherId,
                Order35.DATE, 2, LocalTime.of(9, 40), LocalTime.of(10, 40), "4КІ1", 0, DISCIPLINE, "Кренцін М.Д.",
                room, deadline);
    }

    private static SubstitutionStatusChanged statusChanged(UUID changeId, ChangeStatus status, UUID teacherId) {
        return new SubstitutionStatusChanged(EventEnvelope.create(Clock.systemUTC()), changeId, status, teacherId,
                Order35.DATE, "4КІ1");
    }

    @SuppressWarnings("unused")
    private static LocalDate today() {
        return Order35.DATE;
    }
}
