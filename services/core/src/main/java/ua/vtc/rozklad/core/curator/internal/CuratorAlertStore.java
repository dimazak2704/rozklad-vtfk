package ua.vtc.rozklad.core.curator.internal;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.time.Instant;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.internal.alert.AlertRules.Reached;
import ua.vtc.rozklad.core.curator.internal.alert.AlertRules.Stored;
import ua.vtc.rozklad.core.shared.domain.Ids;

/**
 * Table {@code curator_alert} (V2_403) in native SQL: the evaluator's rows of one group, idempotent inserts (a second
 * evaluator running at the same moment inserts nothing twice), withdrawals and the deliveries notification
 * acknowledges. Each method is one statement.
 */
@Component
class CuratorAlertStore {

    static final String KIND_ABSENCES = "ABSENCES";

    /** Groups that may get alerts: active, with a curator who can sign in; {@code %s} narrows to one group. */
    private static final String CURATED_GROUPS = """
            SELECT sg.id AS id, sg.code AS code, t.id AS teacher_id, t.account_id AS account_id
            FROM student_group sg JOIN teacher t ON t.id = sg.curator_teacher_id
            WHERE sg.active AND t.active AND t.account_id IS NOT NULL %s
            ORDER BY sg.code, sg.id
            """;

    private final EntityManager entityManager;

    CuratorAlertStore(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    /** A group with the curator the alerts and summaries are addressed to. */
    record CuratedTarget(UUID groupId, String code, UUID teacherId, UUID accountId) {
    }

    /** An undelivered alert. */
    record PendingAlert(UUID id, UUID studentId, UUID groupId, int threshold, String period, AbsenceLevel level,
                        int measuredHours, Instant raisedAt) {
    }

    List<CuratedTarget> curatedGroups() {
        return targets(entityManager.createNativeQuery(CURATED_GROUPS.formatted(""), Tuple.class).getResultList());
    }

    List<CuratedTarget> curatedGroup(UUID groupId) {
        return targets(entityManager.createNativeQuery(CURATED_GROUPS.formatted("AND sg.id = :groupId"), Tuple.class)
                .setParameter("groupId", groupId).getResultList());
    }

    /** Every alert of the students in the semester, of any group. */
    List<StoredRow> stored(UUID semesterId, Collection<UUID> studentIds) {
        if (studentIds.isEmpty()) {
            return List.of();
        }
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery("""
                        SELECT a.id AS id, a.student_id AS student_id, a.threshold AS threshold,
                               a.period_key AS period, a.acked_at IS NOT NULL AS delivered
                        FROM curator_alert a
                        WHERE a.semester_id = :semesterId AND a.kind = :kind AND a.student_id IN (:students)""",
                        Tuple.class)
                .setParameter("semesterId", semesterId)
                .setParameter("kind", KIND_ABSENCES)
                .setParameter("students", studentIds)
                .getResultList();
        return rows.stream().map(row -> new StoredRow(uuid(row.get("student_id")), new Stored(uuid(row.get("id")),
                ((Number) row.get("threshold")).intValue(), (String) row.get("period"),
                Boolean.TRUE.equals(row.get("delivered"))))).toList();
    }

    record StoredRow(UUID studentId, Stored alert) {
    }

    /** Inserts the alert unless the same crossing is stored; {@code delivered} stores it as told. @return inserted */
    boolean insert(UUID studentId, UUID groupId, UUID semesterId, Reached reached, boolean delivered, Instant now) {
        return entityManager.createNativeQuery(("""
                        INSERT INTO curator_alert (id, student_id, group_id, semester_id, kind, threshold, period_key,
                                                   level, measured_hours, raised_at, acked_at)
                        VALUES (:id, :student, :group, :semester, :kind, :threshold, :period, :level, :hours, :now,
                                %s)
                        ON CONFLICT ON CONSTRAINT uq_curator_alert DO NOTHING""").formatted(delivered ? ":now" : "NULL"))
                .setParameter("id", Ids.newId())
                .setParameter("student", studentId)
                .setParameter("group", groupId)
                .setParameter("semester", semesterId)
                .setParameter("kind", KIND_ABSENCES)
                .setParameter("threshold", reached.threshold())
                .setParameter("period", reached.period())
                .setParameter("level", reached.level().name())
                .setParameter("hours", reached.measuredHours())
                .setParameter("now", now)
                .executeUpdate() == 1;
    }

    /** Deletes the alerts that are still undelivered. @return deleted rows */
    int withdraw(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return 0;
        }
        return entityManager.createNativeQuery("DELETE FROM curator_alert WHERE id IN (:ids) AND acked_at IS NULL")
                .setParameter("ids", ids)
                .executeUpdate();
    }

    /** The curated groups with their undelivered alerts, oldest first. */
    record Snapshot(List<CuratedTarget> groups, List<PendingAlert> alerts) {
    }

    /** {@link #curatedGroups()} and the undelivered alerts of those groups in one statement. */
    Snapshot curatedGroupsWithPending() {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery("""
                        SELECT sg.id AS id, sg.code AS code, t.id AS teacher_id, t.account_id AS account_id,
                               a.id AS alert_id, a.student_id AS student_id, a.threshold AS threshold,
                               a.period_key AS period, a.level AS level, a.measured_hours AS hours,
                               a.raised_at AS raised_at
                        FROM student_group sg JOIN teacher t ON t.id = sg.curator_teacher_id
                             LEFT JOIN curator_alert a ON a.group_id = sg.id AND a.acked_at IS NULL
                        WHERE sg.active AND t.active AND t.account_id IS NOT NULL
                        ORDER BY sg.code, sg.id, a.raised_at, a.id""", Tuple.class)
                .getResultList();
        java.util.Map<UUID, CuratedTarget> groups = new java.util.LinkedHashMap<>();
        List<PendingAlert> alerts = new java.util.ArrayList<>();
        for (Tuple row : rows) {
            UUID groupId = uuid(row.get("id"));
            groups.computeIfAbsent(groupId, id -> new CuratedTarget(id, (String) row.get("code"),
                    uuid(row.get("teacher_id")), uuid(row.get("account_id"))));
            if (row.get("alert_id") != null) {
                alerts.add(new PendingAlert(uuid(row.get("alert_id")), uuid(row.get("student_id")), groupId,
                        ((Number) row.get("threshold")).intValue(), (String) row.get("period"),
                        AbsenceLevel.valueOf((String) row.get("level")), ((Number) row.get("hours")).intValue(),
                        instant(row.get("raised_at"))));
            }
        }
        return new Snapshot(List.copyOf(groups.values()), List.copyOf(alerts));
    }

    /** Marks the alerts delivered; already delivered and unknown ids are left alone. @return newly marked rows */
    int ack(Collection<UUID> ids, Instant now) {
        if (ids.isEmpty()) {
            return 0;
        }
        return entityManager.createNativeQuery(
                        "UPDATE curator_alert SET acked_at = :now WHERE id IN (:ids) AND acked_at IS NULL")
                .setParameter("now", now)
                .setParameter("ids", ids)
                .executeUpdate();
    }

    @SuppressWarnings("unchecked")
    private static List<CuratedTarget> targets(List<?> rows) {
        return ((List<Tuple>) rows).stream().map(row -> new CuratedTarget(uuid(row.get("id")),
                (String) row.get("code"), uuid(row.get("teacher_id")), uuid(row.get("account_id")))).toList();
    }

    private static UUID uuid(Object value) {
        return value instanceof UUID id ? id : UUID.fromString(value.toString());
    }

    private static Instant instant(Object value) {
        return switch (value) {
            case Instant instant -> instant;
            case java.time.OffsetDateTime time -> time.toInstant();
            case java.sql.Timestamp timestamp -> timestamp.toInstant();
            default -> throw new IllegalArgumentException("not a timestamp: " + value.getClass());
        };
    }
}
