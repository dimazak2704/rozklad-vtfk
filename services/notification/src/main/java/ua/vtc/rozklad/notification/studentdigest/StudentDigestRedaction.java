package ua.vtc.rozklad.notification.studentdigest;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.notification.preference.NotificationKind;

/**
 * DEC-09: grade values in sent student digests do not stay for long. Every night the bodies of digest inbox items
 * older than {@code bodyRetention} (7 days) are removed (the title «Нові оцінки · 4КІ1» and the link stay, the web
 * app shows the grades themselves), and so are the texts of the Telegram copies the delivery log keeps. Queued
 * messages are left alone, so nothing redacted is ever sent.
 */
@Component
public class StudentDigestRedaction {

    static final String REDACTED = "Вміст дайджесту вилучено через 7 днів. Оцінки — на сайті.";

    private static final Logger log = LoggerFactory.getLogger(StudentDigestRedaction.class);
    private static final String KIND = NotificationKind.STUDENT_GRADES_DIGEST.name();

    private final JdbcClient jdbc;
    private final StudentDigestProperties properties;
    private final Clock clock;

    StudentDigestRedaction(JdbcClient jdbc, StudentDigestProperties properties, Clock clock) {
        this.jdbc = jdbc;
        this.properties = properties;
        this.clock = clock;
    }

    /** @return inbox items and Telegram copies redacted */
    @Transactional
    public int redact() {
        Instant before = clock.instant().minus(properties.bodyRetention());
        int inbox = jdbc.sql("""
                        UPDATE inbox_item SET body = NULL
                        WHERE kind = :kind AND created_at < :before AND body IS NOT NULL
                        """)
                .param("kind", KIND)
                .param("before", Timestamp.from(before))
                .update();
        int chats = jdbc.sql("""
                        UPDATE outbound_message SET text = :redacted
                        WHERE notification_kind = :kind AND created_at < :before
                          AND status IN ('SENT', 'FAILED') AND text IS DISTINCT FROM :redacted
                        """)
                .param("redacted", REDACTED)
                .param("kind", KIND)
                .param("before", Timestamp.from(before))
                .update();
        if (inbox + chats > 0) {
            log.info("Student digests redacted: {} inbox items, {} Telegram copies", inbox, chats);
        }
        return inbox + chats;
    }
}
