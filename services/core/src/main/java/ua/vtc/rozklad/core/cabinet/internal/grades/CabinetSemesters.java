package ua.vtc.rozklad.core.cabinet.internal.grades;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.cabinet.internal.grades.GradesDtos.SemesterDto;

/**
 * The semester a student read covers: the one asked for, otherwise the active one. One native statement on the
 * calendar's {@code semester} table, like the curator's context read: {@code CalendarQueries.semester} also loads the
 * academic year, which a student read does not need, and every statement counts in the read budgets.
 */
@Component
public class CabinetSemesters {

    private static final String COLUMNS = "SELECT s.id AS id, s.name AS name, s.starts_on AS starts_on, "
            + "s.ends_on AS ends_on, s.active AS active FROM semester s ";

    private final EntityManager entityManager;

    CabinetSemesters(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    /**
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException an unknown {@code semesterId}
     * @throws ua.vtc.rozklad.core.shared.error.BusinessRuleException 422 {@code CABINET_NO_SEMESTER}: none asked for
     *         and none active
     */
    public SemesterDto resolve(UUID semesterId) {
        var query = semesterId == null
                ? entityManager.createNativeQuery(COLUMNS + "WHERE s.active ORDER BY s.starts_on DESC LIMIT 1",
                Tuple.class)
                : entityManager.createNativeQuery(COLUMNS + "WHERE s.id = :id", Tuple.class)
                .setParameter("id", semesterId);
        @SuppressWarnings("unchecked")
        List<Tuple> rows = query.getResultList();
        if (rows.isEmpty()) {
            throw semesterId == null ? CabinetProblems.noSemester() : CabinetProblems.semesterNotFound();
        }
        return semester(rows.getFirst());
    }

    /** The active semester (the latest by start when several are active); empty when none is active. */
    public Optional<SemesterDto> active() {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(COLUMNS + "WHERE s.active ORDER BY s.starts_on DESC LIMIT 1",
                Tuple.class).getResultList();
        return rows.stream().findFirst().map(CabinetSemesters::semester);
    }

    private static SemesterDto semester(Tuple row) {
        return new SemesterDto(uuid(row.get("id")), (String) row.get("name"), date(row.get("starts_on")),
                date(row.get("ends_on")), Boolean.TRUE.equals(row.get("active")));
    }

    private static UUID uuid(Object value) {
        return value instanceof UUID id ? id : UUID.fromString(value.toString());
    }

    private static LocalDate date(Object value) {
        return value instanceof LocalDate date ? date : ((java.sql.Date) value).toLocalDate();
    }
}
