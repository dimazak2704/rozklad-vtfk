package ua.vtc.rozklad.notification.bot.menu;

import java.util.Optional;
import java.util.Set;

/**
 * A button of the bot's main keyboard added by a feature (diploma ROADMAP §5.6, lane 0b-3a): later lanes add menu
 * entries («Мої оцінки», «Мої пропуски», «Мій рейтинг», «Налаштування») as new {@code @Component} files in this
 * package instead of editing the bot. {@link BotMenu} collects them, refuses clashes at startup, shows each one only
 * to its audiences and routes the pressed button, the typed label or the command to {@link #open}.
 *
 * <p>A {@link #personal()} item answers with one person's data: it works only in a private chat; asked in a group
 * the bot replies «Доступно лише в особистому чаті з ботом» and shows nothing.
 */
public interface BotMenuItem {

    /** The button text with its emoji, for example «📊 Мої оцінки». */
    String label();

    /**
     * Typed forms that open the item, already normalized ({@link ua.vtc.rozklad.notification.bot.MenuAction#normalize}:
     * lowercase letters, digits and single spaces). The normalized label always matches.
     */
    default Set<String> aliases() {
        return Set.of();
    }

    /** The slash command without the slash ({@code grades}), if the item has one. */
    default Optional<String> command() {
        return Optional.empty();
    }

    /** Whose keyboard shows the item and who may open it. */
    Set<BotAudience> audiences();

    /** Answers with one person's data (grades, absences, rating): private chats only. */
    boolean personal();

    /** Position on the keyboard among the added items (ascending). */
    default int order() {
        return 100;
    }

    /** Opens the item in a private chat of one of its audiences. */
    void open(long chatId, BotAudience audience);
}
