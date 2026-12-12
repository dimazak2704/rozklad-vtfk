package ua.vtc.rozklad.notification.telegram;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

import java.util.List;
import org.junit.jupiter.api.Test;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.config.TelegramProperties;
import ua.vtc.rozklad.notification.telegram.TelegramApi.BotCommandSpec;

/** Command menus (what Telegram shows after «/» and accepts in {@code setMyCommands}) and the start. */
class TelegramBotRunnerTest {

    @Test
    void aSwitchedOffBotWritesNothingNotEvenTheOwnerChat() {
        ChatBindings bindings = mock(ChatBindings.class);
        TelegramApi api = mock(TelegramApi.class);
        TelegramBotRunner runner = new TelegramBotRunner(properties(false), api, bindings, null);
        runner.start();
        verifyNoInteractions(bindings, api);
        assertThat(runner.isReceiving()).isFalse();
        runner.stop();
    }

    private static TelegramProperties properties(boolean switchedOn) {
        return new TelegramProperties("123:token", "scheduler_vtfk_bot", 1000L, TelegramProperties.Mode.WEBHOOK, null,
                null, TelegramProperties.Access.BOUND_ONLY, switchedOn);
    }

    @Test
    void groupMenuOffersTheMorningScheduleSwitchesAndTheStatus() {
        assertThat(TelegramBotRunner.GROUP_COMMANDS).extracting(BotCommandSpec::command)
                .containsExactly("today", "tomorrow", "status", "rozklad_on", "rozklad_off", "bind", "help");
        assertThat(TelegramBotRunner.GROUP_COMMANDS).contains(
                new BotCommandSpec("rozklad_on", "Щоранку надсилати розклад групи"),
                new BotCommandSpec("rozklad_off", "Не надсилати ранковий розклад"));
    }

    @Test
    void privateMenuOffersStopForStudentChats() {
        assertThat(TelegramBotRunner.PRIVATE_COMMANDS).extracting(BotCommandSpec::command).contains("stop")
                .last().isEqualTo("help");
    }

    @Test
    void everyCommandIsValidForTelegram() {
        for (List<BotCommandSpec> menu : List.of(TelegramBotRunner.PRIVATE_COMMANDS, TelegramBotRunner.GROUP_COMMANDS)) {
            assertThat(menu).allSatisfy(spec -> {
                // Bot API: 1–32 символи a-z, 0-9, _; опис 1–256 символів
                assertThat(spec.command()).matches("[a-z0-9_]{1,32}");
                assertThat(spec.description()).hasSizeBetween(1, 256);
            });
        }
    }
}
