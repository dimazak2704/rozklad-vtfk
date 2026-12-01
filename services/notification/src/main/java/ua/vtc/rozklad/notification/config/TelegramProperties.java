package ua.vtc.rozklad.notification.config;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.boot.context.properties.bind.Name;
import org.springframework.validation.annotation.Validated;

/**
 * Telegram bot settings ({@code app.telegram.*}). The bot works only when it is switched on
 * ({@code switchedOn}, property {@code app.telegram.enabled}, env {@code TELEGRAM_ENABLED}, off by default: the
 * coursework runs with e-mail as the only push channel, the bot belongs to the diploma) and a token is set. Off,
 * the service still renders documents and sends letters. Token and webhook secret are never logged. Switched on
 * without a token the service does not start: core shows the bot to the web from {@code TELEGRAM_ENABLED} alone
 * ({@code features.telegram}), so a switch without a token would promise a bot that never answers.
 *
 * @param ownerChatId   chat for {@code POST /api/notify/test}; registered as ADMIN_CHAT on startup
 * @param mode          POLLING (default) or WEBHOOK
 * @param webhookSecret value of {@code X-Telegram-Bot-Api-Secret-Token} in WEBHOOK mode
 * @param webhookUrl    public HTTPS URL of {@code /api/notify/telegram/webhook}; empty ⇒ the webhook
 *                      is not registered (updates are not received)
 * @param access        who the bot talks to: BOUND_ONLY (owner chat and chats bound through the
 *                      system) or OPEN (anyone who writes to the bot)
 * @param switchedOn    {@code app.telegram.enabled}: the bot is wanted at all (default false)
 */
@Validated
@ConfigurationProperties("app.telegram")
public record TelegramProperties(String botToken, @NotBlank String botUsername, Long ownerChatId, @NotNull Mode mode,
                                 String webhookSecret, String webhookUrl,
                                 @DefaultValue("BOUND_ONLY") @NotNull Access access,
                                 @Name("enabled") @DefaultValue("false") boolean switchedOn) {

    public enum Mode {
        POLLING,
        WEBHOOK
    }

    public enum Access {
        BOUND_ONLY,
        OPEN
    }

    /** The bot is switched on and has a token: it polls (or takes the webhook), sends and queues messages. */
    public boolean enabled() {
        return switchedOn && hasToken();
    }

    /** Bean validation at startup: {@code TELEGRAM_ENABLED=true} needs {@code TELEGRAM_BOT_TOKEN}. */
    @AssertTrue(message = "TELEGRAM_ENABLED=true needs TELEGRAM_BOT_TOKEN: set the token or switch the bot off")
    public boolean isTokenSetWhenSwitchedOn() {
        return !switchedOn || hasToken();
    }

    public boolean hasToken() {
        return botToken != null && !botToken.isBlank();
    }

    public boolean hasOwnerChat() {
        return ownerChatId != null;
    }

    public boolean isOwnerChat(long chatId) {
        return ownerChatId != null && ownerChatId == chatId;
    }

    /** {@code https://t.me/scheduler_vtfk_bot}. */
    public String botLink() {
        return "https://t.me/" + botUsername;
    }

    @Override
    public String toString() {
        return "TelegramProperties[enabled=" + switchedOn + ", botToken=" + (hasToken() ? "***" : "<empty>") + ", botUsername=" + botUsername
                + ", ownerChatId=" + (ownerChatId == null ? "<empty>" : "***") + ", mode=" + mode
                + ", webhookSecret=***, webhookUrl=" + (webhookUrl == null || webhookUrl.isBlank() ? "<empty>" : "***")
                + ", access=" + access + "]";
    }
}
