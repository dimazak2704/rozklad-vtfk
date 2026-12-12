package ua.vtc.rozklad.notification.staff;

import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Repository;
import ua.vtc.rozklad.notification.core.StaffNotifyDtos.PendingPair;

/** Which journal columns were already reminded about ({@code journal_reminder}, V104): one reminder per column. */
@Repository
class JournalReminderStore {

    private final JdbcClient jdbc;

    JournalReminderStore(JdbcClient jdbc) {
        this.jdbc = jdbc;
    }

    /** @return {@code true} when the column is claimed now, {@code false} when it was reminded about before */
    boolean claim(PendingPair pair, Instant now) {
        return jdbc.sql("""
                        INSERT INTO journal_reminder (column_id, teacher_id, account_id, slot_date, pair, reminded_at)
                        VALUES (:column, :teacher, :account, :date, :pair, :now)
                        ON CONFLICT (column_id) DO NOTHING""")
                .param("column", pair.columnId())
                .param("teacher", pair.teacher().id())
                .param("account", pair.teacher().accountId())
                .param("date", pair.date())
                .param("pair", pair.pair())
                .param("now", Timestamp.from(now))
                .update() == 1;
    }

    int purgeBefore(LocalDate date) {
        return jdbc.sql("DELETE FROM journal_reminder WHERE slot_date < :date").param("date", date).update();
    }
}
