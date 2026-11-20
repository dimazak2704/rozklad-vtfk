package ua.vtc.rozklad.core.journal;

import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

public interface JournalClientOpRepository extends JpaRepository<JournalClientOp, JournalClientOp.Key> {

    /** Ops of the account already applied among {@code opIds}. */
    List<JournalClientOp> findAllByAccountIdAndOpIdIn(UUID accountId, Collection<UUID> opIds);

    @Modifying
    @Query("delete from JournalClientOp o where o.appliedAt < :before")
    int deleteAppliedBefore(Instant before);
}
