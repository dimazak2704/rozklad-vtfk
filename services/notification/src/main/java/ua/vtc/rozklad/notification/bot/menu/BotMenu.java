package ua.vtc.rozklad.notification.bot.menu;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.bot.BotTexts;
import ua.vtc.rozklad.notification.bot.Command;
import ua.vtc.rozklad.notification.bot.MenuAction;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup.ReplyKeyboard;

/**
 * The bot's main keyboard: the built-in buttons ({@link MenuAction}) plus every {@link BotMenuItem}, each shown only
 * to its audiences. Items are checked once at startup: a label, typed form or command that collides with another
 * item or a built-in one stops the start, so a new menu file can never silently shadow an existing button.
 */
@Component
public class BotMenu {

    /** Asked in a group: a personal menu answers only in the private chat. */
    public static final String PRIVATE_ONLY = "🔒 Доступно лише в особистому чаті з ботом.";

    /** Commands the bot already handles in private or group chats. */
    static final Set<String> BUILT_IN_COMMANDS = Set.of("start", "help", "today", "tomorrow", "group", "mygroup",
            "find", "search", "bells", "parity", "mytomorrow", "absence", "cancel", "bind", "status", "rozklad_on",
            "rozklad_off", "stop");

    private static final int PER_ROW = 2;

    private final List<BotMenuItem> items;
    private final Map<String, BotMenuItem> byText;
    private final Map<String, BotMenuItem> byCommand;
    private final ChatBindings bindings;

    @Autowired
    public BotMenu(ObjectProvider<BotMenuItem> items, ChatBindings bindings) {
        this(items.orderedStream().toList(), bindings);
    }

    BotMenu(List<BotMenuItem> items, ChatBindings bindings) {
        this.items = items.stream().sorted(Comparator.comparingInt(BotMenuItem::order)).toList();
        this.byText = new HashMap<>();
        this.byCommand = new HashMap<>();
        this.bindings = bindings;
        for (BotMenuItem item : this.items) {
            register(item);
        }
    }

    private void register(BotMenuItem item) {
        if (item.audiences().isEmpty()) {
            throw new IllegalStateException("Bot menu item «" + item.label() + "» has no audience");
        }
        List<String> texts = new ArrayList<>(item.aliases());
        texts.add(MenuAction.normalize(item.label()));
        for (String text : texts) {
            String key = MenuAction.normalize(text);
            if (key.isEmpty() || MenuAction.match(key).isPresent() || byText.putIfAbsent(key, item) != null
                    && byText.get(key) != item) {
                throw new IllegalStateException("Bot menu text «" + text + "» of «" + item.label()
                        + "» is empty or already taken");
            }
        }
        item.command().ifPresent(raw -> {
            String command = raw.toLowerCase(Locale.ROOT);
            if (!command.matches("[a-z0-9_]{1,32}") || BUILT_IN_COMMANDS.contains(command)
                    || byCommand.putIfAbsent(command, item) != null) {
                throw new IllegalStateException("Bot menu command /" + raw + " of «" + item.label()
                        + "» is invalid or already taken");
            }
        });
    }

    /** Who is behind a private chat: a teacher's chat, a student's chat, otherwise a guest. */
    public BotAudience audienceOf(long chatId) {
        if (bindings.teacherBinding(chatId).isPresent()) {
            return BotAudience.TEACHER;
        }
        return bindings.studentBinding(chatId).isPresent() ? BotAudience.STUDENT : BotAudience.GUEST;
    }

    /** The main keyboard of a private chat. */
    public ReplyKeyboard keyboard(long chatId) {
        return keyboard(audienceOf(chatId));
    }

    public ReplyKeyboard keyboard(BotAudience audience) {
        ReplyKeyboard base = BotTexts.mainMenu(audience == BotAudience.TEACHER);
        List<String> labels = items.stream()
                .filter(item -> item.audiences().contains(audience))
                .map(BotMenuItem::label)
                .toList();
        if (labels.isEmpty()) {
            return base;
        }
        List<List<String>> rows = new ArrayList<>(base.rows());
        for (int i = 0; i < labels.size(); i += PER_ROW) {
            rows.add(labels.subList(i, Math.min(i + PER_ROW, labels.size())));
        }
        return new ReplyKeyboard(rows, base.placeholder());
    }

    /** The item a pressed button or typed text opens. */
    public Optional<BotMenuItem> match(String text) {
        return Optional.ofNullable(byText.get(MenuAction.normalize(text)));
    }

    /**
     * The item whose exact button text (emoji included) is {@code text}. Group chats use this instead of
     * {@link #match(String)}: ordinary chatter that merely mentions «мої оцінки» is not a request.
     */
    public Optional<BotMenuItem> matchLabel(String text) {
        if (text == null) {
            return Optional.empty();
        }
        String stripped = text.strip();
        return items.stream().filter(item -> item.label().equals(stripped)).findFirst();
    }

    /** The item of a slash command. */
    public Optional<BotMenuItem> match(Command command) {
        return Optional.ofNullable(byCommand.get(command.name()));
    }

    public List<BotMenuItem> items() {
        return items;
    }
}
