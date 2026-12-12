package ua.vtc.rozklad.notification.bot;

import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.binding.ChatBindings;
import ua.vtc.rozklad.notification.bot.BotUpdate.ChatMessage;
import ua.vtc.rozklad.notification.bot.menu.BotAudience;
import ua.vtc.rozklad.notification.bot.menu.BotMenu;
import ua.vtc.rozklad.notification.bot.menu.BotMenuItem;
import ua.vtc.rozklad.notification.bot.menu.StudentBotViews;
import ua.vtc.rozklad.notification.config.TelegramProperties;
import ua.vtc.rozklad.notification.shared.ChatIds;
import ua.vtc.rozklad.notification.telegram.ReplyMarkup;

/**
 * Messages in a private chat: deep-link binding, commands, main keyboard buttons, the active
 * dialog (search or absence wizard), otherwise free text — an absence for teachers when it reads
 * like one, a search for everybody else.
 */
@Component
public class PrivateChats {

    static final String STOPPED = "Готово: сюди більше нічого не надходитиме. Підключити Telegram знову можна в "
            + "профілі на сайті.";
    static final String STOP_TEACHER = "Telegram викладача відв’язують у кабінеті на сайті: там видно й прохання "
            + "про заміни, які сюди надходять.";
    static final String NOTHING_TO_STOP = "Цей чат і так не отримує сповіщень.";

    private static final Logger log = LoggerFactory.getLogger(PrivateChats.class);

    private final ChatAccess access;
    private final ChatBindings bindings;
    private final DialogStore dialogs;
    private final BotReplies replies;
    private final ScheduleViews views;
    private final MyGroupFlow myGroup;
    private final SearchFlow search;
    private final AbsenceFlow absence;
    private final BindingFlow binding;
    private final TelegramProperties telegram;
    private final BotMenu menu;
    private final StudentBotViews studentViews;

    public PrivateChats(ChatAccess access, ChatBindings bindings, DialogStore dialogs, BotReplies replies,
                        ScheduleViews views, MyGroupFlow myGroup, SearchFlow search, AbsenceFlow absence,
                        BindingFlow binding, TelegramProperties telegram, BotMenu menu,
                        StudentBotViews studentViews) {
        this.access = access;
        this.bindings = bindings;
        this.dialogs = dialogs;
        this.replies = replies;
        this.views = views;
        this.myGroup = myGroup;
        this.search = search;
        this.absence = absence;
        this.binding = binding;
        this.telegram = telegram;
        this.menu = menu;
        this.studentViews = studentViews;
    }

    public void onMessage(ChatMessage message) {
        long chatId = message.chat().id();
        Optional<Command> command = Command.parse(message.text());
        if (command.isPresent() && command.get().name().equals("start") && command.get().hasArgument()) {
            binding.redeem(message, command.get().argument());
            return;
        }
        if (!access.mayTalkTo(chatId)) {
            log.info("Ignored a message from unbound private chat {} (access BOUND_ONLY)", ChatIds.mask(chatId));
            return;
        }
        if (command.isPresent()) {
            dialogs.clear(chatId);
            onCommand(chatId, command.get());
            return;
        }
        Optional<MenuAction> action = MenuAction.match(message.text());
        if (action.isPresent()) {
            dialogs.clear(chatId);
            onMenu(chatId, action.get());
            return;
        }
        Optional<BotMenuItem> item = visibleItem(chatId, menu.match(message.text()));
        if (item.isPresent()) {
            dialogs.clear(chatId);
            item.get().open(chatId, menu.audienceOf(chatId));
            return;
        }
        Optional<Dialog> dialog = dialogs.get(chatId);
        if (dialog.isPresent()) {
            switch (dialog.get().mode()) {
                case SEARCH -> search.query(chatId, message.text());
                case ABSENCE -> absence.onText(chatId, message.text());
            }
            return;
        }
        if (isTeacher(chatId) && AbsenceFlow.looksLikeAbsence(message.text())) {
            absence.onText(chatId, message.text());
        } else {
            search.query(chatId, message.text());
        }
    }

    private void onCommand(long chatId, Command command) {
        switch (command.name()) {
            case "start" -> greet(chatId);
            case "help" -> replies.send(chatId, BotTexts.help(isTeacher(chatId), telegram.botUsername()),
                    menu.keyboard(chatId));
            case "today" -> today(chatId);
            case "tomorrow" -> views.tomorrow(chatId);
            case "group", "mygroup" -> myGroup.open(chatId);
            case "find", "search" -> search.start(chatId);
            case "bells" -> views.bells(chatId);
            case "parity" -> views.parity(chatId);
            case "mytomorrow" -> views.teacherTomorrow(chatId);
            case "absence" -> absence.start(chatId);
            case "cancel" -> replies.send(chatId, "Добре, скасовано.", menu.keyboard(chatId));
            case "stop" -> stop(chatId);
            default -> {
                Optional<BotMenuItem> item = visibleItem(chatId, menu.match(command));
                if (item.isPresent()) {
                    item.get().open(chatId, menu.audienceOf(chatId));
                } else {
                    replies.send(chatId, "Не знаю такої команди 🤔 Скористайтеся кнопками нижче або /help.",
                            menu.keyboard(chatId));
                }
            }
        }
    }

    /** «Сьогодні»: a student's own day (his subgroup, substitutions marked), otherwise the chat's schedule. */
    private void today(long chatId) {
        if (menu.audienceOf(chatId) == BotAudience.STUDENT) {
            studentViews.today(chatId);
        } else {
            views.today(chatId);
        }
    }

    /** A menu item opens only for its audiences; for anybody else its text is ordinary text. */
    private Optional<BotMenuItem> visibleItem(long chatId, Optional<BotMenuItem> item) {
        return item.filter(found -> found.audiences().contains(menu.audienceOf(chatId)));
    }

    private void onMenu(long chatId, MenuAction action) {
        switch (action) {
            case TODAY -> today(chatId);
            case TOMORROW -> views.tomorrow(chatId);
            case MY_GROUP -> myGroup.open(chatId);
            case FIND -> search.start(chatId);
            case BELLS -> views.bells(chatId);
            case PARITY -> views.parity(chatId);
            case TEACHER_TOMORROW -> views.teacherTomorrow(chatId);
            case ABSENCE -> absence.start(chatId);
        }
    }

    private void greet(long chatId) {
        Optional<ChatBinding> teacher = bindings.teacherBinding(chatId);
        String groupCode = bindings.subscription(chatId).map(ChatBinding::getGroupCode).orElse(null);
        replies.send(chatId, BotTexts.greeting(groupCode, teacher.map(ChatBinding::getTitle).orElse(null)),
                menu.keyboard(chatId));
    }

    /**
     * {@code /stop}: a student's or subscriber's chat stops getting anything (the bindings go). A teacher's chat is
     * unlinked in the cabinet, where the substitution requests are also visible: a stray {@code /stop} must not
     * silently cut a teacher off from them.
     */
    private void stop(long chatId) {
        if (bindings.teacherBinding(chatId).isPresent()) {
            replies.send(chatId, STOP_TEACHER, menu.keyboard(BotAudience.TEACHER));
            return;
        }
        if (bindings.stopPrivateChat(chatId) > 0) {
            replies.send(chatId, STOPPED, new ReplyMarkup.RemoveKeyboard());
        } else {
            replies.send(chatId, NOTHING_TO_STOP, menu.keyboard(chatId));
        }
    }

    private boolean isTeacher(long chatId) {
        return bindings.teacherBinding(chatId).isPresent();
    }
}
