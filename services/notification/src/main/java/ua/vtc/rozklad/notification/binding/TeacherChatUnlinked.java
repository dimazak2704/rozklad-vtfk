package ua.vtc.rozklad.notification.binding;

/**
 * A chat is no longer a teacher's (published in the transaction that deletes the binding): the bot takes his buttons
 * away there. Not published when the bot itself was blocked or removed, nor when a newer code moved the teacher to
 * another chat: {@code BindingFlow} answers the old chat of a takeover itself.
 *
 * @param mayLinkAgain unlinked by hand, in the cabinet or in the panel; {@code false} when the teacher left the college
 *                     or lost his access and has no cabinet to connect Telegram from
 */
public record TeacherChatUnlinked(long chatId, boolean mayLinkAgain) {
}
