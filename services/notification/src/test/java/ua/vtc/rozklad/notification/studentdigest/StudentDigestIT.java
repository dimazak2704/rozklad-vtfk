package ua.vtc.rozklad.notification.studentdigest;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.contracts.OrderStatus;
import ua.vtc.rozklad.contracts.events.EventEnvelope;
import ua.vtc.rozklad.contracts.events.JournalEntriesChanged;
import ua.vtc.rozklad.contracts.events.OrderPayload;
import ua.vtc.rozklad.contracts.events.OrderPublished;
import ua.vtc.rozklad.notification.binding.BindingTarget;
import ua.vtc.rozklad.notification.bot.menu.BotMenu;
import ua.vtc.rozklad.notification.core.CoreClient.LinkedStudent;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.DigestItem;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.StudentBotSummary;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.SubstitutionStudent;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.BotAbsences;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.BotGrade;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.BotLesson;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.BotToday;
import ua.vtc.rozklad.notification.core.StudentNotifyDtos.Group;
import ua.vtc.rozklad.notification.events.EventHandlers;
import ua.vtc.rozklad.notification.events.PlatformEventsListener;
import ua.vtc.rozklad.notification.preference.DigestMode;
import ua.vtc.rozklad.notification.preference.NotificationKind;
import ua.vtc.rozklad.notification.preference.NotificationPreference;
import ua.vtc.rozklad.notification.preference.NotificationPreferences;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.IntegrationTest;

/**
 * Student digests and substitution pushes end to end (diploma lane 2-4a) on PostgreSQL and the fake Telegram: a
 * burst of edits becomes one message with the final values, a grade deleted before the digest is not mentioned,
 * quiet hours hold the digest, a substitution reaches only the students core names, and personal data never goes
 * to a group, admin or subscriber chat. Synthetic students only; no real chat is ever messaged.
 */
class StudentDigestIT extends IntegrationTest {

    private static final long PHONE = 8201;
    private static final long OTHER_PHONE = 8202;
    private static final long SUBSCRIBER = 8203;
    private static final long GROUP_CHAT = -1008200000001L;
    private static final UUID ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-0000000002a1");
    private static final UUID STUDENT = UUID.fromString("5a1d0000-0000-4000-8000-0000000002a1");
    private static final UUID OTHER_ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-0000000002a2");
    private static final UUID OTHER_STUDENT = UUID.fromString("5a1d0000-0000-4000-8000-0000000002a2");
    private static final UUID BOOK = UUID.fromString("9b000000-0000-4000-8000-0000000002a1");
    private static final UUID COLUMN = UUID.fromString("c0100000-0000-4000-8000-0000000002a1");
    private static final LocalDate LESSON = LocalDate.of(2026, 10, 19);
    private static final String NOT_A_STUDENT =
            "Цей розділ — для студентів, які підключили Telegram у профілі на сайті.";

    @Autowired
    private PlatformEventsListener platform;
    @Autowired
    private EventHandlers events;
    @Autowired
    private StudentDigests digests;
    @Autowired
    private StudentSubstitutions substitutions;
    @Autowired
    private StudentDigestRedaction redaction;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private NotificationPreferences preferences;

    @BeforeEach
    void students() {
        jdbc.update("DELETE FROM student_digest_queue");
        jdbc.update("DELETE FROM student_substitution_push");
        core.linkStudent(new LinkedStudent(STUDENT, ACCOUNT, "Ліна", CoreFixtures.GROUP_4KI1, "4КІ1", true, true));
        core.linkStudent(new LinkedStudent(OTHER_STUDENT, OTHER_ACCOUNT, "Тарас", CoreFixtures.GROUP_4KI1, "4КІ1",
                true, true));
        core.addMailRecipient(new MailRecipient(ACCOUNT, null, "Студентка Ліна", "student-2a1", null, true,
                List.of("STUDENT"), true, false, false));
        core.addMailRecipient(new MailRecipient(OTHER_ACCOUNT, null, "Студент Тарас", "student-2a2", null, true,
                List.of("STUDENT"), true, false, false));
        bindings.bind(BindingTarget.student(STUDENT, ACCOUNT, "Ліна", CoreFixtures.GROUP_4KI1, "4КІ1"),
                privateChat(PHONE));
        bindings.bind(BindingTarget.student(OTHER_STUDENT, OTHER_ACCOUNT, "Тарас", CoreFixtures.GROUP_4KI1, "4КІ1"),
                privateChat(OTHER_PHONE));
        groupChatOf(GROUP_CHAT, CoreFixtures.GROUP_4KI1, "4КІ1");
        subscriber(SUBSCRIBER, CoreFixtures.GROUP_4KI1, "4КІ1");
        owner();
        telegram.reset();
    }

    @Test
    void threeEditsOfAPairBecomeOneMessageWithTheFinalValue() {
        Instant first = clock.instant();
        edited(first);
        clock.advance(Duration.ofMinutes(5));
        edited(clock.instant());
        clock.advance(Duration.ofMinutes(5));
        Instant last = clock.instant();
        edited(last);
        core.setDigest(STUDENT, ACCOUNT, "4КІ1", List.of(grade("5", last)));

        clock.advance(Duration.ofMinutes(29));
        assertThat(digests.sendDue()).isZero();
        clock.advance(Duration.ofMinutes(2));
        assertThat(digests.sendDue()).isEqualTo(1);
        worker.drain();

        assertThat(telegram.sentTo(PHONE)).singleElement().satisfies(sent -> assertThat(sent.text())
                .startsWith("📊 <b>Нові оцінки · 4КІ1</b>").contains("<b>Бази даних</b> — 5 (19.10)"));
        nothingReachedSharedChats();
        assertThat(telegram.sentTo(OTHER_PHONE)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inbox_item WHERE account_id = ? AND kind = ?",
                Long.class, ACCOUNT, "STUDENT_GRADES_DIGEST")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT body FROM inbox_item WHERE account_id = ? AND kind = ?",
                String.class, ACCOUNT, "STUDENT_GRADES_DIGEST")).isEqualTo("Бази даних — 5 (19.10)");
        // the batch is closed: nothing goes out a second time
        clock.advance(Duration.ofHours(1));
        assertThat(digests.sendDue()).isZero();
        assertThat(core.notifyCallsInTransaction()).isZero();
    }

    @Test
    void theEditThatOpenedTheBatchIsInTheDigestThoughCoreStampsTheEventAfterIt() {
        // core writes the cell first and stamps the event a moment later (a ticking clock)
        Instant written = clock.instant();
        clock.advance(Duration.ofMillis(40));
        edited(clock.instant());
        core.setDigest(STUDENT, ACCOUNT, "4КІ1", List.of(grade("5", written)));

        clock.advance(Duration.ofMinutes(31));
        assertThat(digests.sendDue()).isEqualTo(1);
        worker.drain();

        assertThat(telegram.sentTo(PHONE)).singleElement().satisfies(sent -> assertThat(sent.text())
                .contains("<b>Бази даних</b> — 5 (19.10)"));
    }

    @Test
    void theLookbackDoesNotRepeatWhatTheLastDigestAlreadyTold() {
        Instant first = clock.instant();
        edited(first);
        clock.advance(Duration.ofMinutes(31));
        // a second edit lands just before the worker reads core; its event is handled only after the digest
        Instant late = clock.instant();
        core.setDigest(STUDENT, ACCOUNT, "4КІ1", List.of(grade("4", first),
                new DigestItem(UUID.randomUUID(), "Алгоритми", UUID.randomUUID(), null, LESSON, "GRADE", "12", false,
                        late)));
        assertThat(digests.sendDue()).isEqualTo(1);
        clock.advance(Duration.ofMillis(40));
        edited(clock.instant());

        clock.advance(Duration.ofMinutes(31));
        assertThat(digests.sendDue()).as("both values were told already").isZero();
        worker.drain();

        assertThat(telegram.sentTo(PHONE)).singleElement().satisfies(sent -> assertThat(sent.text())
                .contains("Алгоритми").contains("Бази даних"));
        assertThat(jdbc.queryForObject("SELECT pending FROM student_digest_queue WHERE student_id = ?",
                Boolean.class, STUDENT)).isFalse();
    }

    @Test
    void aGradeDeletedBeforeTheDigestIsNotSentAtAll() {
        edited(clock.instant());
        // the teacher removed the grade: core no longer lists it
        core.setDigest(STUDENT, ACCOUNT, "4КІ1", List.of());

        clock.advance(Duration.ofMinutes(31));
        assertThat(digests.sendDue()).isZero();
        worker.drain();

        assertThat(telegram.sentTo(PHONE)).isEmpty();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inbox_item WHERE account_id = ?", Long.class, ACCOUNT))
                .isZero();
        assertThat(jdbc.queryForObject("SELECT pending FROM student_digest_queue WHERE student_id = ?",
                Boolean.class, STUDENT)).isFalse();
    }

    @Test
    void valuesAlreadyToldAreNotRepeatedInTheNextDigest() {
        Instant first = clock.instant();
        edited(first);
        core.setDigest(STUDENT, ACCOUNT, "4КІ1", List.of(grade("4", first)));
        clock.advance(Duration.ofMinutes(31));
        digests.sendDue();

        clock.advance(Duration.ofMinutes(10));
        Instant second = clock.instant();
        edited(second);
        core.setDigest(STUDENT, ACCOUNT, "4КІ1", List.of(grade("4", first),
                new DigestItem(UUID.randomUUID(), "Алгоритми", UUID.randomUUID(), null, LESSON, "GRADE", "12", false, second)));
        clock.advance(Duration.ofMinutes(31));
        digests.sendDue();
        worker.drain();

        assertThat(telegram.sentTo(PHONE)).hasSize(2);
        assertThat(telegram.lastSentTo(PHONE).text()).contains("Алгоритми").doesNotContain("Бази даних");
    }

    @Test
    void quietHoursHoldTheDigestUntilMorning() {
        // 22:30 Kyiv
        clock.set(Instant.parse("2026-10-19T19:30:00Z"));
        edited(clock.instant());
        core.setDigest(STUDENT, ACCOUNT, "4КІ1", List.of(grade("5", clock.instant())));

        clock.advance(Duration.ofMinutes(31));
        assertThat(digests.sendDue()).isZero();
        worker.drain();
        assertThat(telegram.sentTo(PHONE)).isEmpty();

        // 07:31 Kyiv the next day
        clock.set(Instant.parse("2026-10-20T04:31:00Z"));
        assertThat(digests.sendDue()).isEqualTo(1);
        worker.drain();
        assertThat(telegram.sentTo(PHONE)).hasSize(1);
    }

    @Test
    void theDailyModeWaitsForTheEvening() {
        preferences.update(ACCOUNT, new NotificationPreference.Change(null, null, null,
                Map.of(NotificationKind.STUDENT_GRADES_DIGEST, new NotificationPreference.KindChange(null,
                        DigestMode.DAILY))), null);
        edited(clock.instant());
        core.setDigest(STUDENT, ACCOUNT, "4КІ1", List.of(grade("5", clock.instant())));

        clock.advance(Duration.ofMinutes(31));
        assertThat(digests.sendDue()).isZero();
        // 19:00 Kyiv
        clock.set(Instant.parse("2026-10-19T16:00:00Z"));
        assertThat(digests.sendDue()).isEqualTo(1);
    }

    @Test
    void aRedeliveredEventOpensNoSecondBatchAndCoreOutageIsRetried() {
        JournalEntriesChanged event = new JournalEntriesChanged(EventEnvelope.create(clock), BOOK,
                CoreFixtures.GROUP_4KI1, List.of(STUDENT), List.of(COLUMN));
        platform.handle(event);
        platform.handle(event);
        core.setDigest(STUDENT, ACCOUNT, "4КІ1", List.of(grade("5", event.occurredAt())));
        core.setStudentNotifyUnavailable(true);

        clock.advance(Duration.ofMinutes(31));
        assertThat(digests.sendDue()).isZero();
        assertThat(jdbc.queryForObject("SELECT attempts FROM student_digest_queue WHERE student_id = ?",
                Integer.class, STUDENT)).isEqualTo(1);

        core.setStudentNotifyUnavailable(false);
        clock.advance(Duration.ofMinutes(3));
        assertThat(digests.sendDue()).isEqualTo(1);
        worker.drain();
        assertThat(telegram.sentTo(PHONE)).hasSize(1);
    }

    @Test
    void aSubstitutionReachesOnlyTheStudentsCoreNames() {
        UUID change = UUID.randomUUID();
        core.setSubstitutionStudents(change, LESSON, List.of(new SubstitutionStudent(STUDENT, ACCOUNT)));

        events.handle(new OrderPublished(EventEnvelope.create(clock), order(change)));
        events.handle(new OrderPublished(EventEnvelope.create(clock), order(change)));
        // the coursework sends the order itself to the group chat; the student push is what is checked here
        worker.drain();
        telegram.reset();
        assertThat(substitutions.pushDue()).isEqualTo(1);
        assertThat(substitutions.pushDue()).isZero();
        worker.drain();

        assertThat(telegram.sentTo(PHONE)).singleElement().satisfies(sent -> assertThat(sent.text())
                .contains("Заміна · 4КІ1").contains("Комп’ютерні мережі"));
        // the other subgroup and the shared chats get nothing from the student push
        assertThat(telegram.sentTo(OTHER_PHONE)).isEmpty();
        nothingReachedSharedChats();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM inbox_item WHERE kind = 'STUDENT_SUBSTITUTION'",
                Long.class)).isEqualTo(1);
        assertThat(core.notifyCallsInTransaction()).isZero();
    }

    @Test
    void aSubstitutionOfAPastDayIsNotPushed() {
        UUID change = UUID.randomUUID();
        clock.advance(Duration.ofDays(2));

        events.handle(new OrderPublished(EventEnvelope.create(clock), order(change)));

        assertThat(jdbc.queryForObject("SELECT count(*) FROM student_substitution_push", Long.class)).isZero();
    }

    @Test
    void digestBodiesAreRedactedAfterAWeek() {
        edited(clock.instant());
        core.setDigest(STUDENT, ACCOUNT, "4КІ1", List.of(grade("5", clock.instant())));
        clock.advance(Duration.ofMinutes(31));
        digests.sendDue();
        worker.drain();

        clock.advance(Duration.ofDays(6));
        assertThat(redaction.redact()).isZero();
        clock.advance(Duration.ofDays(2));
        assertThat(redaction.redact()).isEqualTo(2);

        assertThat(jdbc.queryForObject("SELECT body FROM inbox_item WHERE account_id = ?", String.class, ACCOUNT))
                .isNull();
        assertThat(jdbc.queryForList("SELECT text FROM outbound_message WHERE notification_kind = ?", String.class,
                "STUDENT_GRADES_DIGEST")).containsExactly(StudentDigestRedaction.REDACTED);
    }

    @Test
    void theStudentMenuAnswersInPrivateAndOnlyHintsInAGroup() {
        core.setBotSummary(new StudentBotSummary(STUDENT, ACCOUNT, LESSON, new Group(CoreFixtures.GROUP_4KI1, "4КІ1"),
                new BotToday(true, null, List.of(new BotLesson(2, java.time.LocalTime.of(10, 5),
                        java.time.LocalTime.of(11, 25), "Комп’ютерні мережі", "Тестенко О.П.", "212", 0,
                        "SUBSTITUTED", true, false))),
                null, List.of(new BotGrade(BOOK, "Бази даних", "FIVE", new java.math.BigDecimal("4.50"), 2,
                        new java.math.BigDecimal("4"), 0, 0)), new BotAbsences(3, 6, 2, 4)));

        say(PHONE, "📊 Мої оцінки");
        assertThat(telegram.lastSentTo(PHONE).text()).contains("Мої оцінки").contains("середній 4,5")
                .contains("оцінок: 2, КП 4");
        say(PHONE, "/absences");
        assertThat(telegram.lastSentTo(PHONE).text()).contains("6 годин").contains("<b>4</b>");
        say(PHONE, "📅 Сьогодні");
        assertThat(telegram.lastSentTo(PHONE).text()).contains("2 пара").contains("10:05–11:25")
                .contains("(заміна)");
        say(PHONE, "⚙️ Налаштування");
        assertThat(telegram.lastSentTo(PHONE).text()).contains("/stop");

        sayInGroup(GROUP_CHAT, "📊 Мої оцінки");
        assertThat(telegram.lastSentTo(GROUP_CHAT).text()).isEqualTo(BotMenu.PRIVATE_ONLY);
        // a subscriber is not a student: the item is ordinary text there, no grades
        say(SUBSCRIBER, "/grades");
        assertThat(telegram.sentTo(SUBSCRIBER)).noneMatch(sent -> sent.text().contains("середній"));

        core.setStudentNotifyUnavailable(true);
        say(PHONE, "/grades");
        assertThat(telegram.lastSentTo(PHONE).text()).startsWith("😕 Не вдалося отримати ваші дані.");
    }

    @Test
    void theMenuRefusesAChatWhoseAccountCoreNoLongerLinksOrHasSwitchedOff() {
        core.setBotSummary(new StudentBotSummary(STUDENT, ACCOUNT, LESSON, new Group(CoreFixtures.GROUP_4KI1, "4КІ1"),
                new BotToday(true, null, List.of()), null, List.of(new BotGrade(BOOK, "Бази даних", "FIVE",
                        new java.math.BigDecimal("4.50"), 2, null, 0, 0)), new BotAbsences(3, 6, 2, 4)));
        say(PHONE, "/grades");
        assertThat(telegram.lastSentTo(PHONE).text()).contains("середній 4,5");

        // the account is switched off (expelled or graduated): refused, the chat stays for a re-enabled account
        core.linkStudent(new LinkedStudent(STUDENT, ACCOUNT, "Ліна", CoreFixtures.GROUP_4KI1, "4КІ1", true, false));
        flushCaches();
        say(PHONE, "/grades");
        assertThat(telegram.lastSentTo(PHONE).text()).isEqualTo(NOT_A_STUDENT);
        say(PHONE, "/absences");
        assertThat(telegram.lastSentTo(PHONE).text()).isEqualTo(NOT_A_STUDENT);
        assertThat(bindings.studentBinding(PHONE)).isPresent();

        // an admin corrected a mistaken claim: the account now belongs to another student; the old chat is unbound
        core.linkStudent(new LinkedStudent(OTHER_STUDENT, ACCOUNT, "Тарас", CoreFixtures.GROUP_4KI1, "4КІ1", true,
                true));
        flushCaches();
        say(PHONE, "📅 Сьогодні");
        assertThat(telegram.lastSentTo(PHONE).text()).isEqualTo(NOT_A_STUDENT);
        assertThat(bindings.studentBinding(PHONE)).isEmpty();
        assertThat(telegram.sentTo(PHONE)).noneMatch(sent -> sent.text().contains("6 годин"));
    }

    private void edited(Instant at) {
        platform.handle(new JournalEntriesChanged(new EventEnvelope(UUID.randomUUID(), at, 1), BOOK,
                CoreFixtures.GROUP_4KI1, List.of(STUDENT), List.of(COLUMN)));
    }

    private static DigestItem grade(String value, Instant changedAt) {
        return new DigestItem(BOOK, "Бази даних", COLUMN, "Лаб. 3", LESSON, "GRADE", value, false, changedAt);
    }

    private void nothingReachedSharedChats() {
        assertThat(telegram.sentTo(GROUP_CHAT)).isEmpty();
        assertThat(telegram.sentTo(SUBSCRIBER)).isEmpty();
        assertThat(telegram.sentTo(OWNER_CHAT)).isEmpty();
    }

    private static OrderPayload order(UUID change) {
        OrderPayload.Item item = new OrderPayload.Item(UUID.randomUUID(), "4КІ1", "2", OrderRowType.REPLACEMENT,
                "Бази даних", "Викладачка Одна", null, "Комп’ютерні мережі", "Викладач Другий", "212", change);
        return new OrderPayload(UUID.fromString("0190f0a0-0000-7000-8000-0000000002a9"), 40, LESSON, OrderKind.ORDER,
                null, OrderStatus.PUBLISHED, "Розпорядження", "понеділок", null, List.of(item), List.of(), List.of(),
                null, null, null, List.of(new OrderPayload.AffectedGroup(CoreFixtures.GROUP_4KI1, "4КІ1")),
                List.of());
    }
}
