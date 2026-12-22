package ua.vtc.rozklad.notification.email;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface EmailMessageRepository extends JpaRepository<EmailMessage, UUID> {

    boolean existsByDedupKey(String dedupKey);

    /**
     * Due letters (their settle delay passed), locked so that concurrent workers skip them: the {@code urgent} kinds
     * first ({@link EmailKind#urgent()}), then the oldest.
     */
    @Query(value = """
            SELECT m.* FROM email_message m
            WHERE m.status IN ('QUEUED', 'RETRYING')
              AND m.next_attempt_at <= :now
              AND m.not_before <= :now
              AND (m.locked_until IS NULL OR m.locked_until <= :now)
            ORDER BY CASE WHEN m.kind IN (:urgent) THEN 0 ELSE 1 END, m.created_at
            LIMIT :limit
            FOR UPDATE SKIP LOCKED
            """, nativeQuery = true)
    List<EmailMessage> lockDue(Instant now, Collection<String> urgent, int limit);

    /** Earlier letters about one change or order to one person, locked: a newer one may replace the unsent ones. */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("""
            select m from EmailMessage m
            where m.correlationId = :correlationId and m.accountId = :accountId and m.kind in :kinds
              and m.status in :statuses
            order by m.createdAt
            """)
    List<EmailMessage> lockEarlier(UUID correlationId, UUID accountId, Collection<EmailKind> kinds,
                                   Collection<EmailMessageStatus> statuses);

    @Query("""
            select m from EmailMessage m
            where (:status is null or m.status = :status)
              and (:kind is null or m.kind = :kind)
            order by m.createdAt desc
            """)
    Page<EmailMessage> search(EmailMessageStatus status, EmailKind kind, Pageable pageable);

    List<EmailMessage> findByNoticeId(UUID noticeId);

    List<EmailMessage> findByCorrelationIdAndAccountIdAndKind(UUID correlationId, UUID accountId, EmailKind kind);

    /** The last letter about one change (or order) that went out to one teacher, whichever of his accounts got it. */
    Optional<EmailMessage> findFirstByCorrelationIdAndTeacherIdAndStatusOrderByCreatedAtDesc(
            UUID correlationId, UUID teacherId, EmailMessageStatus status);

    long countByStatusIn(List<EmailMessageStatus> statuses);

    @Modifying
    @Query("delete from EmailMessage m where m.status in :statuses and m.createdAt < :before")
    int deleteFinishedBefore(List<EmailMessageStatus> statuses, Instant before);
}
