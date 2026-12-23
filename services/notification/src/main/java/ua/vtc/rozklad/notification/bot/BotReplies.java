package ua.vtc.rozklad.notification.bot;

import java.time.Duration;
import java.util.List;
import java.util.Optional;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.delivery.RateLimiter;
import ua.vtc.rozklad.notification.shared.ChatIds;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup.InlineKeyboard;
import ua.vtc.rozklad.notification.telegram.TelegramApi;
import ua.vtc.rozklad.notification.telegram.TelegramApi.BotCommandSpec;
import ua.vtc.rozklad.notification.telegram.TelegramApi.InlineArticle;
import ua.vtc.rozklad.notification.telegram.TelegramApiFailure;
import ua.vtc.rozklad.notification.text.Html;

/**
 * Immediate answers to a user's action (pushes go through the outbound queue instead). Takes the
 * same rate-limit tokens as the queue, splits long texts, waits once on 429. A failed reply is
 * logged: the user simply sees no answer and can repeat the action.
 */
@Component
public class BotReplies {

    private static final Logger log = LoggerFactory.getLogger(BotReplies.class);
    private static final Duration MAX_WAIT = Duration.ofSeconds(3);
    private static final int MAX_RETRY_AFTER_SECONDS = 10;
    private static final int INLINE_CACHE_SECONDS = 60;
    /** Bot API limit of a callback answer; Telegram refuses a longer one and the user would see nothing. */
    private static final int MAX_CALLBACK_ANSWER = 200;

    private final TelegramApi telegram;
    private final RateLimiter limiter;

    public BotReplies(TelegramApi telegram, RateLimiter limiter) {
        this.telegram = telegram;
        this.limiter = limiter;
    }

    /** @return id of the (last) sent message */
    public Optional<Long> send(long chatId, String html, ReplyMarkup markup) {
        List<String> parts = Html.split(html, Html.MAX_MESSAGE);
        Optional<Long> last = Optional.empty();
        for (int i = 0; i < parts.size(); i++) {
            String part = parts.get(i);
            ReplyMarkup partMarkup = i == parts.size() - 1 ? markup : null;
            last = call(chatId, () -> telegram.sendText(chatId, part, partMarkup).messageId());
        }
        return last;
    }

    /**
     * Shows a new state in an existing message (wizards, navigation). A temporary failure repeats the edit once.
     * If the message cannot be edited (too old, deleted, text too long), the state is sent as a new message.
     *
     * @return id of the message that shows the state
     */
    public long edit(long chatId, long messageId, String html, InlineKeyboard keyboard) {
        if (html.length() > Html.MAX_MESSAGE) {
            return send(chatId, html, keyboard).orElse(messageId);
        }
        throttle(chatId);
        Optional<TelegramApiFailure> failure = tryEdit(chatId, messageId, html, keyboard);
        if (failure.filter(BotReplies::isTemporary).isPresent()) {
            // повторна правка безпечна: якщо перша таки дійшла, Telegram відповість «message is not modified»
            if (failure.get().isRateLimited()) {
                sleep(Duration.ofSeconds(failure.get().retryAfterSeconds()));
            }
            failure = tryEdit(chatId, messageId, html, keyboard);
        }
        if (failure.isEmpty()) {
            return messageId;
        }
        log.debug("Edit in chat {} failed ({}), sending a new message", ChatIds.mask(chatId),
                failure.get().getMessage());
        return send(chatId, html, keyboard).orElse(messageId);
    }

    /** @return why the message does not show the state; empty when it does */
    private Optional<TelegramApiFailure> tryEdit(long chatId, long messageId, String html, InlineKeyboard keyboard) {
        try {
            telegram.editText(chatId, messageId, html, keyboard);
            return Optional.empty();
        } catch (TelegramApiFailure failure) {
            return failure.isMessageNotModified() ? Optional.empty() : Optional.of(failure);
        }
    }

    /** Telegram did not answer, failed itself or asked to wait a little: the same call may succeed now. */
    private static boolean isTemporary(TelegramApiFailure failure) {
        return failure.isUnanswered() || failure.isServerError() || asksForAShortWait(failure);
    }

    private static boolean asksForAShortWait(TelegramApiFailure failure) {
        return failure.isRateLimited() && failure.retryAfterSeconds() != null
                && failure.retryAfterSeconds() <= MAX_RETRY_AFTER_SECONDS;
    }

    /** Takes the buttons off a message, its text stays; nothing to do for a message without them or a deleted one. */
    public void removeButtons(long chatId, long messageId) {
        throttle(chatId);
        try {
            telegram.removeButtons(chatId, messageId);
        } catch (TelegramApiFailure failure) {
            log.debug("Buttons in chat {} not removed: {}", ChatIds.mask(chatId), failure.getMessage());
        }
    }

    /**
     * The command menu of one chat; an empty list brings the common one back. Nothing is sent to the chat, so it takes
     * no rate-limit token.
     *
     * @return false when Telegram did not take it
     */
    public boolean setCommands(long chatId, List<BotCommandSpec> commands) {
        try {
            telegram.setChatCommands(chatId, commands);
            return true;
        } catch (TelegramApiFailure failure) {
            log.warn("Command menu of chat {} not changed: {}", ChatIds.mask(chatId), failure.getMessage());
            return false;
        }
    }

    public void answer(String callbackId) {
        answer(callbackId, null, false);
    }

    public void answer(String callbackId, String text) {
        answer(callbackId, text, false);
    }

    public void alert(String callbackId, String text) {
        answer(callbackId, text, true);
    }

    /** Inline results, cached by Telegram for this user for a minute. */
    public void answerInline(String queryId, List<InlineArticle> articles) {
        answerInline(queryId, articles, INLINE_CACHE_SECONDS);
    }

    /** An answer Telegram must not cache: access denied or core down (a later query may get results). */
    public void answerInlineUncached(String queryId, List<InlineArticle> articles) {
        answerInline(queryId, articles, 0);
    }

    private void answerInline(String queryId, List<InlineArticle> articles, int cacheSeconds) {
        try {
            telegram.answerInlineQuery(queryId, articles, cacheSeconds);
        } catch (TelegramApiFailure failure) {
            log.warn("Inline answer failed: {}", failure.getMessage());
        }
    }

    private void answer(String callbackId, String text, boolean alert) {
        try {
            telegram.answerCallback(callbackId, text == null || text.length() <= MAX_CALLBACK_ANSWER ? text
                    : text.substring(0, MAX_CALLBACK_ANSWER - 1) + "…", alert);
        } catch (TelegramApiFailure failure) {
            // запит міг застаріти (Telegram чекає відповідь ~15 с) — на дію користувача це не впливає
            log.debug("Callback answer failed: {}", failure.getMessage());
        }
    }

    private <T> Optional<T> call(long chatId, Supplier<T> call) {
        throttle(chatId);
        try {
            return Optional.ofNullable(call.get());
        } catch (TelegramApiFailure failure) {
            if (asksForAShortWait(failure)) {
                sleep(Duration.ofSeconds(failure.retryAfterSeconds()));
                try {
                    return Optional.ofNullable(call.get());
                } catch (TelegramApiFailure again) {
                    failure = again;
                }
            }
            log.warn("Reply to chat {} failed: {}", ChatIds.mask(chatId), failure.getMessage());
            return Optional.empty();
        }
    }

    private void throttle(long chatId) {
        Duration wait = limiter.tryAcquire(chatId);
        if (!wait.isZero() && wait.compareTo(MAX_WAIT) <= 0) {
            sleep(wait);
            limiter.tryAcquire(chatId);
        }
    }

    private static void sleep(Duration duration) {
        try {
            Thread.sleep(duration);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
