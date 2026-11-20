package ua.vtc.rozklad.notification.preference;

import java.util.List;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.binding.ChatBindings;

/**
 * Today a person has a chat only as a teacher (TEACHER binding of his teacher id). Student chats arrive with
 * {@code BindingType.STUDENT} (lane 1-4a), which adds them here and to {@link TelegramTargetPolicy}.
 */
@Component
class BindingTelegramTargets implements TelegramTargets {

    private final ChatBindings bindings;

    BindingTelegramTargets(ChatBindings bindings) {
        this.bindings = bindings;
    }

    @Override
    public List<ChatBinding> chatsOf(Addressee addressee) {
        if (addressee.teacherId() == null) {
            return List.of();
        }
        return bindings.teacherChat(addressee.teacherId()).stream().toList();
    }
}
