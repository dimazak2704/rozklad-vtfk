package ua.vtc.rozklad.notification.telegram;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.BooleanSupplier;
import org.junit.jupiter.api.Test;
import org.telegram.telegrambots.meta.TelegramUrl;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.bot.BotCommands;
import ua.vtc.rozklad.notification.bot.UpdateDispatcher;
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

    /** Telegram unreachable while the service starts (a deploy during an outage) must not leave the bot deaf. */
    @Test
    void theWebhookIsRegisteredOnceTelegramIsBack() {
        TelegramApi api = mock(TelegramApi.class);
        TelegramApiFailure outage = TelegramApiFailure.network("ConnectException: refused", null);
        when(api.getMe()).thenThrow(outage).thenReturn(new TelegramApi.BotIdentity(7, "scheduler_vtfk_bot", "Розклад"));
        doThrow(outage).doNothing().when(api).setCommands(any(), any());
        doThrow(outage).doNothing().when(api).setWebhook(any(), any(), any());
        TelegramBotRunner runner = new TelegramBotRunner(webhook("https://rozklad.test/hook", "secret"), api,
                mock(ChatBindings.class), null);
        try {
            runner.start();
            await(runner::isReceiving);
            verify(api).setCommands(TelegramApi.CommandScope.GROUP_CHATS, BotCommands.GROUP);
        } finally {
            runner.stop();
        }
        assertThat(runner.isReceiving()).isFalse();
    }

    @Test
    void longPollingStartsOnceTelegramIsBack() throws IOException {
        try (FakeBotApi telegram = new FakeBotApi()) {
            telegram.failures.set(1);
            TelegramBotRunner runner = polling(telegram);
            try {
                runner.start();
                await(runner::isReceiving);
                await(() -> telegram.polls.get() > 0);
            } finally {
                runner.stop();
            }
        }
    }

    /** Telegram came back between setMyCommands and polling: the menus are still set, and polling is not restarted. */
    @Test
    void theMenusAreSetEvenIfPollingStartedFirst() throws IOException {
        try (FakeBotApi telegram = new FakeBotApi()) {
            TelegramApi api = mock(TelegramApi.class);
            when(api.getMe()).thenReturn(new TelegramApi.BotIdentity(7, "scheduler_vtfk_bot", "Розклад"));
            doThrow(TelegramApiFailure.network("ConnectException: refused", null)).doNothing()
                    .when(api).setCommands(any(), any());
            TelegramBotRunner runner = polling(telegram, api);
            try {
                runner.start();
                await(runner::isReceiving);
                verify(api, timeout(20_000)).setCommands(TelegramApi.CommandScope.GROUP_CHATS, BotCommands.GROUP);
                assertThat(runner.isReceiving()).isTrue();
                verify(api).deleteWebhook();
            } finally {
                runner.stop();
            }
        }
    }

    /** A second instance with the same token, or an outage after the start: getUpdates fails again and again. */
    @Test
    void failingPollsAreNotReceivingUntilOneSucceeds() throws IOException {
        try (FakeBotApi telegram = new FakeBotApi()) {
            TelegramBotRunner runner = polling(telegram);
            TelegramApi api = mock(TelegramApi.class);
            when(api.getMe()).thenReturn(new TelegramApi.BotIdentity(7, "scheduler_vtfk_bot", "Розклад"));
            BotStatus status = new BotStatus(POLLING, api, runner, Clock.systemUTC());
            try {
                runner.start();
                await(() -> telegram.polls.get() > 0 && status.status().connected());
                telegram.failures.set(Integer.MAX_VALUE);
                await(() -> !runner.isReceiving());
                assertThat(status.status().connected()).isFalse();
                assertThat(status.status().problem()).startsWith("Бот не отримує повідомлень")
                        .contains("автоматично", "другий");
                telegram.failures.set(0);
                await(() -> status.status().connected());
            } finally {
                runner.stop();
            }
        }
    }

    /** The library cancels its polling for good when the consumer throws, and the status would go on saying «connected». */
    @Test
    void anUpdateTheBotCannotReadIsSkippedAndPollingGoesOn() throws IOException {
        try (FakeBotApi telegram = new FakeBotApi()) {
            UpdateDispatcher dispatcher = mock(UpdateDispatcher.class);
            TelegramApi api = mock(TelegramApi.class);
            when(api.getMe()).thenReturn(new TelegramApi.BotIdentity(7, "scheduler_vtfk_bot", "Розклад"));
            // a press without its author: Telegram never sends one, the bot cannot read it
            telegram.updates.set("""
                    [{"update_id": 1, "callback_query": {"id": "1", "data": "noop"}},
                     {"update_id": 2, "message": {"message_id": 5, "date": 1, "text": "привіт",
                      "from": {"id": 9, "is_bot": false, "first_name": "Т"},
                      "chat": {"id": 9, "type": "private"}}}]""");
            TelegramBotRunner runner = polling(telegram, api, dispatcher);
            try {
                runner.start();
                verify(dispatcher, timeout(20_000)).dispatch(argThat(update -> update.updateId() == 2));
                int answered = telegram.polls.get();
                await(() -> telegram.polls.get() > answered);
            } finally {
                runner.stop();
            }
        }
    }

    private static final TelegramProperties POLLING = new TelegramProperties("123:token", "scheduler_vtfk_bot", null,
            TelegramProperties.Mode.POLLING, null, null, TelegramProperties.Access.BOUND_ONLY, true);

    private static TelegramBotRunner polling(FakeBotApi telegram) {
        TelegramApi api = mock(TelegramApi.class);
        when(api.getMe()).thenReturn(new TelegramApi.BotIdentity(7, "scheduler_vtfk_bot", "Розклад"));
        return polling(telegram, api);
    }

    private static TelegramBotRunner polling(FakeBotApi telegram, TelegramApi api) {
        return polling(telegram, api, null);
    }

    private static TelegramBotRunner polling(FakeBotApi telegram, TelegramApi api, UpdateDispatcher dispatcher) {
        return new TelegramBotRunner(POLLING, api, mock(ChatBindings.class), dispatcher) {
            @Override
            TelegramUrl pollingUrl() {
                return TelegramUrl.builder().schema("http").host("127.0.0.1").port(telegram.port()).build();
            }
        };
    }

    private static TelegramProperties webhook(String url, String secret) {
        return new TelegramProperties("123:token", "scheduler_vtfk_bot", null, TelegramProperties.Mode.WEBHOOK, secret,
                url, TelegramProperties.Access.BOUND_ONLY, true);
    }

    private static void await(BooleanSupplier condition) {
        Instant deadline = Instant.now().plus(Duration.ofSeconds(20));
        while (!condition.getAsBoolean()) {
            assertThat(Instant.now()).as("condition not met within 20 s").isBefore(deadline);
            try {
                Thread.sleep(50);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(e);
            }
        }
    }

    /**
     * deleteWebhook and getUpdates of the Bot API; the next {@code failures} requests get 409, one poll gets
     * {@code updates}.
     */
    private static final class FakeBotApi implements AutoCloseable {

        private final AtomicInteger failures = new AtomicInteger();
        private final AtomicInteger polls = new AtomicInteger();
        private final AtomicReference<String> updates = new AtomicReference<>("[]");
        private final HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);

        FakeBotApi() throws IOException {
            server.createContext("/", exchange -> {
                exchange.getRequestBody().readAllBytes();
                boolean fail = failures.getAndUpdate(left -> left == Integer.MAX_VALUE ? left : Math.max(0, left - 1)) > 0;
                boolean poll = exchange.getRequestURI().getPath().toLowerCase().endsWith("getupdates");
                if (poll && !fail) {
                    polls.incrementAndGet();
                }
                byte[] body = (fail ? "{\"ok\":false,\"error_code\":409,\"description\":\"Conflict\"}"
                        : "{\"ok\":true,\"result\":" + (poll ? updates.getAndSet("[]") : "true") + "}").getBytes(StandardCharsets.UTF_8);
                exchange.getResponseHeaders().set("Content-Type", "application/json");
                exchange.sendResponseHeaders(fail ? 409 : 200, body.length);
                exchange.getResponseBody().write(body);
                exchange.close();
            });
            server.start();
        }

        int port() {
            return server.getAddress().getPort();
        }

        @Override
        public void close() {
            server.stop(0);
        }
    }

    private static TelegramProperties properties(boolean switchedOn) {
        return new TelegramProperties("123:token", "scheduler_vtfk_bot", 1000L, TelegramProperties.Mode.WEBHOOK, null,
                null, TelegramProperties.Access.BOUND_ONLY, switchedOn);
    }

    @Test
    void groupMenuOffersTheMorningScheduleSwitchesAndTheStatus() {
        assertThat(BotCommands.GROUP).extracting(BotCommandSpec::command)
                .containsExactly("today", "tomorrow", "status", "rozklad_on", "rozklad_off", "bind", "help");
        assertThat(BotCommands.GROUP).contains(
                new BotCommandSpec("rozklad_on", "Щоранку надсилати розклад групи"),
                new BotCommandSpec("rozklad_off", "Не надсилати ранковий розклад"));
    }

    /** /cancel works in a private chat (it leaves a wizard), so the menu offers it. */
    @Test
    void privateMenuOffersCancel() {
        assertThat(BotCommands.PRIVATE).contains(new BotCommandSpec("cancel", "Скасувати розпочату дію"));
    }

    /** Everybody else would be refused, so the common menu does not offer them. */
    @Test
    void onlyTheTeachersMenuHasTheTeachersCommands() {
        assertThat(BotCommands.PRIVATE).extracting(BotCommandSpec::command).doesNotContain("mytomorrow", "absence");
        assertThat(BotCommands.TEACHER).containsAll(BotCommands.PRIVATE)
                .extracting(BotCommandSpec::command).startsWith("mytomorrow", "absence");
    }

    @Test
    void everyCommandIsValidForTelegram() {
        for (List<BotCommandSpec> menu : List.of(BotCommands.PRIVATE, BotCommands.TEACHER, BotCommands.GROUP)) {
            assertThat(menu).allSatisfy(spec -> {
                // Bot API: 1–32 символи a-z, 0-9, _; опис 1–256 символів
                assertThat(spec.command()).matches("[a-z0-9_]{1,32}");
                assertThat(spec.description()).hasSizeBetween(1, 256);
            });
        }
    }
}
