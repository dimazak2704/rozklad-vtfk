package ua.vtc.rozklad.core.cabinet.internal.seen;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import java.time.OffsetDateTime;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * {@code cabinet_seen} (V2_500): when the student last opened each area of the cabinet. One statement per call. A
 * mark only grows ({@code GREATEST}): two tabs or a late request never move it back, so no lost update is possible
 * and a write needs no {@code If-Match}; the row still carries {@code version}, bumped on every change.
 */
@Component
public class CabinetSeenStore {

    private static final String READ = "SELECT area, seen_at, version FROM cabinet_seen WHERE student_id = :student";

    private static final String MARK = """
            INSERT INTO cabinet_seen AS s (student_id, area, seen_at, created_at, updated_at, version)
            VALUES (:student, :area, :now, :now, :now, 0)
            ON CONFLICT (student_id, area) DO UPDATE
                SET seen_at = GREATEST(s.seen_at, EXCLUDED.seen_at),
                    updated_at = EXCLUDED.updated_at,
                    version = s.version + 1
                WHERE EXCLUDED.seen_at > s.seen_at
            RETURNING seen_at, version
            """;

    private final EntityManager entityManager;
    private final Clock clock;

    CabinetSeenStore(EntityManager entityManager, Clock clock) {
        this.entityManager = entityManager;
        this.clock = clock;
    }

    /** The student's marks; an area never opened is absent. */
    @Transactional(readOnly = true)
    public Map<SeenArea, Mark> marks(UUID studentId) {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(READ, Tuple.class)
                .setParameter("student", studentId)
                .getResultList();
        Map<SeenArea, Mark> marks = new EnumMap<>(SeenArea.class);
        for (Tuple row : rows) {
            marks.put(SeenArea.valueOf(row.get("area", String.class)),
                    new Mark(instant(row.get("seen_at")), ((Number) row.get("version")).longValue()));
        }
        return marks;
    }

    /**
     * Marks the area seen now. Repeating it at the same instant changes nothing.
     *
     * @return the mark after the call
     */
    @Transactional
    public Mark markSeen(UUID studentId, SeenArea area) {
        Instant now = clock.instant();
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(MARK, Tuple.class)
                .setParameter("student", studentId)
                .setParameter("area", area.name())
                .setParameter("now", Timestamp.from(now))
                .getResultList();
        if (rows.isEmpty()) {
            // the stored mark is already at or after now: nothing changed
            return marks(studentId).get(area);
        }
        Tuple row = rows.getFirst();
        return new Mark(instant(row.get("seen_at")), ((Number) row.get("version")).longValue());
    }

    static Instant instant(Object value) {
        return switch (value) {
            case null -> null;
            case Instant instant -> instant;
            case Timestamp timestamp -> timestamp.toInstant();
            case OffsetDateTime offset -> offset.toInstant();
            default -> throw new IllegalStateException("unexpected timestamp type " + value.getClass());
        };
    }

    /** A stored mark. */
    public record Mark(Instant seenAt, long version) {
    }
}
