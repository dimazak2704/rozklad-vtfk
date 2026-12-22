package ua.vtc.rozklad.notification.email;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface EmailNoticeRepository extends JpaRepository<EmailNotice, UUID> {

    boolean existsByDedupKey(String dedupKey);

    boolean existsByCorrelationIdAndKind(UUID correlationId, EmailKind kind);

    /**
     * Due intents, oldest first, locked so that concurrent workers skip them. Letters about one change or order to one
     * teacher are written in the order of their events: an intent waits while an older one of the same change (or
     * order) and teacher is not finished, for example waits for its retry.
     */
    @Query(value = """
            SELECT n.* FROM email_notice n
            WHERE n.status IN ('PENDING', 'RETRYING')
              AND n.next_attempt_at <= :now
              AND (n.locked_until IS NULL OR n.locked_until <= :now)
              AND NOT EXISTS (SELECT 1 FROM email_notice older
                              WHERE older.correlation_id = n.correlation_id
                                AND older.teacher_id = n.teacher_id
                                AND older.status IN ('PENDING', 'RETRYING')
                                AND older.created_at < n.created_at)
            ORDER BY n.created_at
            LIMIT :limit
            FOR UPDATE OF n SKIP LOCKED
            """, nativeQuery = true)
    List<EmailNotice> lockDue(Instant now, int limit);

    /**
     * Finished intents of {@code kinds} about one change to one teacher after which he got nothing: neither they nor
     * a later intent wrote a letter, and none is still at work. The latest first.
     */
    @Query("""
            select n.id from EmailNotice n
            where n.correlationId = :correlationId and n.teacherId = :teacherId and n.kind in :kinds
              and not exists (select 1 from EmailNotice later
                              where later.correlationId = n.correlationId and later.teacherId = n.teacherId
                                and later.createdAt >= n.createdAt
                                and (later.status in (ua.vtc.rozklad.notification.email.EmailNoticeStatus.PENDING,
                                                      ua.vtc.rozklad.notification.email.EmailNoticeStatus.RETRYING)
                                     or exists (select 1 from EmailMessage m where m.noticeId = later.id)))
            order by n.createdAt desc
            """)
    List<UUID> findWithoutLetter(UUID correlationId, UUID teacherId, Collection<EmailKind> kinds);

    @Modifying
    @Query("delete from EmailNotice n where n.status in :statuses and n.createdAt < :before")
    int deleteFinishedBefore(List<EmailNoticeStatus> statuses, Instant before);
}
