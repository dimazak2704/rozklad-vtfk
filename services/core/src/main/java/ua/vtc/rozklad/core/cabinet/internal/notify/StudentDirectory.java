package ua.vtc.rozklad.core.cabinet.internal.notify;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;

/**
 * The sign-in accounts of students, read-only from the contingent tables with one statement per call (the contingent
 * has no read API by student id with the account; the curator module reads them the same way).
 */
@Component
class StudentDirectory {

    private static final String ONE = "SELECT id, account_id FROM student WHERE id = :id";
    private static final String REACHABLE = """
            SELECT id, account_id FROM student
            WHERE id IN (:ids) AND account_id IS NOT NULL AND account_disabled_by IS NULL
            """;

    private final EntityManager entityManager;

    StudentDirectory(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    /** The student's account ({@code accountId} null when none is linked); empty for an unknown student. */
    Optional<Known> find(UUID studentId) {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(ONE, Tuple.class).setParameter("id", studentId)
                .getResultList();
        return rows.stream().findFirst().map(row -> new Known(row.get("id", UUID.class),
                row.get("account_id", UUID.class)));
    }

    /** Account ids of the students that have a linked account core has not switched off; others are absent. */
    Map<UUID, UUID> reachableAccounts(Collection<UUID> studentIds) {
        if (studentIds.isEmpty()) {
            return Map.of();
        }
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(REACHABLE, Tuple.class).setParameter("ids", studentIds)
                .getResultList();
        Map<UUID, UUID> accounts = new HashMap<>();
        rows.forEach(row -> accounts.put(row.get("id", UUID.class), row.get("account_id", UUID.class)));
        return accounts;
    }

    record Known(UUID studentId, UUID accountId) {
    }
}
