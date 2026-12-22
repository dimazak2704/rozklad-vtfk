package ua.vtc.rozklad.notification.bot;

import java.util.List;
import java.util.stream.Stream;
import ua.vtc.rozklad.notification.telegram.TelegramApi.BotCommandSpec;

/** The command menus Telegram shows next to the input field: the common ones and a teacher's own ({@link TeacherMenu}). */
public final class BotCommands {

    public static final List<BotCommandSpec> PRIVATE = List.of(
            new BotCommandSpec("today", "Розклад на сьогодні"),
            new BotCommandSpec("tomorrow", "Розклад на завтра"),
            new BotCommandSpec("group", "Моя група"),
            new BotCommandSpec("find", "Знайти групу, викладача чи аудиторію"),
            new BotCommandSpec("bells", "Розклад дзвінків"),
            new BotCommandSpec("parity", "Чисельник чи знаменник"),
            new BotCommandSpec("cancel", "Скасувати розпочату дію"),
            new BotCommandSpec("help", "Що вміє бот"));

    /** Only in the chat of a linked teacher; everybody else would be refused, so they are not offered. */
    public static final List<BotCommandSpec> TEACHER = Stream.concat(Stream.of(
            new BotCommandSpec("mytomorrow", "Мої пари завтра"),
            new BotCommandSpec("absence", "Повідомити про відсутність")), PRIVATE.stream()).toList();

    public static final List<BotCommandSpec> GROUP = List.of(
            new BotCommandSpec("today", "Розклад групи на сьогодні"),
            new BotCommandSpec("tomorrow", "Розклад групи на завтра"),
            new BotCommandSpec("status", "Що отримує цей чат"),
            new BotCommandSpec("rozklad_on", "Щоранку надсилати розклад групи"),
            new BotCommandSpec("rozklad_off", "Не надсилати ранковий розклад"),
            new BotCommandSpec("bind", "Прив’язати чат до групи (код з веб-панелі)"),
            new BotCommandSpec("help", "Команди бота"));

    private BotCommands() {
    }
}
