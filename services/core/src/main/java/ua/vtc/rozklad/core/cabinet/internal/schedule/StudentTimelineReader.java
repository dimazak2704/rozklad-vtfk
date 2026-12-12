package ua.vtc.rozklad.core.cabinet.internal.schedule;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.sql.Date;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentTimeline.GroupSpan;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentTimeline.GroupSubgroupSpan;

/**
 * Loads a {@link StudentTimeline} with one statement: the memberships, the subgroup rows, the change stamps of those
 * groups in the range and the SCHEDULE seen mark. {@code ContingentQueries} answers per group, not per student, so the
 * cabinet reads the contingent tables read-only, as the curator module does (no entity or repository of the
 * contingent is used, ROADMAP §5.1). An open subgroup row ends with its semester.
 */
@Component
public class StudentTimelineReader {

    private static final String TIMELINE = """
            WITH spans AS (
                SELECT m.group_id, g.code, m.valid_from, m.valid_to
                FROM student_membership m
                JOIN student_group g ON g.id = m.group_id
                WHERE m.student_id = :student AND m.valid_from <= :to AND (m.valid_to IS NULL OR m.valid_to >= :from)
            )
            SELECT 'G' AS kind, group_id AS ref, code AS text, CAST(NULL AS uuid) AS discipline_id,
                   CAST(NULL AS integer) AS number, valid_from, valid_to, CAST(NULL AS timestamptz) AS stamp
            FROM spans
            UNION ALL
            SELECT 'S', s.group_id, NULL, s.discipline_id, s.subgroup_number, s.valid_from,
                   LEAST(COALESCE(s.valid_to, sem.ends_on), sem.ends_on), NULL
            FROM student_subgroup s
            JOIN semester sem ON sem.id = s.semester_id
            WHERE s.student_id = :student AND s.valid_from <= :to
              AND LEAST(COALESCE(s.valid_to, sem.ends_on), sem.ends_on) >= :from
            UNION ALL
            SELECT 'C', c.id, NULL, NULL, NULL, NULL, NULL, c.updated_at
            FROM change c
            WHERE c.group_id IN (SELECT group_id FROM spans) AND c.date BETWEEN :from AND :to
            UNION ALL
            SELECT 'V', NULL, NULL, NULL, NULL, NULL, NULL, v.seen_at
            FROM cabinet_seen v
            WHERE v.student_id = :student AND v.area = 'SCHEDULE'
            ORDER BY 1, 6
            """;

    private final EntityManager entityManager;

    StudentTimelineReader(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    /** Spans sharing a day with {@code [from, to]}, not clipped to it. */
    public StudentTimeline read(UUID studentId, LocalDate from, LocalDate to) {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(TIMELINE, Tuple.class)
                .setParameter("student", studentId)
                .setParameter("from", from)
                .setParameter("to", to)
                .getResultList();
        List<GroupSpan> groups = new ArrayList<>();
        List<GroupSubgroupSpan> subgroups = new ArrayList<>();
        Map<UUID, Instant> stamps = new HashMap<>();
        Instant seenAt = null;
        for (Tuple row : rows) {
            UUID ref = row.get("ref", UUID.class);
            switch (row.get("kind", String.class)) {
                case "G" -> groups.add(new GroupSpan(ref, row.get("text", String.class), date(row.get("valid_from")),
                        date(row.get("valid_to"))));
                case "S" -> subgroups.add(new GroupSubgroupSpan(ref, row.get("discipline_id", UUID.class),
                        ((Number) row.get("number")).intValue(), date(row.get("valid_from")),
                        date(row.get("valid_to"))));
                case "C" -> stamps.put(ref, instant(row.get("stamp")));
                case "V" -> seenAt = instant(row.get("stamp"));
                default -> throw new IllegalStateException("unexpected timeline row " + row.get("kind"));
            }
        }
        return new StudentTimeline(studentId, groups, subgroups, stamps, seenAt);
    }

    private static LocalDate date(Object value) {
        return switch (value) {
            case null -> null;
            case LocalDate date -> date;
            case Date date -> date.toLocalDate();
            default -> throw new IllegalStateException("unexpected date type " + value.getClass());
        };
    }

    private static Instant instant(Object value) {
        return switch (value) {
            case null -> null;
            case Instant instant -> instant;
            case Timestamp timestamp -> timestamp.toInstant();
            case OffsetDateTime offset -> offset.toInstant();
            default -> throw new IllegalStateException("unexpected timestamp type " + value.getClass());
        };
    }
}
