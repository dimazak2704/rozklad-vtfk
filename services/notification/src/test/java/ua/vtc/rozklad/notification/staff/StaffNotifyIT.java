package ua.vtc.rozklad.notification.staff;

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
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.Curator;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.CuratorAlert;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.DayAbsences;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.DayGrades;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.Discipline;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.Group;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.GroupDigest;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.PendingPair;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.PendingTeacher;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.Student;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.StudentDay;
import ua.vtc.rozklad.notification.preference.Channel;
import ua.vtc.rozklad.notification.preference.DigestMode;
import ua.vtc.rozklad.notification.preference.NotificationKind;
import ua.vtc.rozklad.notification.preference.NotificationPreference;
import ua.vtc.rozklad.notification.preference.NotificationPreferences;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.IntegrationTest;

/**
 * Teachers' roll-call reminders and curators' summaries end to end (diploma lane 3-3a) on PostgreSQL, the fake core
 * and the fake Telegram: one reminder per pair whatever the number of polls, quiet hours keep Telegram silent (the
 * inbox still gets it), only the teacher's own private chat is used, the morning count and the 16:30 summary run on
 * study days only, and told threshold alerts are acknowledged once. Synthetic people only; no real chat is messaged.
 */
class StaffNotifyIT extends IntegrationTest {

    private static final long TEACHER_PHONE = 8301;
    private static final long OTHER_TEACHER_PHONE = 8302;
    private static final long CURATOR_PHONE = 8303;
    private static final long SUBSCRIBER = 8304;
    private static final long GROUP_CHAT = -1008300000001L;
    private static final UUID TEACHER = CoreFixtures.TEACHER_KRENTSIN;
    private static final UUID TEACHER_ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-000000000331");
    private static final UUID CURATOR = CoreFixtures.TEACHER_NEPYIVODA;
    private static final UUID CURATOR_ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-000000000332");
    private static final UUID COLUMN_1 = UUID.fromString("c0000000-0000-4000-8000-000000000331");
    private static final UUID COLUMN_2 = UUID.fromString("c0000000-0000-4000-8000-000000000332");
    private static final UUID STUDENT = UUID.fromString("5a1d0000-0000-4000-8000-000000000331");
    private static final UUID ALERT = UUID.fromString("a1e00000-0000-4000-8000-000000000331");
    /** Monday 19.10.2026, the fake core's «today». */
    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);

    @Autowired
    private JournalReminders reminders;
    @Autowired
    private CuratorSummaries curators;
    @Autowired
    private StaffNotifyJobs jobs;
    @Autowired
    private NotificationPreferences preferences;
    @Autowired
    private JdbcTemplate jdbc;

    @BeforeEach
    void staff() {
        core.addMailRecipient(new MailRecipient(TEACHER_ACCOUNT, TEACHER, "Кренцін М.Д.", "teacher-331", null, true,
                List.of("TEACHER"), true, false, false));
        core.addMailRecipient(new MailRecipient(CURATOR_ACCOUNT, CURATOR, "Непийвода М.В.", "teacher-332", null, true,
                List.of("TEACHER"), true, false, false));
        teacherChat(TEACHER_PHONE, TEACHER, "Кренцін М.Д.");
        teacherChat(OTHER_TEACHER_PHONE, UUID.fromString("3c4d5e6f-7a8b-4c3d-8e4f-5a6b7c8d9e10"), "Інший викладач");
        teacherChat(CURATOR_PHONE, CURATOR, "Непийвода М.В.");
        groupChatOf(GROUP_CHAT, CoreFixtures.GROUP_4KI1, "4КІ1");
        subscriber(SUBSCRIBER, CoreFixtures.GROUP_4KI1, "4КІ1");
        owner();
        telegram.reset();
    }

    @Test
    void aPairWithoutARollCallIsRemindedOnceToTheTeachersPrivateChat() {
        // pair 1 ends at 09:30 Kyiv; both subgroups of it wait for the roll call
        core.addPendingPair(pair(COLUMN_1, MONDAY, 1, "2026-10-19T05:30:00Z", "2026-10-19T06:30:00Z", 1));
        core.addPendingPair(pair(COLUMN_2, MONDAY, 1, "2026-10-19T05:30:00Z", "2026-10-19T06:30:00Z", 2));

        clock.set(Instant.parse("2026-10-19T06:35:00Z"));
        assertThat(reminders.remindDue()).as("still within the grace").isZero();
        clock.set(Instant.parse("2026-10-19T06:41:00Z"));
        assertThat(reminders.remindDue()).isEqualTo(1);
        clock.advance(Duration.ofMinutes(5));
        assertThat(reminders.remindDue()).as("one reminder per pair").isZero();
        worker.drain();

        assertThat(telegram.sentTo(TEACHER_PHONE)).singleElement().satisfies(sent -> assertThat(sent.text())
                .startsWith("📝 <b>Позначте присутність</b>")
                .contains("1 пара, понеділок, 19 жовтня, 08:30–09:30")
                .contains("СТП, 4КІ1 (підгр. 1); СТП, 4КІ1 (підгр. 2)"));
        assertThat(inbox(TEACHER_ACCOUNT, "JOURNAL_REMINDER")).isEqualTo(1);
        assertThat(jdbc.queryForObject("SELECT link FROM inbox_item WHERE account_id = ?", String.class,
                TEACHER_ACCOUNT)).isEqualTo("/me/journal/now?columnId=" + COLUMN_1);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_reminder", Long.class)).isEqualTo(2);
        nothingReachedOtherChats(TEACHER_PHONE);
    }

    @Test
    void quietHoursKeepTelegramSilentButTheInboxGetsTheReminder() {
        // an evening pair ends at 21:00 Kyiv; the poll runs at 22:30
        core.addPendingPair(pair(COLUMN_1, MONDAY, 8, "2026-10-19T17:00:00Z", "2026-10-19T18:00:00Z", 0));
        clock.set(Instant.parse("2026-10-19T19:30:00Z"));

        assertThat(reminders.remindDue()).isEqualTo(1);
        worker.drain();
        clock.set(Instant.parse("2026-10-20T05:00:00Z"));
        assertThat(reminders.remindDue()).isZero();
        worker.drain();

        assertThat(telegram.sentTo(TEACHER_PHONE)).isEmpty();
        assertThat(inbox(TEACHER_ACCOUNT, "JOURNAL_REMINDER")).isEqualTo(1);
    }

    @Test
    void theTeachersPreferencesAreHonoured() {
        preferences.update(TEACHER_ACCOUNT, new NotificationPreference.Change(null, null, null,
                Map.of(NotificationKind.JOURNAL_REMINDER, new NotificationPreference.KindChange(
                        Map.of(Channel.TELEGRAM, false), null))), null);
        core.addPendingPair(pair(COLUMN_1, MONDAY, 1, "2026-10-19T05:30:00Z", "2026-10-19T06:30:00Z", 0));
        clock.set(Instant.parse("2026-10-19T07:00:00Z"));

        assertThat(reminders.remindDue()).isEqualTo(1);
        worker.drain();

        assertThat(telegram.sentTo(TEACHER_PHONE)).isEmpty();
        assertThat(inbox(TEACHER_ACCOUNT, "JOURNAL_REMINDER")).isEqualTo(1);
    }

    @Test
    void coreOutageSkipsTheRoundAndTheNextOneCatchesUp() {
        core.addPendingPair(pair(COLUMN_1, MONDAY, 1, "2026-10-19T05:30:00Z", "2026-10-19T06:30:00Z", 0));
        clock.set(Instant.parse("2026-10-19T07:00:00Z"));
        core.setStaffNotifyUnavailable(true);
        assertThat(reminders.remindDue()).isZero();
        assertThat(curators.sendAlerts()).isZero();

        core.setStaffNotifyUnavailable(false);
        assertThat(reminders.remindDue()).isEqualTo(1);
    }

    @Test
    void theMorningCountGoesOutOnStudyDaysOnly() {
        core.addPendingPair(pair(COLUMN_1, LocalDate.of(2026, 10, 16), 2, "2026-10-16T06:40:00Z",
                "2026-10-16T07:40:00Z", 0));
        core.addPendingPair(pair(COLUMN_2, LocalDate.of(2026, 10, 16), 3, "2026-10-16T08:00:00Z",
                "2026-10-16T09:00:00Z", 0));
        clock.set(Instant.parse("2026-10-19T04:30:00Z"));

        assertThat(reminders.morningCount(MONDAY)).isEqualTo(1);
        assertThat(reminders.morningCount(MONDAY)).as("deduplicated per day").isZero();
        worker.drain();

        assertThat(jdbc.queryForObject("SELECT title FROM inbox_item WHERE account_id = ?", String.class,
                TEACHER_ACCOUNT)).isEqualTo("Чекають заповнення: 2 пари");
        assertThat(telegram.sentTo(TEACHER_PHONE)).singleElement().satisfies(sent -> assertThat(sent.text())
                .contains("найдавніша — 16.10"));

        core.setToday(LocalDate.of(2026, 10, 24));
        assertThat(reminders.morningCount(LocalDate.of(2026, 10, 24))).as("Saturday").isZero();
        nothingReachedOtherChats(TEACHER_PHONE);
    }

    @Test
    void theCuratorGetsTheDaySummaryAt1630AndItsAlertsAreAcknowledged() {
        core.setCuratorDigests(MONDAY, List.of(digest(CoreFixtures.GROUP_4KI1, "4КІ1", true,
                List.of(alert(ALERT, "2026-10-19T09:00:00Z"))),
                digest(CoreFixtures.GROUP_4KI2, "4КІ2", false, List.of())));
        // 16:30 Kyiv: the scheduled entry point reads the date from the clock
        clock.set(Instant.parse("2026-10-19T13:30:00Z"));

        jobs.curatorDaily();
        worker.drain();

        assertThat(telegram.sentTo(CURATOR_PHONE)).singleElement().satisfies(sent -> assertThat(sent.text())
                .startsWith("📋 <b>4КІ1 — підсумок за понеділок, 19 жовтня</b>")
                .contains("Тестенко О. — 2 пари, 4 год")
                .contains("⚠️ Тестенко О. — 22 год за семестр"));
        assertThat(inbox(CURATOR_ACCOUNT, "CURATOR_DAILY")).as("the empty day of 4КІ2 sends nothing").isEqualTo(1);
        assertThat(core.ackedAlerts()).containsExactly(ALERT);
        assertThat(curators.sendDaily(MONDAY)).as("deduplicated").isZero();
        nothingReachedOtherChats(CURATOR_PHONE);

        core.setToday(LocalDate.of(2026, 10, 24));
        core.setCuratorDigests(LocalDate.of(2026, 10, 24), List.of(digest(CoreFixtures.GROUP_4KI1, "4КІ1", true,
                List.of())));
        assertThat(curators.sendDaily(LocalDate.of(2026, 10, 24))).as("not a study day").isZero();
    }

    @Test
    void aSettledThresholdAlertIsToldOnceUnlessTheCuratorWantsItDaily() {
        clock.set(Instant.parse("2026-10-19T09:05:00Z"));
        core.setCuratorDigests(MONDAY, List.of(digest(CoreFixtures.GROUP_4KI1, "4КІ1", false,
                List.of(alert(ALERT, "2026-10-19T09:00:00Z")))));

        assertThat(curators.sendAlerts()).as("still settling").isZero();
        clock.set(Instant.parse("2026-10-19T09:11:00Z"));
        assertThat(curators.sendAlerts()).isEqualTo(1);
        assertThat(curators.sendAlerts()).isZero();
        worker.drain();

        assertThat(core.ackedAlerts()).containsExactly(ALERT);
        assertThat(telegram.sentTo(CURATOR_PHONE)).singleElement().satisfies(sent -> assertThat(sent.text())
                .contains("Багато пропусків: Тестенко О., 4КІ1").contains("22 год (поріг 20 год)"));
        assertThat(jdbc.queryForObject("SELECT link FROM inbox_item WHERE account_id = ?", String.class,
                CURATOR_ACCOUNT)).isEqualTo("/me/curator/" + CoreFixtures.GROUP_4KI1 + "/students/" + STUDENT);
        nothingReachedOtherChats(CURATOR_PHONE);
    }

    @Test
    void aCuratorInTheDailyModeWaitsForTheSummary() {
        preferences.update(CURATOR_ACCOUNT, new NotificationPreference.Change(null, null, null,
                Map.of(NotificationKind.CURATOR_THRESHOLD, new NotificationPreference.KindChange(null,
                        DigestMode.DAILY))), null);
        core.setCuratorDigests(MONDAY, List.of(digest(CoreFixtures.GROUP_4KI1, "4КІ1", false,
                List.of(alert(ALERT, "2026-10-19T07:00:00Z")))));
        clock.set(Instant.parse("2026-10-19T09:00:00Z"));

        assertThat(curators.sendAlerts()).isZero();

        assertThat(core.ackedAlerts()).isEmpty();
        assertThat(inbox(CURATOR_ACCOUNT, "CURATOR_THRESHOLD")).isZero();
    }

    private long inbox(UUID account, String kind) {
        return jdbc.queryForObject("SELECT count(*) FROM inbox_item WHERE account_id = ? AND kind = ?", Long.class,
                account, kind);
    }

    private void nothingReachedOtherChats(long allowed) {
        for (long chat : new long[]{TEACHER_PHONE, OTHER_TEACHER_PHONE, CURATOR_PHONE, SUBSCRIBER, GROUP_CHAT,
                OWNER_CHAT}) {
            if (chat != allowed) {
                assertThat(telegram.sentTo(chat)).as("chat " + chat).isEmpty();
            }
        }
    }

    private static PendingPair pair(UUID column, LocalDate date, int pair, String starts, String ends,
                                    int subgroup) {
        return new PendingPair(column, UUID.fromString("9b000000-0000-4000-8000-000000000331"), date, pair,
                Instant.parse(starts), Instant.parse(ends), subgroup, false, new Group(CoreFixtures.GROUP_4KI1, "4КІ1"),
                new Discipline(UUID.fromString("d1000000-0000-4000-8000-000000000331"), "СТП",
                        "Сучасні технології проєктування"),
                new PendingTeacher(TEACHER, TEACHER_ACCOUNT));
    }

    private static GroupDigest digest(UUID group, String code, boolean absences, List<CuratorAlert> alerts) {
        DayAbsences day = absences
                ? new DayAbsences(1, 4, 4, List.of(new StudentDay(new Student(STUDENT, "Тестенко О."), 2, 4, 4)))
                : new DayAbsences(0, 0, 0, List.of());
        return new GroupDigest(new Group(group, code), new Curator(CURATOR, CURATOR_ACCOUNT), day,
                new DayGrades(0, 0, List.of()), alerts);
    }

    private static CuratorAlert alert(UUID id, String raisedAt) {
        return new CuratorAlert(id, new Student(STUDENT, "Тестенко О."), "ABSENCES", "WARN", 20, "SEMESTER", 22,
                Instant.parse(raisedAt));
    }
}
