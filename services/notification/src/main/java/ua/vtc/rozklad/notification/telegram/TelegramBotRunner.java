package ua.vtc.rozklad.notification.telegram;

import java.time.Duration;
import java.util.List;
import java.util.concurrent.Executors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;
import org.telegram.telegrambots.longpolling.TelegramBotsLongPollingApplication;
import org.telegram.telegrambots.longpolling.util.DefaultGetUpdatesGenerator;
import org.telegram.telegrambots.longpolling.util.TelegramOkHttpClientFactory.DefaultOkHttpClientCreator;
import org.telegram.telegrambots.meta.TelegramUrl;
import org.telegram.telegrambots.meta.api.objects.Update;
import org.telegram.telegrambots.meta.exceptions.TelegramApiException;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.bot.BotCommands;
import ua.vtc.rozklad.notification.bot.BotUpdate;
import ua.vtc.rozklad.notification.bot.UpdateDispatcher;
import ua.vtc.rozklad.notification.config.TelegramProperties;
import ua.vtc.rozklad.notification.telegram.TelegramApi.CommandScope;

/**
 * Starts the bot after the application is up: registers the owner chat, checks the token
 * ({@code getMe}), sets the command menus and starts receiving updates — long polling (default;
 * run only ONE instance per token) or a webhook. Telegram calls run on a separate thread, so a slow
 * Telegram never delays the service start; while Telegram is unreachable the start is repeated there with a
 * growing pause, so an outage during a deploy does not leave the bot deaf until the next restart.
 */
@Component
public class TelegramBotRunner implements SmartLifecycle {

    private static final Logger log = LoggerFactory.getLogger(TelegramBotRunner.class);
    private static final Duration FIRST_RETRY = Duration.ofSeconds(2);
    private static final Duration MAX_RETRY = Duration.ofMinutes(1);

    /** Whether updates reach the bot, for the status page. */
    enum Reception {
        /** The bot is off or stopped, or WEBHOOK has no URL or secret: nothing will change by itself. */
        OFF,
        /** Telegram did not accept the start yet; it is repeated. */
        CONNECTING,
        RECEIVING,
        /** Long polling runs, but its requests fail one after another; the library repeats them. */
        FAILING
    }

    private final TelegramProperties telegram;
    private final TelegramApi api;
    private final ChatBindings bindings;
    private final UpdateDispatcher dispatcher;
    private PerChatExecutor executor;
    private Thread connector;
    private TelegramBotsLongPollingApplication polling;
    private volatile PollBackOff polls;
    private volatile boolean running;
    private volatile Reception reception = Reception.OFF;

    public TelegramBotRunner(TelegramProperties telegram, TelegramApi api, ChatBindings bindings,
                             UpdateDispatcher dispatcher) {
        this.telegram = telegram;
        this.api = api;
        this.bindings = bindings;
        this.dispatcher = dispatcher;
    }

    @Override
    public synchronized void start() {
        running = true;
        if (!telegram.enabled()) {
            // вимкнений бот нічого не пише в базу: чат власника не реєструється, черга Telegram не росте
            log.info("Telegram bot is disabled: {} (documents, e-mail and REST still work)",
                    telegram.switchedOn() ? "TELEGRAM_BOT_TOKEN is empty" : "TELEGRAM_ENABLED is not true");
            return;
        }
        if (telegram.hasOwnerChat()) {
            bindings.ensureOwnerAdminChat(telegram.ownerChatId());
        }
        executor = new PerChatExecutor();
        if (telegram.mode() == TelegramProperties.Mode.POLLING || webhookConfigured()) {
            reception = Reception.CONNECTING;
        }
        if (telegram.mode() == TelegramProperties.Mode.WEBHOOK && blank(telegram.webhookUrl())) {
            log.warn("TELEGRAM_MODE=WEBHOOK without TELEGRAM_WEBHOOK_URL: the bot sends, but receives no updates");
        } else if (telegram.mode() == TelegramProperties.Mode.WEBHOOK && blank(telegram.webhookSecret())) {
            log.error("TELEGRAM_WEBHOOK_SECRET is empty: refusing to register an unauthenticated webhook");
        }
        connector = Thread.ofVirtual().name("telegram-startup").start(this::connect);
    }

    private void connect() {
        boolean identified = false;
        boolean commandsSet = false;
        boolean receiving = false;
        Duration pause = FIRST_RETRY;
        while (!stopped()) {
            try {
                identified = identified || identify();
                commandsSet = commandsSet || registerCommands();
                receiving = receiving || switch (telegram.mode()) {
                    case POLLING -> startPolling();
                    case WEBHOOK -> !webhookConfigured() || registerWebhook();
                };
                if (identified && commandsSet && receiving) {
                    return;
                }
            } catch (RuntimeException e) {
                // an unexpected failure must not end the only thread that can start the bot
                log.error("Telegram start failed: {}", e.toString());
            }
            log.warn("Telegram did not accept the whole start, next attempt in {} s", pause.toSeconds());
            try {
                Thread.sleep(pause);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return; // the service is stopping
            }
            pause = pause.multipliedBy(2).compareTo(MAX_RETRY) > 0 ? MAX_RETRY : pause.multipliedBy(2);
        }
    }

    /** {@link #stop()} came, perhaps while Telegram was answering (the call may have eaten the interrupt). */
    private synchronized boolean stopped() {
        return !running || connector != Thread.currentThread();
    }

    private boolean identify() {
        try {
            TelegramApi.BotIdentity me = api.getMe();
            log.info("Telegram bot @{} connected (mode {}, access {})", me.username(), telegram.mode(),
                    telegram.access());
            return true;
        } catch (TelegramApiFailure failure) {
            log.warn("Telegram getMe failed: {}", failure.getMessage());
            return false;
        }
    }

    private boolean registerCommands() {
        try {
            api.setCommands(CommandScope.PRIVATE_CHATS, BotCommands.PRIVATE);
            api.setCommands(CommandScope.GROUP_CHATS, BotCommands.GROUP);
            return true;
        } catch (TelegramApiFailure failure) {
            log.warn("Bot commands not registered: {}", failure.getMessage());
            return false;
        }
    }

    /** Telegram is called without the lock: a slow answer must not hold {@link #stop()}. */
    private boolean startPolling() {
        try {
            // активний вебхук блокує getUpdates (409), тож у режимі POLLING його прибираємо
            api.deleteWebhook();
        } catch (TelegramApiFailure failure) {
            log.warn("deleteWebhook failed: {}", failure.getMessage());
        }
        PollBackOff backOff = new PollBackOff();
        TelegramBotsLongPollingApplication application = new TelegramBotsLongPollingApplication(JsonMapper::new,
                new DefaultOkHttpClientCreator(), Executors::newSingleThreadScheduledExecutor, () -> backOff);
        try {
            application.registerBot(telegram.botToken(), this::pollingUrl,
                    new DefaultGetUpdatesGenerator(UpdateMapper.ALLOWED_UPDATES), this::consume);
        } catch (TelegramApiException e) {
            log.warn("Telegram long polling could not start: {}", e.getMessage());
            close(application);
            return false;
        }
        synchronized (this) {
            if (!stopped()) {
                polls = backOff;
                polling = application;
                reception = Reception.RECEIVING;
                log.info("Telegram long polling started");
                return true;
            }
        }
        close(application); // stopped while Telegram was answering
        return true;
    }

    /** Bot API host of the long polling library (tests answer from their own server). */
    TelegramUrl pollingUrl() {
        return TelegramUrl.DEFAULT_URL;
    }

    /** Without the URL the bot only sends; without the secret anybody could post updates, so it is not registered. */
    private boolean webhookConfigured() {
        return !blank(telegram.webhookUrl()) && !blank(telegram.webhookSecret());
    }

    private boolean registerWebhook() {
        try {
            api.setWebhook(telegram.webhookUrl(), telegram.webhookSecret(), UpdateMapper.ALLOWED_UPDATES);
        } catch (TelegramApiFailure failure) {
            log.warn("Telegram webhook registration failed: {}", failure.getMessage());
            return false;
        }
        synchronized (this) {
            if (!stopped()) {
                reception = Reception.RECEIVING;
                log.info("Telegram webhook registered");
            }
        }
        return true;
    }

    /**
     * Long polling batch (webhook updates go through {@link #submit}). An exception from here would cancel the
     * library's polling for good without a word, so an update that cannot be read is skipped.
     */
    void consume(List<Update> updates) {
        for (Update update : updates) {
            try {
                UpdateMapper.map(update).ifPresent(this::submit);
            } catch (RuntimeException e) {
                // лише номер і клас винятку: у тексті винятку може бути повідомлення людини
                log.warn("Telegram update {} skipped: {}", update.getUpdateId(), e.getClass().getName());
            }
        }
    }

    public void submit(BotUpdate update) {
        PerChatExecutor current = executor;
        if (current == null) {
            log.warn("Update {} dropped: the bot is not running", update.updateId());
            return;
        }
        current.submit(update.orderingKey(), () -> dispatcher.dispatch(update));
    }

    /** Updates are being received (polling answers or the webhook is registered). */
    public boolean isReceiving() {
        return reception() == Reception.RECEIVING;
    }

    Reception reception() {
        PollBackOff current = polls;
        return reception == Reception.RECEIVING && current != null && current.failing() ? Reception.FAILING : reception;
    }

    @Override
    public synchronized void stop() {
        running = false;
        reception = Reception.OFF;
        if (connector != null) {
            connector.interrupt();
            connector = null;
        }
        if (polling != null) {
            close(polling);
            log.info("Telegram long polling stopped");
            polling = null;
            polls = null;
        }
        if (executor != null) {
            executor.close();
            executor = null;
        }
    }

    @Override
    public boolean isRunning() {
        return running;
    }

    private static void close(TelegramBotsLongPollingApplication application) {
        try {
            application.close();
        } catch (Exception e) {
            log.warn("Telegram long polling did not stop cleanly: {}", e.getMessage());
        }
    }

    private static boolean blank(String value) {
        return value == null || value.isBlank();
    }
}
