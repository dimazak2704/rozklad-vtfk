package ua.vtc.rozklad.notification.bot;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Duration;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import ua.vtc.rozklad.notification.support.FakeTelegramClient;
import ua.vtc.rozklad.notification.support.FakeTelegramClient.Edit;
import ua.vtc.rozklad.notification.support.FakeTelegramClient.Sent;
import ua.vtc.rozklad.notification.telegram.TelegramApiFailure;

/** Edits Telegram refused: a second message appears only when the first one really cannot be edited. */
class BotRepliesTest {

    private static final long CHAT = 7;
    private static final long MESSAGE = 55;

    private final FakeTelegramClient telegram = new FakeTelegramClient();
    private final BotReplies replies = new BotReplies(telegram, chatId -> Duration.ZERO);

    static List<TelegramApiFailure> temporary() {
        return List.of(new TelegramApiFailure(429, "Too Many Requests: retry after 1", 1, null, null),
                new TelegramApiFailure(502, "Bad Gateway", null, null, null),
                TelegramApiFailure.unanswered("SocketTimeoutException: timeout", null));
    }

    @ParameterizedTest
    @MethodSource("temporary")
    void aTemporaryFailureRepeatsTheEdit(TelegramApiFailure failure) {
        telegram.failNext(failure);

        assertThat(replies.edit(CHAT, MESSAGE, "новий стан", null)).isEqualTo(MESSAGE);

        assertThat(telegram.editsIn(CHAT)).extracting(Edit::messageId).containsExactly(MESSAGE);
        assertThat(telegram.sentTo(CHAT)).isEmpty();
    }

    /** The unanswered edit had reached Telegram after all, so its repeat finds nothing to change. */
    @Test
    void anUnansweredEditThatWasAppliedIsNotPostedAgain() {
        telegram.failNext(TelegramApiFailure.unanswered("SocketTimeoutException: timeout", null));
        telegram.failNext(new TelegramApiFailure(400, "Bad Request: message is not modified", null, null, null));

        assertThat(replies.edit(CHAT, MESSAGE, "новий стан", null)).isEqualTo(MESSAGE);

        assertThat(telegram.sentTo(CHAT)).isEmpty();
    }

    @Test
    void theSecondFailureFallsBackToANewMessage() {
        telegram.failNext(new TelegramApiFailure(502, "Bad Gateway", null, null, null));
        telegram.failNext(new TelegramApiFailure(502, "Bad Gateway", null, null, null));

        long shownIn = replies.edit(CHAT, MESSAGE, "новий стан", null);

        assertThat(telegram.editsIn(CHAT)).isEmpty();
        assertThat(telegram.sentTo(CHAT)).extracting(Sent::messageId).containsExactly(shownIn);
    }

    @Test
    void aMessageThatCannotBeEditedIsReplacedAtOnce() {
        telegram.failNext(new TelegramApiFailure(400, "Bad Request: message can't be edited", null, null, null));

        long shownIn = replies.edit(CHAT, MESSAGE, "новий стан", null);

        assertThat(telegram.editsIn(CHAT)).isEmpty();
        assertThat(telegram.sentTo(CHAT)).extracting(Sent::messageId).containsExactly(shownIn);
    }
}
