package ua.vtc.rozklad.notification.preference;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.notification.binding.ChatBinding;

/** A student's chat gets the student's own messages only, and never somebody else's (ROADMAP §5.6, lane 1-4a). */
class StudentChatPolicyTest {

    private static final Instant NOW = Instant.parse("2026-11-20T10:00:00Z");
    private static final UUID GROUP = UUID.randomUUID();
    private static final UUID STUDENT = UUID.randomUUID();
    private static final UUID ACCOUNT = UUID.randomUUID();

    private final ChatBinding studentChat = ChatBinding.student(5001, STUDENT, ACCOUNT, GROUP, "4КІ1", true, NOW);

    @Test
    void theStudentsOwnPersonalMessagesGoToHisChat() {
        assertThat(TelegramTargetPolicy.permits(NotificationKind.STUDENT_GRADES_DIGEST, studentChat,
                Addressee.student(ACCOUNT, STUDENT))).isTrue();
        // the router knows only the account; the send-time check adds the student id
        assertThat(TelegramTargetPolicy.permits(NotificationKind.STUDENT_DEBT, studentChat,
                Addressee.account(ACCOUNT))).isTrue();
    }

    @Test
    void anotherAccountOrStudentIsRefused() {
        assertThat(TelegramTargetPolicy.refusal(NotificationKind.STUDENT_GRADES_DIGEST, studentChat,
                Addressee.account(UUID.randomUUID()))).contains(TelegramTargetPolicy.SOMEONE_ELSE);
        assertThat(TelegramTargetPolicy.refusal(NotificationKind.STUDENT_GRADES_DIGEST, studentChat,
                Addressee.student(ACCOUNT, UUID.randomUUID()))).contains(TelegramTargetPolicy.SOMEONE_ELSE);
        assertThat(TelegramTargetPolicy.refusal(NotificationKind.STUDENT_GRADES_DIGEST, studentChat, null))
                .contains(TelegramTargetPolicy.PERSONAL_BROADCAST);
    }

    @Test
    void aGroupChatOfTheSameGroupNeverGetsPersonalData() {
        ChatBinding groupChat = ChatBinding.groupChat(-1005001, GROUP, "4КІ1", "Чат 4КІ1", NOW);
        assertThat(TelegramTargetPolicy.refusal(NotificationKind.STUDENT_GRADES_DIGEST, groupChat,
                Addressee.student(ACCOUNT, STUDENT))).contains(TelegramTargetPolicy.NOT_PRIVATE);
        ChatBinding subscriber = ChatBinding.subscriber(5002, GROUP, "4КІ1", NOW);
        assertThat(TelegramTargetPolicy.refusal(NotificationKind.STUDENT_GRADES_DIGEST, subscriber,
                Addressee.student(ACCOUNT, STUDENT))).contains(TelegramTargetPolicy.NOT_PRIVATE);
    }
}
