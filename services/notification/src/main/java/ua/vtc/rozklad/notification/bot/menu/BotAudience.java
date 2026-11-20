package ua.vtc.rozklad.notification.bot.menu;

/** Who is behind a private chat, as far as the bot's menu is concerned. */
public enum BotAudience {
    /** The chat is bound as a teacher's (TEACHER binding). */
    TEACHER,
    /** The chat is bound to a student's account ({@code BindingType.STUDENT}, lane 1-4a). */
    STUDENT,
    /** A subscriber of a group or a chat the bot knows nothing about. */
    GUEST
}
