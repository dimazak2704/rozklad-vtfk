package ua.vtc.rozklad.notification.preference;

import java.util.ArrayList;
import java.util.List;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.binding.ChatBindings;

/**
 * A person's own chats: the TEACHER chat of his teacher id and the STUDENT chat of his account (one account is never
 * both, DEC-15, so at most one of them exists).
 */
@Component
class BindingTelegramTargets implements TelegramTargets {

    private final ChatBindings bindings;

    BindingTelegramTargets(ChatBindings bindings) {
        this.bindings = bindings;
    }

    @Override
    public List<ChatBinding> chatsOf(Addressee addressee) {
        List<ChatBinding> chats = new ArrayList<>(2);
        if (addressee.teacherId() != null) {
            bindings.teacherChat(addressee.teacherId()).ifPresent(chats::add);
        }
        bindings.studentChatOfAccount(addressee.accountId()).ifPresent(chats::add);
        return List.copyOf(chats);
    }
}
