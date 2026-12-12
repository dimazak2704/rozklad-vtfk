package ua.vtc.rozklad.notification.bot.menu;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.bot.BindingFlow;
import ua.vtc.rozklad.notification.bot.BotReplies;
import ua.vtc.rozklad.notification.bot.BotTexts;
import ua.vtc.rozklad.notification.bot.BotUpdate.ChatKind;
import ua.vtc.rozklad.notification.bot.BotUpdate.ChatMessage;
import ua.vtc.rozklad.notification.bot.BotUpdate.ChatRef;
import ua.vtc.rozklad.notification.bot.ChatAccess;
import ua.vtc.rozklad.notification.bot.ChatAdmins;
import ua.vtc.rozklad.notification.bot.Command;
import ua.vtc.rozklad.notification.bot.GroupChats;
import ua.vtc.rozklad.notification.bot.ScheduleViews;
import ua.vtc.rozklad.notification.config.TelegramProperties;

/**
 * The {@link BotMenuItem} SPI: items appear only on their audiences' keyboards, typed text and commands find them,
 * clashes stop the start, and a personal menu asked in a group gets only the «private chat» hint.
 */
class BotMenuTest {

    private static final long GROUP_CHAT = -100777;

    private final ChatBindings bindings = mock(ChatBindings.class);

    @Test
    void anItemIsAddedToItsAudiencesKeyboardsOnly() {
        BotMenu menu = new BotMenu(List.of(grades(), settings()), bindings);

        List<List<String>> student = menu.keyboard(BotAudience.STUDENT).rows();
        assertThat(student).endsWith(List.of("📊 Мої оцінки", "⚙️ Налаштування"));
        assertThat(menu.keyboard(BotAudience.TEACHER).rows().stream().flatMap(List::stream))
                .contains("⚙️ Налаштування").doesNotContain("📊 Мої оцінки");
        // the built-in keyboard is unchanged for a guest without items
        assertThat(menu.keyboard(BotAudience.GUEST)).isEqualTo(BotTexts.mainMenu(false));
    }

    @Test
    void typedTextButtonsAndCommandsFindTheItem() {
        TestItem grades = grades();
        BotMenu menu = new BotMenu(List.of(grades), bindings);

        assertThat(menu.match("📊 Мої оцінки")).contains(grades);
        assertThat(menu.match("мої  ОЦІНКИ!")).contains(grades);
        assertThat(menu.match("оцінки")).contains(grades);
        assertThat(menu.match(Command.parse("/grades").orElseThrow())).contains(grades);
        assertThat(menu.matchLabel("розкажи про мої оцінки")).isEmpty();
        assertThat(menu.matchLabel(" 📊 Мої оцінки ")).contains(grades);
    }

    @Test
    void theAudienceOfAPrivateChatComesFromItsBinding() {
        BotMenu menu = new BotMenu(List.of(), bindings);
        when(bindings.teacherBinding(anyLong())).thenReturn(Optional.empty());
        assertThat(menu.audienceOf(501)).isEqualTo(BotAudience.GUEST);
    }

    @Test
    void clashesWithBuiltInButtonsCommandsOrOtherItemsStopTheStart() {
        assertThatThrownBy(() -> new BotMenu(List.of(new TestItem("📅 Сьогодні", Set.of(), null,
                Set.of(BotAudience.STUDENT), true)), bindings)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new BotMenu(List.of(new TestItem("📊 Мої оцінки", Set.of(), "today",
                Set.of(BotAudience.STUDENT), true)), bindings)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new BotMenu(List.of(grades(), new TestItem("📈 Оцінки", Set.of(), "marks",
                Set.of(BotAudience.STUDENT), true)), bindings)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new BotMenu(List.of(new TestItem("🎓 Рейтинг", Set.of(), "Мій рейтинг",
                Set.of(BotAudience.STUDENT), true)), bindings)).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(() -> new BotMenu(List.of(new TestItem("🎓 Рейтинг", Set.of(), null, Set.of(), true)),
                bindings)).isInstanceOf(IllegalStateException.class);
    }

    @Test
    void aMenuAskedInAGroupAnswersOnlyWithThePrivateChatHint() {
        TestItem grades = grades();
        BotMenu menu = new BotMenu(List.of(grades), bindings);
        ChatAccess access = mock(ChatAccess.class);
        when(access.mayTalkTo(GROUP_CHAT)).thenReturn(true);
        BotReplies replies = mock(BotReplies.class);
        GroupChats groups = new GroupChats(access, replies, mock(ScheduleViews.class), mock(BindingFlow.class),
                bindings, mock(ChatAdmins.class), new TelegramProperties("123:token", "scheduler_vtfk_bot", null,
                TelegramProperties.Mode.POLLING, null, null, TelegramProperties.Access.BOUND_ONLY, true), menu);

        groups.onMessage(inGroup("/grades@scheduler_vtfk_bot"));
        groups.onMessage(inGroup("📊 Мої оцінки"));
        // chatter that mentions the words is not a request
        groups.onMessage(inGroup("а де мої оцінки?"));
        groups.onMessage(inGroup("/grades@other_bot"));

        verify(replies, times(2)).send(GROUP_CHAT, BotMenu.PRIVATE_ONLY, null);
        assertThat(grades.opened).isEmpty();
    }

    @Test
    void anUnboundGroupGetsNoHintAtAll() {
        BotMenu menu = new BotMenu(List.of(grades()), bindings);
        ChatAccess access = mock(ChatAccess.class);
        BotReplies replies = mock(BotReplies.class);
        GroupChats groups = new GroupChats(access, replies, mock(ScheduleViews.class), mock(BindingFlow.class),
                bindings, mock(ChatAdmins.class), new TelegramProperties("123:token", "scheduler_vtfk_bot", null,
                TelegramProperties.Mode.POLLING, null, null, TelegramProperties.Access.BOUND_ONLY, true), menu);

        groups.onMessage(inGroup("/grades"));
        groups.onMessage(inGroup("📊 Мої оцінки"));

        verify(replies, never()).send(GROUP_CHAT, BotMenu.PRIVATE_ONLY, null);
    }

    private static ChatMessage inGroup(String text) {
        return new ChatMessage(1, new ChatRef(GROUP_CHAT, ChatKind.GROUP, "Чат 4КІ1"), 42, 2, text);
    }

    private static TestItem grades() {
        return new TestItem("📊 Мої оцінки", Set.of("оцінки"), "grades", Set.of(BotAudience.STUDENT), true);
    }

    private static TestItem settings() {
        return new TestItem("⚙️ Налаштування", Set.of(), "settings",
                Set.of(BotAudience.STUDENT, BotAudience.TEACHER), false);
    }

    /** A menu entry as a later lane would write it. */
    private static final class TestItem implements BotMenuItem {

        final List<Long> opened = new ArrayList<>();
        private final String label;
        private final Set<String> aliases;
        private final String command;
        private final Set<BotAudience> audiences;
        private final boolean personal;

        TestItem(String label, Set<String> aliases, String command, Set<BotAudience> audiences, boolean personal) {
            this.label = label;
            this.aliases = aliases;
            this.command = command;
            this.audiences = audiences;
            this.personal = personal;
        }

        @Override
        public String label() {
            return label;
        }

        @Override
        public Set<String> aliases() {
            return aliases;
        }

        @Override
        public Optional<String> command() {
            return Optional.ofNullable(command);
        }

        @Override
        public Set<BotAudience> audiences() {
            return audiences;
        }

        @Override
        public boolean personal() {
            return personal;
        }

        @Override
        public void open(long chatId, BotAudience audience) {
            opened.add(chatId);
        }
    }
}
