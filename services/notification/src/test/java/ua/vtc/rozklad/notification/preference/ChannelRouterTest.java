package ua.vtc.rozklad.notification.preference;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.delivery.Recipient;
import ua.vtc.rozklad.notification.preference.NotificationPreference.Change;
import ua.vtc.rozklad.notification.preference.NotificationPreference.KindChange;
import ua.vtc.rozklad.notification.preference.Route.Decision;
import ua.vtc.rozklad.notification.preference.Route.SkipReason;
import ua.vtc.rozklad.notification.preference.Route.Verdict;

/**
 * {@link ChannelRouter}: defaults, a person's overrides, quiet hours, fixed security kinds and the personal-data
 * invariant (a personal kind never reaches a group, admin or subscriber chat, not even a private one).
 */
class ChannelRouterTest {

    private static final UUID ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-000000000001");
    private static final UUID TEACHER = UUID.fromString("b0000000-0000-4000-8000-000000000001");
    private static final UUID OTHER_TEACHER = UUID.fromString("b0000000-0000-4000-8000-000000000002");
    private static final UUID GROUP = UUID.fromString("c0000000-0000-4000-8000-000000000001");
    /** 12:00 in Kyiv (UTC+2 in November). */
    private static final Instant NOON = Instant.parse("2026-11-20T10:00:00Z");
    /** 23:15 in Kyiv: inside the default quiet hours 22:00–07:30. */
    private static final Instant LATE = Instant.parse("2026-11-20T21:15:00Z");
    private static final Instant MORNING_END = Instant.parse("2026-11-21T05:30:00Z");

    private final NotificationPreferences preferences = mock(NotificationPreferences.class);
    private final List<ChatBinding> chats = new ArrayList<>();
    private final ChannelRouter router = new ChannelRouter(preferences, addressee -> List.copyOf(chats));
    private final Addressee teacher = Addressee.teacher(ACCOUNT, TEACHER);
    private NotificationPreference preference;

    @BeforeEach
    void defaults() {
        preference = NotificationPreference.defaults(ACCOUNT);
        when(preferences.of(ACCOUNT)).thenAnswer(call -> preference);
    }

    @Test
    void defaultsSendAnOnByDefaultKindToTheInboxAndTheOwnPrivateChat() {
        ChatBinding own = teacherChat(501, TEACHER);
        chats.add(own);

        Route route = router.decide(teacher, NotificationKind.JOURNAL_REMINDER, NOON);

        assertThat(route.channel(Channel.INAPP).verdict()).isEqualTo(Verdict.SEND);
        assertThat(route.channel(Channel.TELEGRAM).verdict()).isEqualTo(Verdict.SEND);
        assertThat(route.channel(Channel.TELEGRAM).chats()).containsExactly(Recipient.of(own));
        assertThat(route.channel(Channel.EMAIL).reason()).isEqualTo(SkipReason.NOT_USED);
        assertThat(route.digestMode()).isEqualTo(DigestMode.IMMEDIATE);
        assertThat(route.delivers()).isTrue();
    }

    @Test
    void anOffByDefaultKindStaysOffUntilThePersonSwitchesItOn() {
        chats.add(teacherChat(501, TEACHER));
        Route route = router.decide(teacher, NotificationKind.CURATOR_DEBTS, NOON);
        assertThat(route.channel(Channel.TELEGRAM).reason()).isEqualTo(SkipReason.KIND_OFF);
        assertThat(route.channel(Channel.INAPP).verdict()).isEqualTo(Verdict.SEND);
        assertThat(route.digestMode()).isEqualTo(DigestMode.DAILY);

        preference.apply(new Change(null, null, null, Map.of(NotificationKind.CURATOR_DEBTS,
                new KindChange(Map.of(Channel.TELEGRAM, true, Channel.INAPP, false), DigestMode.WEEKLY))), NOON);

        route = router.decide(teacher, NotificationKind.CURATOR_DEBTS, NOON);
        assertThat(route.channel(Channel.TELEGRAM).verdict()).isEqualTo(Verdict.SEND);
        assertThat(route.channel(Channel.INAPP).reason()).isEqualTo(SkipReason.KIND_OFF);
        assertThat(route.digestMode()).isEqualTo(DigestMode.WEEKLY);
    }

    @Test
    void theTelegramMasterSwitchSilencesEveryKindButKeepsTheChoice() {
        chats.add(teacherChat(501, TEACHER));
        preference.apply(new Change(false, null, null, Map.of()), NOON);

        Route route = router.decide(teacher, NotificationKind.JOURNAL_REMINDER, NOON);

        assertThat(route.channel(Channel.TELEGRAM).reason()).isEqualTo(SkipReason.CHANNEL_OFF);
        assertThat(route.channel(Channel.INAPP).verdict()).isEqualTo(Verdict.SEND);
        assertThat(preference.chosen(NotificationKind.JOURNAL_REMINDER, Channel.TELEGRAM)).isTrue();
    }

    @Test
    void quietHoursDeferTelegramToTheirEndButNeverTheInbox() {
        chats.add(teacherChat(501, TEACHER));

        Route route = router.decide(teacher, NotificationKind.JOURNAL_REMINDER, LATE);

        Decision telegram = route.channel(Channel.TELEGRAM);
        assertThat(telegram.verdict()).isEqualTo(Verdict.DEFER);
        assertThat(telegram.notBefore()).isEqualTo(MORNING_END);
        assertThat(telegram.delayAfter(LATE)).isEqualTo(Duration.ofHours(8).plusMinutes(15));
        assertThat(route.channel(Channel.INAPP).verdict()).isEqualTo(Verdict.SEND);

        // just after the window: sent at once; the start is inside, the end outside
        assertThat(router.decide(teacher, NotificationKind.JOURNAL_REMINDER, MORNING_END)
                .channel(Channel.TELEGRAM).verdict()).isEqualTo(Verdict.SEND);
        assertThat(router.decide(teacher, NotificationKind.JOURNAL_REMINDER, Instant.parse("2026-11-20T20:00:00Z"))
                .channel(Channel.TELEGRAM).verdict()).isEqualTo(Verdict.DEFER);
    }

    @Test
    void ownQuietHoursAndSwitchingThemOff() {
        chats.add(teacherChat(501, TEACHER));
        // 11:30–14:00 Kyiv: a window that does not cross midnight
        preference.apply(new Change(null, null, new QuietHours(true, LocalTime.of(11, 30), LocalTime.of(14, 0)),
                Map.of()), NOON);
        Decision telegram = router.decide(teacher, NotificationKind.JOURNAL_REMINDER, NOON).channel(Channel.TELEGRAM);
        assertThat(telegram.notBefore()).isEqualTo(Instant.parse("2026-11-20T12:00:00Z"));
        assertThat(router.decide(teacher, NotificationKind.JOURNAL_REMINDER, LATE).channel(Channel.TELEGRAM)
                .verdict()).isEqualTo(Verdict.SEND);

        preference.apply(new Change(null, null, new QuietHours(false, LocalTime.of(11, 30), LocalTime.of(14, 0)),
                Map.of()), NOON);
        assertThat(router.decide(teacher, NotificationKind.JOURNAL_REMINDER, NOON).channel(Channel.TELEGRAM)
                .verdict()).isEqualTo(Verdict.SEND);
    }

    @Test
    void urgentCourseworkKindsIgnoreQuietHours() {
        chats.add(teacherChat(501, TEACHER));
        Route route = router.decide(teacher, NotificationKind.SUBSTITUTION_REQUEST, LATE);
        assertThat(route.channel(Channel.TELEGRAM).verdict()).isEqualTo(Verdict.SEND);
        assertThat(route.channel(Channel.INAPP).reason()).isEqualTo(SkipReason.NOT_USED);
    }

    @Test
    void aSecurityNoticeCannotBeSwitchedOffEvenWithLettersOff() {
        preference.apply(Change.emailOnly(false, Map.of()), NOON);

        Route route = router.decide(teacher, NotificationKind.SECURITY_TELEGRAM_RELINKED, NOON);

        assertThat(route.channel(Channel.EMAIL).verdict()).isEqualTo(Verdict.SEND);
        assertThat(NotificationKind.SECURITY_TELEGRAM_RELINKED.switchable()).isFalse();
        // an ordinary letter follows the master switch
        assertThat(router.decide(teacher, NotificationKind.SUBSTITUTION_NOTICE, NOON).channel(Channel.EMAIL)
                .reason()).isEqualTo(SkipReason.CHANNEL_OFF);
    }

    @Test
    void aPersonalKindNeverReachesGroupAdminOrSubscriberChats() {
        ChatBinding own = teacherChat(501, TEACHER);
        chats.addAll(List.of(
                ChatBinding.groupChat(-100777, GROUP, "4КІ1", "Чат 4КІ1", NOON),
                // an admin chat may be a group …
                ChatBinding.adminChat(-100888, "Диспетчерська", NOON),
                // … or somebody's private chat: still not a personal chat of the addressee
                ChatBinding.adminChat(501, "Чат власника бота", NOON),
                ChatBinding.subscriber(501, GROUP, "4КІ1", NOON),
                teacherChat(502, OTHER_TEACHER),
                own));

        for (NotificationKind kind : List.of(NotificationKind.CURATOR_DAILY, NotificationKind.CURATOR_THRESHOLD,
                NotificationKind.CLAIM_SUBMITTED)) {
            assertThat(kind.personal()).isTrue();
            assertThat(router.decide(teacher, kind, NOON).channel(Channel.TELEGRAM).chats())
                    .as(kind.name()).containsExactly(Recipient.of(own));
        }
    }

    @Test
    void withoutAnOwnPrivateChatAPersonalKindSkipsTelegram() {
        chats.addAll(List.of(ChatBinding.groupChat(-100777, GROUP, "4КІ1", "Чат 4КІ1", NOON),
                ChatBinding.adminChat(-100888, "Диспетчерська", NOON), ChatBinding.subscriber(601, GROUP, "4КІ1", NOON),
                teacherChat(502, OTHER_TEACHER)));

        Route route = router.decide(teacher, NotificationKind.CURATOR_DAILY, NOON);

        assertThat(route.channel(Channel.TELEGRAM).reason()).isEqualTo(SkipReason.NO_CHAT);
        assertThat(route.channel(Channel.INAPP).verdict()).isEqualTo(Verdict.SEND);
    }

    @Test
    void anAccountWithoutATeacherHasNoChatOfItsOwnYet() {
        // a student chat comes with BindingType.STUDENT (lane 1-4a); until then nothing personal goes to Telegram
        chats.add(teacherChat(501, TEACHER));
        Route route = router.decide(Addressee.student(ACCOUNT, UUID.randomUUID()), NotificationKind.STUDENT_DEBT, NOON);
        assertThat(route.channel(Channel.TELEGRAM).reason()).isEqualTo(SkipReason.NO_CHAT);
        assertThat(route.channel(Channel.INAPP).verdict()).isEqualTo(Verdict.SEND);
    }

    @Test
    void thePolicyRefusesPersonalBroadcastsAndForeignChats() {
        ChatBinding group = ChatBinding.groupChat(-100777, GROUP, "4КІ1", "Чат 4КІ1", NOON);
        assertThat(TelegramTargetPolicy.refusal(NotificationKind.STUDENT_SUBSTITUTION, group, null))
                .contains(TelegramTargetPolicy.PERSONAL_BROADCAST);
        assertThat(TelegramTargetPolicy.permits(NotificationKind.DOCUMENT_READY, group, null)).isTrue();
        assertThat(TelegramTargetPolicy.refusal(NotificationKind.DOCUMENT_READY, group, teacher))
                .contains(TelegramTargetPolicy.NOT_A_PERSON);
        assertThat(TelegramTargetPolicy.refusal(NotificationKind.JOURNAL_REMINDER, teacherChat(502, OTHER_TEACHER),
                teacher)).contains(TelegramTargetPolicy.SOMEONE_ELSE);
    }

    @Test
    void anUnsupportedSavedModeFallsBackToTheDefault() {
        preference.apply(new Change(null, null, null, Map.of(NotificationKind.STUDENT_GRADES_DIGEST,
                new KindChange(Map.of(), DigestMode.DAILY))), NOON);
        assertThat(preference.digestMode(NotificationKind.STUDENT_GRADES_DIGEST)).isEqualTo(DigestMode.DAILY);
        assertThat(preference.digestMode(NotificationKind.STUDENT_DEBT)).isEqualTo(DigestMode.IMMEDIATE);
    }

    private static ChatBinding teacherChat(long chatId, UUID teacherId) {
        return ChatBinding.teacher(chatId, teacherId, "Викладач " + chatId, NOON);
    }
}
