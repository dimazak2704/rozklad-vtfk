package ua.vtc.rozklad.notification.delivery;

import java.time.LocalDate;
import java.util.Collection;
import java.util.Map;
import java.util.UUID;

/**
 * Which lesson a message of the delivery log is about: only the module that queued it knows. Without it several
 * messages in a row to one teacher look the same in the log.
 */
public interface DeliveryLessons {

    /** Lessons by the messages' correlation id; an id that is not about one lesson (any more) is left out. */
    Map<UUID, Lesson> byCorrelation(Collection<UUID> correlationIds);

    /** {@code pairTo}: the last pair of a change over several pairs, {@code null} for one pair. */
    record Lesson(LocalDate date, int pair, Integer pairTo, String groupCode) {
    }
}
