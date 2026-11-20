package ua.vtc.rozklad.notification.preference;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import ua.vtc.rozklad.notification.binding.BindingTarget;
import ua.vtc.rozklad.notification.binding.BindingType;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.bot.BotUpdate.ChatKind;
import ua.vtc.rozklad.notification.bot.BotUpdate.ChatRef;
import ua.vtc.rozklad.notification.core.CoreDtos.MailRecipient;
import ua.vtc.rozklad.notification.delivery.DeliveryPurpose;
import ua.vtc.rozklad.notification.delivery.DeliveryRecorder;
import ua.vtc.rozklad.notification.delivery.OutboundDraft;
import ua.vtc.rozklad.notification.delivery.OutboundMessage;
import ua.vtc.rozklad.notification.delivery.OutboundStatus;
import ua.vtc.rozklad.notification.delivery.Outbox;
import ua.vtc.rozklad.notification.delivery.Recipient;
import ua.vtc.rozklad.notification.preference.Route.Verdict;
import ua.vtc.rozklad.notification.support.CoreFixtures;
import ua.vtc.rozklad.notification.support.IntegrationTest;

/**
 * An ADMIN_CHAT may be a group ({@code BindingType.ADMIN_CHAT.fitsChat(GROUP)}): a personal kind must never land
 * there. The router never picks it, and a routed message that names it anyway (a bug in a sender) is stopped by the
 * worker's last check, which also re-checks the binding and the account. Coursework messages to the admin group are
 * not affected.
 */
class AdminChatInGroupIT extends IntegrationTest {

    private static final long ADMIN_GROUP = -1001234567890L;
    private static final long TEACHER_CHAT = 501;
    private static final UUID ACCOUNT = UUID.fromString("a1111111-1111-4111-8111-111111111111");
    private static final UUID DISABLED_ACCOUNT = UUID.fromString("a2222222-2222-4222-8222-222222222222");

    @Autowired
    private ChannelRouter router;
    @Autowired
    private RoutedTelegram routed;
    @Autowired
    private Outbox outbox;
    @Autowired
    private DeliveryRecorder recorder;

    private ChatBinding adminGroup;
    private ChatBinding teacher;
    private Addressee curator;

    @BeforeEach
    void chats() {
        adminGroup = bindings.bind(BindingTarget.adminChat(),
                new ChatRef(ADMIN_GROUP, ChatKind.GROUP, "Диспетчерська"));
        teacher = teacherChat(TEACHER_CHAT, CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.");
        // a demo account, as on the stand: unlike letters, Telegram messages still reach it
        core.addMailRecipient(new MailRecipient(ACCOUNT, CoreFixtures.TEACHER_KRENTSIN, "Кренцін М.Д.", "krentsin",
                null, false, List.of("TEACHER"), true, false, true));
        curator = Addressee.teacher(ACCOUNT, CoreFixtures.TEACHER_KRENTSIN);
    }

    @Test
    void anAdminChatCanBeAGroup() {
        assertThat(adminGroup.getType()).isEqualTo(BindingType.ADMIN_CHAT);
        assertThat(adminGroup.getChatId()).isNegative();
    }

    @Test
    void aPersonalKindGoesToTheCuratorsPrivateChatOnly() {
        Route route = router.decide(curator, NotificationKind.CURATOR_DAILY, daytime());
        assertThat(route.channel(Channel.TELEGRAM).chats()).containsExactly(Recipient.of(teacher));

        List<OutboundMessage> queued = routed.enqueue(route, "Зведення групи 4КІ1 за день", "curator-daily:1");
        assertThat(queued).singleElement().satisfies(message -> {
            assertThat(message.getPurpose()).isEqualTo(DeliveryPurpose.NOTIFICATION);
            assertThat(message.getNotificationKind()).isEqualTo("CURATOR_DAILY");
            assertThat(message.getAccountId()).isEqualTo(ACCOUNT);
        });
        // a redelivered event queues nothing new
        assertThat(routed.enqueue(route, "Зведення групи 4КІ1 за день", "curator-daily:1")).isEmpty();

        worker.drain();

        assertThat(telegram.sentTo(TEACHER_CHAT)).singleElement()
                .satisfies(sent -> assertThat(sent.text()).isEqualTo("Зведення групи 4КІ1 за день"));
        assertThat(telegram.sentTo(ADMIN_GROUP)).isEmpty();
    }

    @Test
    void aRoutedPersonalMessageNamingTheAdminGroupIsDroppedBeforeSending() {
        OutboundMessage forged = outbox.enqueue(OutboundDraft.routed(Recipient.of(adminGroup), "CURATOR_THRESHOLD",
                ACCOUNT, "Студент перейшов поріг пропусків")).getFirst();
        OutboundMessage notPersonal = outbox.enqueue(OutboundDraft.routed(Recipient.of(adminGroup),
                "JOURNAL_REMINDER", ACCOUNT, "Позначте відвідування")).getFirst();

        worker.drain();

        assertThat(telegram.sentTo(ADMIN_GROUP)).isEmpty();
        assertThat(recorder.get(forged.getId())).satisfies(message -> {
            assertThat(message.getStatus()).isEqualTo(OutboundStatus.FAILED);
            assertThat(message.getLastError()).isEqualTo(TelegramTargetPolicy.NOT_PRIVATE);
        });
        assertThat(recorder.get(notPersonal.getId()).getLastError()).isEqualTo(TelegramTargetPolicy.NOT_A_PERSON);
    }

    @Test
    void courseworkMessagesToTheAdminGroupStillGoOut() {
        outbox.enqueue(OutboundDraft.text(Recipient.of(adminGroup), DeliveryPurpose.ABSENCE_ADMIN,
                "Викладач повідомив про відсутність"));

        worker.drain();

        assertThat(telegram.sentTo(ADMIN_GROUP)).hasSize(1);
    }

    @Test
    void theAccountAndTheBindingAreCheckedAgainRightBeforeSending() {
        core.addMailRecipient(new MailRecipient(DISABLED_ACCOUNT, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.",
                "nepyivoda", null, false, List.of("TEACHER"), false, false, false));
        ChatBinding other = teacherChat(502, CoreFixtures.TEACHER_NEPYIVODA, "Непийвода М.В.");
        OutboundMessage disabled = outbox.enqueue(OutboundDraft.routed(Recipient.of(other), "JOURNAL_REMINDER",
                DISABLED_ACCOUNT, "Позначте відвідування")).getFirst();
        // the curator's account, but the chat of another teacher
        OutboundMessage foreign = outbox.enqueue(OutboundDraft.routed(Recipient.of(other), "CURATOR_DAILY",
                ACCOUNT, "Зведення групи")).getFirst();
        OutboundMessage unbound = outbox.enqueue(OutboundDraft.routed(Recipient.of(teacher), "CURATOR_DAILY",
                ACCOUNT, "Зведення групи")).getFirst();
        bindings.unlinkTeacher(CoreFixtures.TEACHER_KRENTSIN);

        worker.drain();

        assertThat(telegram.messageCount()).isZero();
        assertThat(recorder.get(disabled.getId()).getLastError()).isEqualTo(RoutedDeliveryCheck.ACCOUNT_GONE);
        assertThat(recorder.get(foreign.getId()).getLastError()).isEqualTo(TelegramTargetPolicy.SOMEONE_ELSE);
        assertThat(recorder.get(unbound.getId()).getStatus()).isEqualTo(OutboundStatus.FAILED);
    }

    @Test
    void withCoreDownTheCheckWaitsInsteadOfSendingUnchecked() {
        OutboundMessage message = routed.enqueue(router.decide(curator, NotificationKind.CURATOR_DAILY, daytime()),
                "Зведення групи", "curator-daily:2").getFirst();
        core.setMailRecipientsUnavailable(true);

        worker.drain();

        assertThat(telegram.sentTo(TEACHER_CHAT)).isEmpty();
        assertThat(recorder.get(message.getId()).getStatus()).isEqualTo(OutboundStatus.RETRYING);

        core.setMailRecipientsUnavailable(false);
        clock.advance(Duration.ofMinutes(1));
        worker.drain();
        assertThat(telegram.sentTo(TEACHER_CHAT)).hasSize(1);
    }

    @Test
    void quietHoursPostponeTheMessageUntilMorning() {
        // 23:15 in Kyiv: the default quiet hours end at 07:30, 8 h 15 min later
        Instant late = Instant.parse("2026-10-19T20:15:00Z");
        Route route = router.decide(curator, NotificationKind.CURATOR_THRESHOLD, late);
        assertThat(route.channel(Channel.TELEGRAM).verdict()).isEqualTo(Verdict.DEFER);
        assertThat(route.channel(Channel.INAPP).verdict()).isEqualTo(Verdict.SEND);

        routed.enqueue(route, "Поріг пропусків", "threshold:1");
        worker.drain();
        assertThat(telegram.sentTo(TEACHER_CHAT)).isEmpty();

        clock.advance(Duration.ofHours(8).plusMinutes(15));
        worker.drain();
        assertThat(telegram.sentTo(TEACHER_CHAT)).hasSize(1);
    }

    /** Noon in Kyiv on the test clock's day. */
    private static Instant daytime() {
        return Instant.parse("2026-10-19T09:00:00Z");
    }
}
