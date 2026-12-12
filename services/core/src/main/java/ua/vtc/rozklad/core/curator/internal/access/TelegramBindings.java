package ua.vtc.rozklad.core.curator.internal.access;

import java.util.Collection;
import java.util.Set;
import java.util.UUID;

/**
 * Which students have an own Telegram chat with the bot, from notification (lane 3-3b). Ids only.
 */
interface TelegramBindings {

    /**
     * The students of {@code students} (or bound under {@code groupId}) that have a chat.
     *
     * @throws Unavailable when notification cannot be asked; the panel then marks nobody
     */
    Set<UUID> linkedStudents(UUID groupId, Collection<UUID> students);

    /** Notification is down, unreachable, refuses core's token or answers something unexpected. */
    final class Unavailable extends RuntimeException {

        Unavailable(String message, Throwable cause) {
            super(message, cause);
        }
    }
}
