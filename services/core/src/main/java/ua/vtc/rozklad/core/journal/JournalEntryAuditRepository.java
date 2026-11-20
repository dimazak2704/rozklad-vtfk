package ua.vtc.rozklad.core.journal;

import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.JpaSpecificationExecutor;

/** Append-only: rows are only inserted and read (history pages filter by gradebook, column, student). */
public interface JournalEntryAuditRepository extends JpaRepository<JournalEntryAudit, UUID>,
        JpaSpecificationExecutor<JournalEntryAudit> {
}
