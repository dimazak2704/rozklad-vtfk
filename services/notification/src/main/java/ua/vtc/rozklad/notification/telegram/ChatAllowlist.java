package ua.vtc.rozklad.notification.telegram;

import java.util.LinkedHashSet;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * {@code app.telegram.chat-allowlist} ({@code TELEGRAM_CHAT_ALLOWLIST}, diploma ROADMAP §5.6): comma-separated chat
 * ids the bot may write to. Empty means no restriction (production); the diploma stand lists only the owner's private
 * chat and the test group, so a copied coursework token never reaches a real teacher, student or group. Every send
 * path (the outbound queue and immediate replies) drops other chats and logs them masked.
 *
 * <p>An entry that is not a chat id stops the start: a typo must not silently lift the restriction.
 */
@Component
public class ChatAllowlist {

    private static final Logger log = LoggerFactory.getLogger(ChatAllowlist.class);

    private final Set<Long> chats;

    public ChatAllowlist(@Value("${app.telegram.chat-allowlist:}") String raw) {
        this.chats = parse(raw);
        if (!chats.isEmpty()) {
            log.info("Telegram restricted to {} allow-listed chat(s)", chats.size());
        }
    }

    /** No restriction. */
    public static ChatAllowlist open() {
        return new ChatAllowlist("");
    }

    static Set<Long> parse(String raw) {
        Set<Long> parsed = new LinkedHashSet<>();
        if (raw == null || raw.isBlank()) {
            return Set.of();
        }
        for (String part : raw.split(",")) {
            String value = part.strip();
            if (value.isEmpty()) {
                continue;
            }
            try {
                long chatId = Long.parseLong(value);
                if (chatId == 0) {
                    throw new NumberFormatException("zero");
                }
                parsed.add(chatId);
            } catch (NumberFormatException e) {
                throw new IllegalStateException("TELEGRAM_CHAT_ALLOWLIST must list chat ids separated by commas; "
                        + "one entry is not a chat id");
            }
        }
        if (parsed.isEmpty()) {
            throw new IllegalStateException("TELEGRAM_CHAT_ALLOWLIST has separators but no chat ids");
        }
        return Set.copyOf(parsed);
    }

    public boolean restricted() {
        return !chats.isEmpty();
    }

    /** Whether the bot may write to {@code chatId}. */
    public boolean permits(long chatId) {
        return chats.isEmpty() || chats.contains(chatId);
    }
}
