package ua.vtc.rozklad.notification.staff;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.notification.binding.BindingType;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.Curator;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.CuratorAlert;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.DayAbsences;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.DayGrades;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.Group;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.GroupDigest;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.Student;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.StudentDay;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.StudentGrades;
import ua.vtc.rozklad.notification.delivery.Recipient;
import ua.vtc.rozklad.notification.preference.Addressee;
import ua.vtc.rozklad.notification.preference.Channel;
import ua.vtc.rozklad.notification.preference.DigestMode;
import ua.vtc.rozklad.notification.preference.NotificationKind;
import ua.vtc.rozklad.notification.preference.Route;
import ua.vtc.rozklad.notification.preference.Route.Decision;
import ua.vtc.rozklad.notification.preference.Route.Verdict;

/** Texts of the staff notifications and the private-chat-only routing (lane 3-3a). Synthetic names only. */
class StaffTextsTest {

    private static final LocalDate DAY = LocalDate.of(2026, 11, 20);

    @Test
    void theSummaryListsAtMostTenRowsAndEscapesNames() {
        List<StudentDay> rows = IntStream.rangeClosed(1, 12)
                .mapToObj(i -> new StudentDay(new Student(UUID.randomUUID(), "Тестенко <" + i + ">"), 1, 2, 2))
                .toList();
        GroupDigest group = new GroupDigest(new Group(UUID.randomUUID(), "4КІ1"), new Curator(null, null),
                new DayAbsences(12, 24, 20, rows), new DayGrades(7, 1,
                List.of(new StudentGrades(new Student(UUID.randomUUID(), "Прикладна М."), 1))), List.of());

        String html = StaffTexts.dailyHtml(DAY, group);

        assertThat(html).startsWith("📋 <b>4КІ1 — підсумок за п’ятницю, 20 листопада</b>")
                .contains("<b>Пропуски:</b> 12 студентів, 24 год (неповажних 20 год)")
                .contains("• Тестенко &lt;1&gt; — 1 пара, 2 год")
                .doesNotContain("Тестенко &lt;11&gt;")
                .contains("… і ще 2")
                .contains("<b>Оцінки:</b> 7, незадовільних 1")
                .contains("• Прикладна М. — 1 незадовільна")
                .doesNotContain("Поріг");
        assertThat(StaffTexts.dailyTitle(group)).isEqualTo("Підсумок дня 4КІ1: пропустили 12 студентів");
        assertThat(StaffTexts.dailyBody(DAY, group)).doesNotContain("<b>").contains("Тестенко <1>");
    }

    @Test
    void alertsNameTheLevelAndThePeriod() {
        CuratorAlert monthly = new CuratorAlert(UUID.randomUUID(), new Student(UUID.randomUUID(), "Тестенко О."),
                "ABSENCES", "CRITICAL", 16, "2026-11", 18, Instant.parse("2026-11-20T09:00:00Z"));

        assertThat(StaffTexts.alertTitle("4КІ1", monthly)).isEqualTo("Критично багато пропусків: Тестенко О., 4КІ1");
        assertThat(StaffTexts.alertBody(monthly)).isEqualTo("Неповажних пропусків за листопад 2026: 18 год (поріг 16 год).");
        assertThat(StaffTexts.alertHtml("4КІ1", monthly)).startsWith("‼️ <b>");
        assertThat(StaffTexts.period("SEMESTER")).isEqualTo("за семестр");
        assertThat(StaffTexts.period("garbage")).isEqualTo("за семестр");
        assertThat(StaffTexts.pendingCountTitle(1)).isEqualTo("Чекають заповнення: 1 пара");
        assertThat(StaffTexts.pendingCountTitle(5)).isEqualTo("Чекають заповнення: 5 пар");
    }

    @Test
    void groupChatsAndDeferredTelegramAreDropped() {
        Recipient phone = new Recipient(8301, UUID.randomUUID(), BindingType.TEACHER, "Кренцін");
        Recipient group = new Recipient(-1008300000001L, UUID.randomUUID(), BindingType.TEACHER, "Чат");

        Route now = PrivateRoutes.privateNow(route(new Decision(Verdict.SEND, null, null, List.of(phone, group))));
        assertThat(now.channel(Channel.TELEGRAM).chats()).containsExactly(phone);
        assertThat(PrivateRoutes.sends(now, Channel.TELEGRAM)).isTrue();

        Route onlyGroup = PrivateRoutes.privateNow(route(new Decision(Verdict.SEND, null, null, List.of(group))));
        assertThat(PrivateRoutes.sends(onlyGroup, Channel.TELEGRAM)).isFalse();

        Route night = PrivateRoutes.privateNow(route(new Decision(Verdict.DEFER,
                Instant.parse("2026-11-21T05:00:00Z"), null, List.of(phone))));
        assertThat(night.channel(Channel.TELEGRAM).verdict()).isEqualTo(Verdict.SKIP);
        assertThat(PrivateRoutes.sends(night, Channel.INAPP)).isTrue();
    }

    private static Route route(Decision telegram) {
        Map<Channel, Decision> channels = new EnumMap<>(Channel.class);
        for (Channel channel : Channel.values()) {
            channels.put(channel, new Decision(Verdict.SEND, null, null, List.of()));
        }
        channels.put(Channel.TELEGRAM, telegram);
        return new Route(NotificationKind.JOURNAL_REMINDER, Addressee.teacher(UUID.randomUUID(), UUID.randomUUID()),
                Instant.parse("2026-11-20T20:00:00Z"), DigestMode.IMMEDIATE, channels);
    }
}
