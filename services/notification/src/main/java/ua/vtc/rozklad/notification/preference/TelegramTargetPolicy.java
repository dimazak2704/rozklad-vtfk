package ua.vtc.rozklad.notification.preference;

import java.util.Objects;
import java.util.Optional;
import ua.vtc.rozklad.notification.binding.ChatBinding;
import ua.vtc.rozklad.notification.shared.ChatIds;

/**
 * Which chat may receive a kind (diploma ROADMAP §5.6, DEC-37). The one rule both the router (choosing chats) and
 * the delivery worker (right before sending) apply:
 * <ul>
 *   <li>a message addressed to an account goes only to a chat bound to that very person (a TEACHER chat of his
 *       teacher id; a STUDENT chat of that account and, when known, that student);</li>
 *   <li>a personal kind additionally needs a private chat: never a GROUP_CHAT, an ADMIN_CHAT (which may be a group)
 *       or a SUBSCRIBER chat, even when it is somebody's private chat;</li>
 *   <li>a broadcast (no addressee) of a personal kind is refused everywhere.</li>
 * </ul>
 */
public final class TelegramTargetPolicy {

    static final String PERSONAL_BROADCAST = "Персональні дані не надсилаються в спільні чати.";
    static final String NOT_PRIVATE = "Персональні дані надсилаються лише в особистий чат адресата.";
    static final String NOT_A_PERSON = "Чат не прив’язаний до адресата особисто.";
    static final String SOMEONE_ELSE = "Чат прив’язаний до іншої людини.";

    private TelegramTargetPolicy() {
    }

    /**
     * @param to the addressed account, or null for a broadcast
     * @return why {@code binding} must not get {@code kind}, or empty when it may
     */
    public static Optional<String> refusal(NotificationKind kind, ChatBinding binding, Addressee to) {
        Objects.requireNonNull(kind, "kind");
        Objects.requireNonNull(binding, "binding");
        if (to == null) {
            return kind.personal() ? Optional.of(PERSONAL_BROADCAST) : Optional.empty();
        }
        if (kind.personal() && !ChatIds.isPrivate(binding.getChatId())) {
            return Optional.of(NOT_PRIVATE);
        }
        // no default branch: a new binding type must decide here before it compiles
        return switch (binding.getType()) {
            case TEACHER -> to.teacherId() != null && to.teacherId().equals(binding.getTeacherId())
                    ? Optional.empty()
                    : Optional.of(SOMEONE_ELSE);
            case STUDENT -> to.accountId().equals(binding.getAccountId())
                    && (to.studentId() == null || to.studentId().equals(binding.getStudentId()))
                    ? Optional.empty()
                    : Optional.of(SOMEONE_ELSE);
            case GROUP_CHAT, ADMIN_CHAT, SUBSCRIBER -> Optional.of(kind.personal() ? NOT_PRIVATE : NOT_A_PERSON);
        };
    }

    public static boolean permits(NotificationKind kind, ChatBinding binding, Addressee to) {
        return refusal(kind, binding, to).isEmpty();
    }
}
