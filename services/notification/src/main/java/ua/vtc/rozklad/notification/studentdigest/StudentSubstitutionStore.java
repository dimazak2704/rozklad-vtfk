package ua.vtc.rozklad.notification.studentdigest;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;

/** SQL of {@code student_substitution_push} (V105). */
@Repository
class StudentSubstitutionStore {

    private static final String COLUMNS = "id, order_id, change_id, lesson_date, group_code, title, html, status, "
            + "attempts";

    private final JdbcClient jdbc;

    StudentSubstitutionStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** @return 1 when stored, 0 when this change of this order is already there (a redelivered event) */
    int insertIfAbsent(UUID id, UUID orderId, UUID changeId, LocalDate date, String groupCode, String title,
                       String html, Instant now) {
        return jdbc.sql("""
                        INSERT INTO student_substitution_push
                            (id, order_id, change_id, lesson_date, group_code, title, html, status, attempts,
                             next_attempt_at, created_at)
                        VALUES (:id, :orderId, :changeId, :date, :groupCode, :title, :html, 'PENDING', 0, :now, :now)
                        ON CONFLICT (order_id, change_id) DO NOTHING
                        """)
                .param("id", id)
                .param("orderId", orderId)
                .param("changeId", changeId)
                .param("date", date)
                .param("groupCode", groupCode)
                .param("title", title)
                .param("html", html)
                .param("now", Timestamp.from(now))
                .update();
    }

    List<Push> due(Instant now, int limit) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM student_substitution_push "
                        + "WHERE status = 'PENDING' AND next_attempt_at <= :now ORDER BY next_attempt_at, id LIMIT :limit")
                .param("now", Timestamp.from(now))
                .param("limit", limit)
                .query(StudentSubstitutionStore::push)
                .list();
    }

    /** The row while it is still pending, locked until the end of the caller's transaction. */
    Optional<Push> lockPending(UUID id) {
        return jdbc.sql("SELECT " + COLUMNS + " FROM student_substitution_push WHERE id = :id AND status = 'PENDING' "
                        + "FOR UPDATE")
                .param("id", id)
                .query(StudentSubstitutionStore::push)
                .optional();
    }

    Optional<String> status(UUID orderId, UUID changeId) {
        return jdbc.sql("SELECT status FROM student_substitution_push WHERE order_id = :orderId AND change_id = :changeId")
                .param("orderId", orderId)
                .param("changeId", changeId)
                .query(String.class)
                .optional();
    }

    /** {@code DONE} with the number of students told, {@code SKIPPED} or {@code FAILED}. */
    int finish(UUID id, String status, Integer recipients, Instant now) {
        return jdbc.sql("""
                        UPDATE student_substitution_push SET status = :status, recipients = :recipients, done_at = :now
                        WHERE id = :id AND status = 'PENDING'
                        """)
                .param("id", id)
                .param("status", status)
                .param("recipients", recipients)
                .param("now", Timestamp.from(now))
                .update();
    }

    int retry(UUID id, Instant nextAttemptAt) {
        return jdbc.sql("""
                        UPDATE student_substitution_push SET attempts = attempts + 1, next_attempt_at = :next
                        WHERE id = :id AND status = 'PENDING'
                        """)
                .param("id", id)
                .param("next", Timestamp.from(nextAttemptAt))
                .update();
    }

    /** Housekeeping: finished rows older than {@code before}. */
    int deleteFinishedBefore(Instant before) {
        return jdbc.sql("DELETE FROM student_substitution_push WHERE status <> 'PENDING' AND created_at < :before")
                .param("before", Timestamp.from(before))
                .update();
    }

    private static Push push(ResultSet rs, int row) throws SQLException {
        return new Push(rs.getObject("id", UUID.class), rs.getObject("order_id", UUID.class),
                rs.getObject("change_id", UUID.class), rs.getObject("lesson_date", LocalDate.class),
                rs.getString("group_code"), rs.getString("title"), rs.getString("html"), rs.getString("status"),
                rs.getInt("attempts"));
    }

    record Push(UUID id, UUID orderId, UUID changeId, LocalDate date, String groupCode, String title, String html,
                String status, int attempts) {
    }
}
