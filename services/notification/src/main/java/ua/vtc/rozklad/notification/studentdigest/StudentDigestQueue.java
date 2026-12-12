package ua.vtc.rozklad.notification.studentdigest;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/**
 * SQL of {@code student_digest_queue} (V103): one row per student, ids and moments only. A journal change opens a
 * batch or stretches the open one; the worker reads due batches, sends them and closes them with the moment the
 * sent values reach ({@code sent_until}).
 */
@Repository
class StudentDigestQueue {

    private static final String COLUMNS = "student_id, pending, since, last_change_at, due_at, sent_until, attempts";

    private final JdbcClient jdbc;

    StudentDigestQueue(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /**
     * Opens a batch or stretches the open one: the earliest change stays its lower bound, the latest edit moves the
     * moment it is due, never earlier than a postponement already set (quiet hours, the evening, a retry).
     */
    void changed(UUID studentId, Instant changedAt, Instant dueAt, Instant now) {
        jdbc.sql("""
                        INSERT INTO student_digest_queue AS q
                            (student_id, pending, since, last_change_at, due_at, attempts, updated_at)
                        VALUES (:studentId, true, :changedAt, :changedAt, :dueAt, 0, :now)
                        ON CONFLICT (student_id) DO UPDATE SET
                            since = CASE WHEN q.pending THEN LEAST(q.since, EXCLUDED.since) ELSE EXCLUDED.since END,
                            last_change_at = CASE WHEN q.pending
                                THEN GREATEST(q.last_change_at, EXCLUDED.last_change_at)
                                ELSE EXCLUDED.last_change_at END,
                            due_at = CASE WHEN q.pending THEN GREATEST(q.due_at, EXCLUDED.due_at)
                                ELSE EXCLUDED.due_at END,
                            attempts = CASE WHEN q.pending THEN q.attempts ELSE 0 END,
                            pending = true,
                            updated_at = EXCLUDED.updated_at
                        """)
                .param("studentId", studentId)
                .param("changedAt", Timestamp.from(changedAt))
                .param("dueAt", Timestamp.from(dueAt))
                .param("now", Timestamp.from(now))
                .update();
    }

    /** Open batches due at {@code now}, the oldest first. */
    List<Batch> due(Instant now, int limit) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM student_digest_queue WHERE pending AND due_at <= :now "
                        + "ORDER BY due_at, student_id LIMIT :limit")
                .param("now", Timestamp.from(now))
                .param("limit", limit)
                .query(StudentDigestQueue::batch)
                .list();
    }

    /** The row, locked until the end of the caller's transaction. */
    Optional<Batch> lock(UUID studentId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM student_digest_queue WHERE student_id = :studentId FOR UPDATE")
                .param("studentId", studentId)
                .query(StudentDigestQueue::batch)
                .optional();
    }

    Optional<Batch> find(UUID studentId) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM student_digest_queue WHERE student_id = :studentId")
                .param("studentId", studentId)
                .query(StudentDigestQueue::batch)
                .optional();
    }

    /** The batch waits until {@code dueAt} (quiet hours, the evening digest); attempts are kept. */
    int postpone(UUID studentId, Instant lastChangeAt, Instant dueAt, Instant now) {
        return jdbc.sql("""
                        UPDATE student_digest_queue SET due_at = GREATEST(due_at, :dueAt), updated_at = :now
                        WHERE student_id = :studentId AND pending AND last_change_at = :lastChangeAt
                        """)
                .param("studentId", studentId)
                .param("lastChangeAt", Timestamp.from(lastChangeAt))
                .param("dueAt", Timestamp.from(dueAt))
                .param("now", Timestamp.from(now))
                .update();
    }

    /** A failed core read: one more attempt at {@code dueAt}. */
    int retry(UUID studentId, Instant dueAt, Instant now) {
        return jdbc.sql("""
                        UPDATE student_digest_queue SET attempts = attempts + 1, due_at = :dueAt, updated_at = :now
                        WHERE student_id = :studentId AND pending
                        """)
                .param("studentId", studentId)
                .param("dueAt", Timestamp.from(dueAt))
                .param("now", Timestamp.from(now))
                .update();
    }

    /**
     * Closes the batch: what changed up to {@code sentUntil} has been told (or there was nothing to tell). Only the
     * batch that was read: a change that arrived meanwhile ({@code last_change_at} moved) keeps it open.
     */
    int close(UUID studentId, Instant lastChangeAt, Instant sentUntil, Instant now) {
        return jdbc.sql("""
                        UPDATE student_digest_queue
                        SET pending = false, since = NULL, last_change_at = NULL, due_at = NULL, attempts = 0,
                            sent_until = GREATEST(COALESCE(sent_until, :sentUntil), :sentUntil), updated_at = :now
                        WHERE student_id = :studentId AND pending AND last_change_at = :lastChangeAt
                        """)
                .param("studentId", studentId)
                .param("lastChangeAt", Timestamp.from(lastChangeAt))
                .param("sentUntil", Timestamp.from(sentUntil))
                .param("now", Timestamp.from(now))
                .update();
    }

    /** Gives the open batch up (no such student, retries exhausted). */
    int drop(UUID studentId, Instant now) {
        return jdbc.sql("""
                        UPDATE student_digest_queue
                        SET pending = false, since = NULL, last_change_at = NULL, due_at = NULL, attempts = 0,
                            updated_at = :now
                        WHERE student_id = :studentId AND pending
                        """)
                .param("studentId", studentId)
                .param("now", Timestamp.from(now))
                .update();
    }

    private static Batch batch(ResultSet rs, int row) throws SQLException {
        return new Batch(rs.getObject("student_id", UUID.class), rs.getBoolean("pending"),
                instant(rs.getTimestamp("since")), instant(rs.getTimestamp("last_change_at")),
                instant(rs.getTimestamp("due_at")), instant(rs.getTimestamp("sent_until")), rs.getInt("attempts"));
    }

    private static Instant instant(Timestamp timestamp) {
        return timestamp == null ? null : timestamp.toInstant();
    }

    /** One student's row. */
    record Batch(UUID studentId, boolean pending, Instant since, Instant lastChangeAt, Instant dueAt,
                 Instant sentUntil, int attempts) {
    }
}
