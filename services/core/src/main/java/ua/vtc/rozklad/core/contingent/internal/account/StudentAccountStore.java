package ua.vtc.rozklad.core.contingent.internal.account;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Repository;
import ua.vtc.rozklad.core.contingent.StudentRef;

/**
 * SQL of the student accounts: the roster with e-mails and account links, the {@code account_disabled_by} marker
 * ({@code V2_104}) and the rows of the lifecycle job. Native statements through the shared {@link EntityManager}, so
 * the statement budgets of the ITs count them; no entity is loaded, so a link bumps {@code student.version} itself.
 * Writes must run inside a transaction. {@code @Repository}: a unique-key race comes out as
 * {@link org.springframework.dao.DataIntegrityViolationException}.
 */
@Repository
class StudentAccountStore {

    /** {@code student.account_disabled_by}. */
    enum DisabledBy { ADMIN, LIFECYCLE }

    /**
     * A student as provisioning needs them.
     *
     * @param studying a membership span covers the date
     * @param upcoming a membership span starts after the date (enrolled in advance or a recorded return)
     */
    record StudentRow(StudentRef ref, String email, UUID accountId, DisabledBy disabledBy, long version,
                      boolean studying, boolean upcoming) {
    }

    /**
     * A linked student for the lifecycle job.
     *
     * @param hasSpans the student has studied or will study in some group
     * @param studying a span covers today
     * @param upcoming a span starts after today
     * @param recent   a span ended inside the grace period (on or after its first day)
     */
    record LifecycleRow(UUID studentId, UUID accountId, DisabledBy disabledBy, boolean hasSpans, boolean studying,
                        boolean upcoming, boolean recent) {
    }

    /** The student linked to an account, with today's group ({@code null}s when they study in none). */
    record LinkedStudent(UUID studentId, String firstName, UUID groupId, String groupCode, DisabledBy disabledBy) {
    }

    private static final String STUDENT_COLUMNS = """
            s.id, s.last_name, s.first_name, s.middle_name, s.email, s.account_id, s.account_disabled_by, s.version,
            EXISTS (SELECT 1 FROM student_membership c WHERE c.student_id = s.id
                    AND c.valid_from <= :on AND (c.valid_to IS NULL OR c.valid_to >= :on)),
            EXISTS (SELECT 1 FROM student_membership f WHERE f.student_id = s.id AND f.valid_from > :on)
            """;

    /** Links per {@link #link} statement (two parameters each). */
    static final int LINK_CHUNK = 500;

    private final EntityManager entityManager;

    StudentAccountStore(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    Optional<String> groupCode(UUID groupId) {
        List<?> codes = entityManager.createNativeQuery("SELECT code FROM student_group WHERE id = :id")
                .setParameter("id", groupId).getResultList();
        return codes.stream().findFirst().map(String.class::cast);
    }

    /** The students a membership span in the group covers on the date, in one statement. */
    List<StudentRow> rosterOn(UUID groupId, LocalDate on) {
        List<?> rows = entityManager.createNativeQuery("SELECT " + STUDENT_COLUMNS + """
                        FROM student s
                        WHERE EXISTS (SELECT 1 FROM student_membership m WHERE m.student_id = s.id AND m.group_id = :group
                                      AND m.valid_from <= :on AND (m.valid_to IS NULL OR m.valid_to >= :on))
                        """)
                .setParameter("group", groupId).setParameter("on", on).getResultList();
        return rows.stream().map(row -> studentRow((Object[]) row))
                .sorted((a, b) -> StudentRef.ROSTER_ORDER.compare(a.ref(), b.ref())).toList();
    }

    Optional<StudentRow> student(UUID studentId, LocalDate on) {
        List<?> rows = entityManager.createNativeQuery("SELECT " + STUDENT_COLUMNS + " FROM student s WHERE s.id = :id")
                .setParameter("id", studentId).setParameter("on", on).getResultList();
        return rows.stream().findFirst().map(row -> studentRow((Object[]) row));
    }

    /** Which student each of these accounts is linked to (unlinked accounts are absent). */
    Map<UUID, UUID> studentsLinkedTo(Collection<UUID> accountIds) {
        Map<UUID, UUID> linked = new HashMap<>();
        if (accountIds.isEmpty()) {
            return linked;
        }
        List<?> rows = entityManager.createNativeQuery(
                        "SELECT account_id, id FROM student WHERE account_id IN (:ids)")
                .setParameter("ids", accountIds).getResultList();
        for (Object row : rows) {
            Object[] columns = (Object[]) row;
            linked.put((UUID) columns[0], (UUID) columns[1]);
        }
        return linked;
    }

    /** Locks the students ({@code FOR UPDATE}, in id order) and returns their current account links. */
    Map<UUID, Optional<UUID>> lockAccounts(Collection<UUID> studentIds) {
        Map<UUID, Optional<UUID>> accounts = new HashMap<>();
        if (studentIds.isEmpty()) {
            return accounts;
        }
        List<?> rows = entityManager.createNativeQuery(
                        "SELECT id, account_id FROM student WHERE id IN (:ids) ORDER BY id FOR UPDATE")
                .setParameter("ids", studentIds).getResultList();
        for (Object row : rows) {
            Object[] columns = (Object[]) row;
            accounts.put((UUID) columns[0], Optional.ofNullable((UUID) columns[1]));
        }
        return accounts;
    }

    /**
     * Links each account to its student if the student has none yet, in one statement per {@value #LINK_CHUNK} links;
     * bumps {@code version} and clears the marker. Returns how many students were linked (a student who meanwhile got
     * an account, or is gone, is skipped).
     *
     * @throws org.springframework.dao.DataIntegrityViolationException an account is linked to another student
     */
    int link(Map<UUID, UUID> accountByStudent, Instant now) {
        List<Map.Entry<UUID, UUID>> links = List.copyOf(accountByStudent.entrySet());
        int linked = 0;
        for (int from = 0; from < links.size(); from += LINK_CHUNK) {
            List<Map.Entry<UUID, UUID>> chunk = links.subList(from, Math.min(links.size(), from + LINK_CHUNK));
            StringBuilder values = new StringBuilder();
            for (int i = 0; i < chunk.size(); i++) {
                values.append(i == 0 ? "" : ", ").append("(CAST(:s").append(i).append(" AS uuid), CAST(:a")
                        .append(i).append(" AS uuid))");
            }
            Query update = entityManager.createNativeQuery("""
                    UPDATE student s SET account_id = v.account, account_disabled_by = NULL, account_disabled_at = NULL,
                        version = s.version + 1, updated_at = :now
                    FROM (VALUES %s) AS v(id, account)
                    WHERE s.id = v.id AND s.account_id IS NULL
                    """.formatted(values)).setParameter("now", now);
            for (int i = 0; i < chunk.size(); i++) {
                update.setParameter("s" + i, chunk.get(i).getKey()).setParameter("a" + i, chunk.get(i).getValue());
            }
            linked += update.executeUpdate();
        }
        return linked;
    }

    /**
     * Records who disabled the student's account. With {@code onlyIfUnmarked} an existing marker is kept (the lifecycle
     * never overwrites an admin's). {@code false} when nothing changed (another account, already marked).
     */
    boolean markDisabled(UUID studentId, UUID accountId, DisabledBy by, Instant now, boolean onlyIfUnmarked) {
        return entityManager.createNativeQuery("""
                        UPDATE student SET account_disabled_by = :by, account_disabled_at = :now
                        WHERE id = :id AND account_id = :account
                        """ + (onlyIfUnmarked ? " AND account_disabled_by IS NULL" : ""))
                .setParameter("by", by.name()).setParameter("now", now).setParameter("id", studentId)
                .setParameter("account", accountId).executeUpdate() == 1;
    }

    /** Clears the marker; with {@code onlyBy} only a marker of that kind (the lifecycle never lifts an admin's). */
    boolean clearDisabled(UUID studentId, UUID accountId, DisabledBy onlyBy) {
        Query update = entityManager.createNativeQuery("""
                        UPDATE student SET account_disabled_by = NULL, account_disabled_at = NULL
                        WHERE id = :id AND account_id = :account AND account_disabled_by IS NOT NULL
                        """ + (onlyBy == null ? "" : " AND account_disabled_by = :by"))
                .setParameter("id", studentId).setParameter("account", accountId);
        if (onlyBy != null) {
            update.setParameter("by", onlyBy.name());
        }
        return update.executeUpdate() == 1;
    }

    /** Every linked student with the facts of DEC-20, in one statement. */
    List<LifecycleRow> lifecycleRows(LocalDate today, LocalDate graceFrom) {
        List<?> rows = entityManager.createNativeQuery("""
                        SELECT s.id, s.account_id, s.account_disabled_by, count(m.id),
                               coalesce(bool_or(m.valid_from <= :today AND (m.valid_to IS NULL OR m.valid_to >= :today)),
                                        false),
                               coalesce(bool_or(m.valid_from > :today), false),
                               coalesce(bool_or(m.valid_to >= :graceFrom), false)
                        FROM student s
                        LEFT JOIN student_membership m ON m.student_id = s.id
                        WHERE s.account_id IS NOT NULL
                        GROUP BY s.id, s.account_id, s.account_disabled_by
                        ORDER BY s.id
                        """)
                .setParameter("today", today).setParameter("graceFrom", graceFrom).getResultList();
        return rows.stream().map(row -> {
            Object[] columns = (Object[]) row;
            return new LifecycleRow((UUID) columns[0], (UUID) columns[1], disabledBy(columns[2]),
                    ((Number) columns[3]).longValue() > 0, (Boolean) columns[4], (Boolean) columns[5],
                    (Boolean) columns[6]);
        }).toList();
    }

    /** The student linked to the account with the group of the date, in one statement. */
    Optional<LinkedStudent> linkedStudent(UUID accountId, LocalDate on) {
        List<?> rows = entityManager.createNativeQuery("""
                        SELECT s.id, s.first_name, m.group_id, g.code, s.account_disabled_by
                        FROM student s
                        LEFT JOIN student_membership m ON m.student_id = s.id
                            AND m.valid_from <= :on AND (m.valid_to IS NULL OR m.valid_to >= :on)
                        LEFT JOIN student_group g ON g.id = m.group_id
                        WHERE s.account_id = :account
                        """)
                .setParameter("account", accountId).setParameter("on", on).getResultList();
        return rows.stream().findFirst().map(row -> {
            Object[] columns = (Object[]) row;
            return new LinkedStudent((UUID) columns[0], (String) columns[1], (UUID) columns[2], (String) columns[3],
                    disabledBy(columns[4]));
        });
    }

    private static StudentRow studentRow(Object[] columns) {
        StudentRef ref = new StudentRef((UUID) columns[0], (String) columns[1], (String) columns[2],
                (String) columns[3]);
        return new StudentRow(ref, (String) columns[4], (UUID) columns[5], disabledBy(columns[6]),
                ((Number) columns[7]).longValue(), (Boolean) columns[8], (Boolean) columns[9]);
    }

    private static DisabledBy disabledBy(Object value) {
        return value == null ? null : DisabledBy.valueOf(value.toString());
    }
}
