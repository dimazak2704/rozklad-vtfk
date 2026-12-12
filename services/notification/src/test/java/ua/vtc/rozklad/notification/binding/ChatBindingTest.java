package ua.vtc.rozklad.notification.binding;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.time.Instant;
import java.util.UUID;
import org.junit.jupiter.api.Test;

/** Who gets the 07:30 schedule by default and who can get it at all. */
class ChatBindingTest {

    private static final Instant NOW = Instant.parse("2026-11-08T10:00:00Z");
    private static final UUID GROUP = UUID.randomUUID();

    @Test
    void aNewGroupChatStartsWithoutTheMorningScheduleAndASubscriberWithIt() {
        assertThat(ChatBinding.groupChat(-100, GROUP, "4КІ1", "Чат → 4КІ1", NOW).isDigestEnabled()).isFalse();
        assertThat(ChatBinding.subscriber(100, GROUP, "4КІ1", NOW).isDigestEnabled()).isTrue();
    }

    @Test
    void onlyGroupChatsAndSubscribersCanSwitchIt() {
        ChatBinding groupChat = ChatBinding.groupChat(-100, GROUP, "4КІ1", "Чат → 4КІ1", NOW);
        groupChat.setDigestEnabled(true, NOW.plusSeconds(60));
        assertThat(groupChat.isDigestEnabled()).isTrue();
        assertThat(groupChat.getUpdatedAt()).isEqualTo(NOW.plusSeconds(60));

        assertThatThrownBy(() -> ChatBinding.teacher(200, UUID.randomUUID(), "Непийвода М.В.", NOW)
                .setDigestEnabled(true, NOW)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> ChatBinding.adminChat(300, "Диспетчерська", NOW).setDigestEnabled(true, NOW))
                .isInstanceOf(IllegalStateException.class);
    }

    @Test
    void aStudentChatKeepsTheStudentTheAccountAndTheChoiceOfTheSchedule() {
        UUID student = UUID.randomUUID();
        UUID account = UUID.randomUUID();
        ChatBinding chat = ChatBinding.student(400, student, account, GROUP, "4КІ1", false, NOW);

        assertThat(chat.getType()).isEqualTo(BindingType.STUDENT);
        assertThat(chat.getStudentId()).isEqualTo(student);
        assertThat(chat.getAccountId()).isEqualTo(account);
        assertThat(chat.getTitle()).isEqualTo("Студент · 4КІ1");
        assertThat(chat.isDigestEnabled()).isFalse();
        chat.setDigestEnabled(true, NOW);
        assertThat(chat.isDigestEnabled()).isTrue();

        chat.linkedBy("Ліна (@lina)", NOW);
        assertThat(chat.getTelegramAccount()).isEqualTo("Ліна (@lina)");
        UUID otherGroup = UUID.randomUUID();
        chat.reassignStudent(UUID.randomUUID(), UUID.randomUUID(), otherGroup, "3КІ1", NOW.plusSeconds(5));
        assertThat(chat.getGroupId()).isEqualTo(otherGroup);
        assertThat(chat.getTitle()).isEqualTo("Студент · 3КІ1");

        assertThatThrownBy(() -> ChatBinding.subscriber(100, GROUP, "4КІ1", NOW).linkedBy("x", NOW))
                .isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> ChatBinding.subscriber(100, GROUP, "4КІ1", NOW)
                .reassignStudent(student, account, GROUP, "4КІ1", NOW)).isInstanceOf(IllegalStateException.class);
    }
}
