package ua.vtc.rozklad.core.rating.internal;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.time.LocalDate;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.contingent.Funding;

/**
 * Small native reads the student side of the rating needs and no read API offers: a semester by id, the active one
 * or the one holding a date; the student's group and funding on a date. One statement each, like the curator's and
 * the cabinet's own context reads of the same calendar and contingent tables (read only, never written here).
 */
@Component
public class RatingReads {

    private static final String SEMESTER = "SELECT s.id AS id, s.name AS name, s.starts_on AS starts_on, "
            + "s.ends_on AS ends_on FROM semester s ";

    private static final String STUDENT_ON = """
            SELECT (SELECT m.group_id FROM student_membership m
                    WHERE m.student_id = :student AND m.valid_from <= :day
                      AND (m.valid_to IS NULL OR m.valid_to >= :day)
                    ORDER BY m.valid_from DESC LIMIT 1) AS group_id,
                   (SELECT f.funding FROM student_funding f
                    WHERE f.student_id = :student AND f.valid_from <= :day
                    ORDER BY f.valid_from DESC LIMIT 1) AS funding
            """;

    private final EntityManager entityManager;

    RatingReads(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    /** The semester with the id. */
    public Optional<SemesterRow> semester(UUID id) {
        return first(entityManager.createNativeQuery(SEMESTER + "WHERE s.id = :id", Tuple.class)
                .setParameter("id", id).getResultList());
    }

    /** The active semester (the latest if several are marked). */
    public Optional<SemesterRow> activeSemester() {
        return first(entityManager.createNativeQuery(SEMESTER + "WHERE s.active ORDER BY s.starts_on DESC LIMIT 1",
                Tuple.class).getResultList());
    }

    /** The semester whose dates hold the day (the latest start if they overlap). */
    public Optional<SemesterRow> semesterOn(LocalDate day) {
        return first(entityManager.createNativeQuery(SEMESTER
                        + "WHERE s.starts_on <= :day AND s.ends_on >= :day ORDER BY s.starts_on DESC LIMIT 1",
                Tuple.class).setParameter("day", day).getResultList());
    }

    /** Names of the semesters by id; unknown ids are absent. One statement, none for an empty list. */
    public Map<UUID, String> semesterNames(Collection<UUID> ids) {
        if (ids.isEmpty()) {
            return Map.of();
        }
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery("SELECT s.id AS id, s.name AS name FROM semester s "
                + "WHERE s.id IN (:ids)", Tuple.class).setParameter("ids", ids).getResultList();
        Map<UUID, String> names = new HashMap<>();
        rows.forEach(row -> names.put(uuid(row.get("id")), (String) row.get("name")));
        return names;
    }

    /** The student's group (the latest membership holding the day) and funding on the day; either may be absent. */
    public StudentOn studentOn(UUID studentId, LocalDate day) {
        Tuple row = (Tuple) entityManager.createNativeQuery(STUDENT_ON, Tuple.class)
                .setParameter("student", studentId)
                .setParameter("day", day)
                .getSingleResult();
        Object group = row.get("group_id");
        Object funding = row.get("funding");
        return new StudentOn(group == null ? null : uuid(group),
                funding == null ? null : Funding.valueOf(funding.toString()));
    }

    @SuppressWarnings("unchecked")
    private static Optional<SemesterRow> first(List<?> rows) {
        return ((List<Tuple>) rows).stream().findFirst().map(row -> new SemesterRow(uuid(row.get("id")),
                (String) row.get("name"), date(row.get("starts_on")), date(row.get("ends_on"))));
    }

    private static UUID uuid(Object value) {
        return value instanceof UUID id ? id : UUID.fromString(value.toString());
    }

    private static LocalDate date(Object value) {
        return value instanceof LocalDate date ? date : ((java.sql.Date) value).toLocalDate();
    }

    public record SemesterRow(UUID id, String name, LocalDate startsOn, LocalDate endsOn) {
    }

    /**
     * @param groupId {@code null} when the student is in no group that day (leave, before enrolment, after leaving)
     * @param funding {@code null} when no funding is recorded up to that day
     */
    public record StudentOn(UUID groupId, Funding funding) {
    }
}
