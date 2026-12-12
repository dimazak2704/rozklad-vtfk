package ua.vtc.rozklad.core.cabinet.internal.schedule;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.sql.Date;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentTimeline.GroupSpan;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentTimeline.GroupSubgroupSpan;

/**
 * Loads a {@link StudentTimeline} with one statement. {@code ContingentQueries} answers per group, not per student, so
 * the cabinet reads the contingent tables read-only, as the curator module does (no entity or repository of the
 * contingent is used, ROADMAP §5.1). An open subgroup row ends with its semester.
 */
@Component
public class StudentTimelineReader {

    private static final String TIMELINE = """
            SELECT 'G' AS kind, m.group_id, g.code AS group_code, CAST(NULL AS uuid) AS discipline_id,
                   CAST(NULL AS integer) AS number, m.valid_from, m.valid_to
            FROM student_membership m
            JOIN student_group g ON g.id = m.group_id
            WHERE m.student_id = :student AND m.valid_from <= :to AND (m.valid_to IS NULL OR m.valid_to >= :from)
            UNION ALL
            SELECT 'S', s.group_id, NULL, s.discipline_id, s.subgroup_number, s.valid_from,
                   LEAST(COALESCE(s.valid_to, sem.ends_on), sem.ends_on)
            FROM student_subgroup s
            JOIN semester sem ON sem.id = s.semester_id
            WHERE s.student_id = :student AND s.valid_from <= :to
              AND LEAST(COALESCE(s.valid_to, sem.ends_on), sem.ends_on) >= :from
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
        for (Tuple row : rows) {
            UUID groupId = row.get("group_id", UUID.class);
            LocalDate validFrom = date(row.get("valid_from"));
            LocalDate validTo = date(row.get("valid_to"));
            if ("G".equals(row.get("kind", String.class))) {
                groups.add(new GroupSpan(groupId, row.get("group_code", String.class), validFrom, validTo));
            } else {
                subgroups.add(new GroupSubgroupSpan(groupId, row.get("discipline_id", UUID.class),
                        ((Number) row.get("number")).intValue(), validFrom, validTo));
            }
        }
        return new StudentTimeline(studentId, groups, subgroups);
    }

    private static LocalDate date(Object value) {
        return switch (value) {
            case null -> null;
            case LocalDate date -> date;
            case Date date -> date.toLocalDate();
            default -> throw new IllegalStateException("unexpected date type " + value.getClass());
        };
    }
}
