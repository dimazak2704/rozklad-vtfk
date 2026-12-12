package ua.vtc.rozklad.core.classroom.internal;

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
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Names the classroom module shows, read by native SQL from the catalog and calendar tables (the journal is read
 * only through {@code JournalQueries}): the caller's teacher card, the semester, groups with their curators,
 * disciplines and teachers. Every method is one statement whatever the number of ids.
 */
@Component
class ClassroomDirectory {

    /** Bound instead of a missing id: matches nothing. */
    private static final UUID NOBODY = new UUID(0, 0);

    private static final String SEMESTER = """
            SELECT s.id AS id, s.name AS name, s.starts_on AS starts_on, s.ends_on AS ends_on, y.name AS year_name
            FROM semester s LEFT JOIN academic_year y ON y.id = s.academic_year_id
            WHERE %s
            ORDER BY s.starts_on DESC
            LIMIT 1
            """;

    /** Groups with curators, disciplines and teachers in one statement (a kind letter per row). */
    private static final String NAMES = """
            SELECT 'G' AS kind, sg.id AS id, sg.code AS name, CAST(NULL AS varchar) AS short_name,
                   sg.curator_teacher_id AS curator_id, cur.short_name AS curator_short, cur.email AS curator_email,
                   cur.account_id AS curator_account
            FROM student_group sg LEFT JOIN teacher cur ON cur.id = sg.curator_teacher_id
            WHERE sg.id IN (:groups)
            UNION ALL
            SELECT 'D', d.id, d.name, d.short_name, CAST(NULL AS uuid), CAST(NULL AS varchar), CAST(NULL AS varchar),
                   CAST(NULL AS uuid)
            FROM discipline d WHERE d.id IN (:disciplines)
            UNION ALL
            SELECT 'T', t.id, t.short_name, CAST(NULL AS varchar), CAST(NULL AS uuid), CAST(NULL AS varchar),
                   CAST(NULL AS varchar), CAST(NULL AS uuid)
            FROM teacher t WHERE t.id IN (:teachers)
            """;

    private final EntityManager entityManager;

    ClassroomDirectory(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    /** The teacher linked to the caller's account, with the college e-mail; empty without one. */
    Optional<TeacherCard> teacherOf(CurrentUser user) {
        if (user.id() == null) {
            return Optional.empty();
        }
        List<Tuple> rows = entityManager.createNativeQuery("""
                        SELECT t.id AS id, t.short_name AS short_name, t.email AS email
                        FROM teacher t WHERE t.account_id = :account""", Tuple.class)
                .setParameter("account", user.id())
                .getResultList();
        return rows.stream().findFirst().map(row -> new TeacherCard(uuid(row.get("id")),
                row.get("short_name", String.class), blankToNull(row.get("email", String.class))));
    }

    /**
     * The semester ({@code semesterId}, otherwise the active one).
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException an unknown semester
     * @throws ua.vtc.rozklad.core.shared.error.BusinessRuleException no id and no active semester
     */
    Semester semester(UUID semesterId) {
        var query = entityManager.createNativeQuery(SEMESTER.formatted(semesterId == null ? "s.active" : "s.id = :id"),
                Tuple.class);
        if (semesterId != null) {
            query.setParameter("id", semesterId);
        }
        List<Tuple> rows = query.getResultList();
        if (rows.isEmpty()) {
            throw semesterId == null ? ClassroomProblems.noSemester() : ClassroomProblems.semesterNotFound();
        }
        Tuple row = rows.getFirst();
        LocalDate startsOn = date(row.get("starts_on"));
        return new Semester(uuid(row.get("id")), row.get("name", String.class), startsOn,
                ClassroomNames.years(row.get("year_name", String.class), startsOn));
    }

    /**
     * Groups (with their curators), disciplines and teachers by id in one statement; unknown ids are absent.
     */
    Names names(Collection<UUID> groupIds, Collection<UUID> disciplineIds, Collection<UUID> teacherIds) {
        Names names = new Names(new HashMap<>(), new HashMap<>(), new HashMap<>());
        if (groupIds.isEmpty() && disciplineIds.isEmpty() && teacherIds.isEmpty()) {
            return names;
        }
        List<Tuple> rows = entityManager.createNativeQuery(NAMES, Tuple.class)
                .setParameter("groups", orNobody(groupIds))
                .setParameter("disciplines", orNobody(disciplineIds))
                .setParameter("teachers", orNobody(teacherIds))
                .getResultList();
        for (Tuple row : rows) {
            UUID id = uuid(row.get("id"));
            String name = row.get("name", String.class);
            switch (row.get("kind", String.class)) {
                case "G" -> {
                    Object curator = row.get("curator_id");
                    Object account = row.get("curator_account");
                    names.groups().put(id, new GroupCard(id, name, curator == null ? null : uuid(curator),
                            row.get("curator_short", String.class),
                            blankToNull(row.get("curator_email", String.class)),
                            account == null ? null : uuid(account)));
                }
                case "D" -> names.disciplines().put(id, new DisciplineCard(id, name,
                        row.get("short_name", String.class)));
                default -> names.teachers().put(id, name);
            }
        }
        return names;
    }

    Map<UUID, GroupCard> groups(Collection<UUID> ids) {
        return names(ids, List.of(), List.of()).groups();
    }

    Map<UUID, DisciplineCard> disciplines(Collection<UUID> ids) {
        return names(List.of(), ids, List.of()).disciplines();
    }

    Map<UUID, String> teacherNames(Collection<UUID> ids) {
        return names(List.of(), List.of(), ids).teachers();
    }

    /** The group with its curator. @throws ua.vtc.rozklad.core.shared.error.NotFoundException an unknown group */
    GroupCard group(UUID groupId) {
        GroupCard group = groups(List.of(groupId == null ? NOBODY : groupId)).get(groupId);
        if (group == null) {
            throw ClassroomProblems.groupNotFound();
        }
        return group;
    }

    private static Collection<UUID> orNobody(Collection<UUID> ids) {
        return ids.isEmpty() ? List.of(NOBODY) : ids;
    }

    private static UUID uuid(Object value) {
        return value instanceof UUID id ? id : UUID.fromString(value.toString());
    }

    private static LocalDate date(Object value) {
        return value instanceof LocalDate date ? date : ((java.sql.Date) value).toLocalDate();
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }

    /** The caller's teacher card: the id, the short name and the college e-mail (may be missing). */
    record TeacherCard(UUID id, String shortName, String email) {
    }

    /** A semester and its academic year as {@code {years}} shows it. */
    record Semester(UUID id, String name, LocalDate startsOn, String years) {
    }

    /** A group, its curator (all may be missing) and the curator's account. */
    record GroupCard(UUID id, String code, UUID curatorId, String curatorShortName, String curatorEmail,
                     UUID curatorAccount) {
    }

    record DisciplineCard(UUID id, String name, String shortName) {
    }

    /** What {@link #names} found, by id. */
    record Names(Map<UUID, GroupCard> groups, Map<UUID, DisciplineCard> disciplines, Map<UUID, String> teachers) {
    }
}
