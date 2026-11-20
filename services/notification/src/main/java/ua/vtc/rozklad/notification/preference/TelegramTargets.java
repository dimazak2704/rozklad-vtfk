package ua.vtc.rozklad.notification.preference;

import java.util.List;
import ua.vtc.rozklad.notification.binding.ChatBinding;

/** The chats bound to an addressee as a person (not the group or service chats he is a member of). */
public interface TelegramTargets {

    List<ChatBinding> chatsOf(Addressee addressee);
}
