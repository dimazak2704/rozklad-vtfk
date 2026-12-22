package ua.vtc.rozklad.notification.bot;

import jakarta.annotation.PreDestroy;
import java.time.Duration;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.binding.TeacherChatUnlinked;
import ua.vtc.rozklad.notification.config.TelegramProperties;
import ua.vtc.rozklad.notification.shared.ChatIds;
import ua.vtc.rozklad.notification.substitution.SubstitutionDeliveries;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup;

/**
 * What only the chat of a linked teacher shows: «Мої пари завтра» and «Відсутність» on the keyboard and the same two
 * commands in the menu. They come with the binding and go with it. Telegram keeps a keyboard until the bot sends
 * another one, so an unlinked chat gets a short message with the keyboard it keeps; an unfinished absence form and the
 * requests that still waited for an answer there lose their buttons too. If Telegram does not take that message, a
 * press of an old button brings the right keyboard later ({@link #refuse}).
 */
@Component
public class TeacherMenu {

    private static final Logger log = LoggerFactory.getLogger(TeacherMenu.class);

    private final ChatBindings bindings;
    private final ChatAccess access;
    private final DialogStore dialogs;
    private final BotReplies replies;
    private final SubstitutionDeliveries substitutions;
    private final TelegramProperties telegram;
    /** Chats whose menu has the teacher's commands for sure: Telegram took them since the service started. */
    private final Set<Long> withCommands = ConcurrentHashMap.newKeySet();
    /** One thread: many teachers unlinked at once are told one after another, within Telegram's limits. */
    private final ExecutorService background = Executors.newSingleThreadExecutor(
            Thread.ofVirtual().name("telegram-teacher-menu").factory());

    public TeacherMenu(ChatBindings bindings, ChatAccess access, DialogStore dialogs, BotReplies replies,
                       SubstitutionDeliveries substitutions, TelegramProperties telegram) {
        this.bindings = bindings;
        this.access = access;
        this.dialogs = dialogs;
        this.replies = replies;
        this.substitutions = substitutions;
        this.telegram = telegram;
    }

    /** The chat is a teacher's: his commands appear in its menu. */
    void show(long chatId) {
        if (!withCommands.contains(chatId) && replies.setCommands(chatId, BotCommands.TEACHER)) {
            withCommands.add(chatId);
        }
    }

    /** A chat linked before the menu knew teachers, or while Telegram was down, gets its commands with its next message. */
    void refresh(long chatId) {
        if (!withCommands.contains(chatId) && bindings.teacherBinding(chatId).isPresent()) {
            show(chatId);
        }
    }

    /** A teacher's action in a chat that is not a teacher's, or no longer is. */
    void refuse(long chatId) {
        replies.send(chatId, BotTexts.TEACHERS_ONLY, BotTexts.mainMenu(false));
        hideCommands(chatId);
    }

    /** The chat has just stopped being a teacher's; {@code text} tells it why. */
    void takeAway(long chatId, String text) {
        ReplyMarkup keyboard = access.mayTalkTo(chatId) ? BotTexts.mainMenu(false) : new ReplyMarkup.RemoveKeyboard();
        replies.send(chatId, text, keyboard);
        hideCommands(chatId);
        dialogs.get(chatId).filter(dialog -> dialog.mode() == Dialog.Mode.ABSENCE).ifPresent(form -> {
            dialogs.clear(chatId);
            if (form.messageId() != null) {
                replies.removeButtons(chatId, form.messageId());
            }
        });
        substitutions.forgetOpenMessages(chatId).forEach(messageId -> replies.removeButtons(chatId, messageId));
    }

    /** In the background: neither the web request nor the event consumer waits for Telegram. */
    @TransactionalEventListener
    void onUnlinked(TeacherChatUnlinked event) {
        if (!telegram.enabled()) {
            return;
        }
        long chatId = event.chatId();
        background.execute(() -> {
            try {
                if (bindings.teacherBinding(chatId).isEmpty()) {
                    takeAway(chatId, BotTexts.teacherUnlinked(event.mayLinkAgain()));
                }
            } catch (RuntimeException e) {
                log.warn("Teacher's buttons in chat {} not taken away: {}", ChatIds.mask(chatId), e.toString());
            }
        });
    }

    /** Waits until the chats unlinked so far were told (one thread: a marker task runs after them). */
    public boolean awaitIdle(Duration timeout) {
        try {
            background.submit(() -> { }).get(timeout.toMillis(), TimeUnit.MILLISECONDS);
            return true;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        } catch (ExecutionException | TimeoutException | RejectedExecutionException e) {
            return false;
        }
    }

    @PreDestroy
    void shutdown() {
        awaitIdle(Duration.ofSeconds(5));
        background.shutdownNow();
    }

    private void hideCommands(long chatId) {
        withCommands.remove(chatId);
        replies.setCommands(chatId, List.of());
    }
}
