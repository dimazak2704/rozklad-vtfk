package ua.vtc.rozklad.core.classroom;

import java.util.List;
import java.util.UUID;

/**
 * Port that sends a group's class codes to the group's own Telegram chat and to its students' private chats as the
 * non-personal kind {@code CLASSROOM_CODES} (ROADMAP §5.6, I-01). Until lane 4-4b implements it, the module's no-op
 * sender reports {@link #available()} {@code false} and {@code POST /api/me/classroom/send} answers
 * {@code capability=false}.
 */
public interface ClassroomCodesSender {

    /** Whether codes can be sent at all (the bot is on and the notification side knows the kind). */
    boolean available();

    /**
     * Queues the codes for the group's chats.
     *
     * @return how many chats the codes were queued for
     * @throws IllegalStateException when {@link #available()} is {@code false}
     */
    int send(UUID groupId, List<ClassroomCode> codes);
}
