package ua.vtc.rozklad.notification.email;

import java.util.Arrays;
import java.util.List;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.config.TelegramProperties;

/**
 * The kinds of letters as this instance offers them: which are listed on the settings page and which are on by
 * default depends on whether the Telegram bot is on ({@link EmailKind#availableWith}, {@link EmailKind#defaultOn(boolean)}).
 */
@Component
public class EmailKinds {

    private final boolean telegram;

    @Autowired
    public EmailKinds(TelegramProperties telegram) {
        this(telegram.enabled());
    }

    private EmailKinds(boolean telegram) {
        this.telegram = telegram;
    }

    /** For tests: the kinds with the bot on or off. */
    public static EmailKinds withTelegram(boolean telegram) {
        return new EmailKinds(telegram);
    }

    public boolean telegram() {
        return telegram;
    }

    public boolean defaultOn(EmailKind kind) {
        return kind.defaultOn(telegram);
    }

    /** Shown on the settings page and accepted when saved. */
    public boolean listed(EmailKind kind) {
        return kind.listed() && kind.availableWith(telegram);
    }

    public List<EmailKind> listedFor(EmailAudience audience) {
        return Arrays.stream(EmailKind.values()).filter(kind -> listed(kind) && kind.audience() == audience).toList();
    }
}
