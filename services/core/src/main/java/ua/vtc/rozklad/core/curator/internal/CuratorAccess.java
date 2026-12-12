package ua.vtc.rozklad.core.curator.internal;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.CuratorRules;
import ua.vtc.rozklad.core.curator.RiskParameters;
import ua.vtc.rozklad.core.curator.ThresholdScope;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Who may open a group in the curator's views (C-01, DEC-05): the group's curator ({@code curator_teacher_id} is the
 * teacher linked to the caller's account) and every ADMIN. Anybody else gets 404, the same as for an unknown id.
 * Each check is one statement; the curator is derived on every request, never stored.
 */
@Component
class CuratorAccess {

    /** Bound instead of a missing account id: matches no teacher. */
    private static final UUID NO_ACCOUNT = new UUID(0, 0);

    private static final String COLUMNS = """
            SELECT sg.id AS id, sg.code AS code, sg.course AS course, sg.active AS active,
                   sg.curator_teacher_id AS curator_id, cur.short_name AS curator_short,
                   cur.display_name AS curator_display,
                   coalesce(cur.account_id = :account, false) AS mine
            """;

    private static final String GROUP = COLUMNS + """
            FROM student_group sg LEFT JOIN teacher cur ON cur.id = sg.curator_teacher_id
            WHERE sg.id = :groupId
            """;

    /** The semester (given or active) and the rule set, joined to one row of the group (or of nothing). */
    private static final String CONTEXT_COLUMNS = """
            , s.id AS semester_id, s.name AS semester_name, s.starts_on AS starts_on, s.ends_on AS ends_on,
              r.version AS rules_version, r.absence_warn_hours AS warn, r.absence_critical_hours AS critical,
              r.threshold_scope AS scope, r.risk_twos_min AS twos_min, r.risk_not_certified_min AS na_min,
              r.risk_average_below AS average_below, r.risk_absence_level AS absence_level,
              r.risk_debts_min AS debts_min
            """;

    private static final String SEMESTER_BY_ID = "LEFT JOIN semester s ON s.id = :semesterId\n";
    private static final String SEMESTER_ACTIVE = "LEFT JOIN semester s ON s.active\n";

    private static final String GROUP_CONTEXT = COLUMNS + CONTEXT_COLUMNS + """
            FROM student_group sg LEFT JOIN teacher cur ON cur.id = sg.curator_teacher_id
                 CROSS JOIN curator_rule_set r
            %s
            WHERE sg.id = :groupId
            """;

    private static final String CONTEXT = """
            SELECT s.id AS semester_id, s.name AS semester_name, s.starts_on AS starts_on, s.ends_on AS ends_on,
                   r.version AS rules_version, r.absence_warn_hours AS warn, r.absence_critical_hours AS critical,
                   r.threshold_scope AS scope, r.risk_twos_min AS twos_min, r.risk_not_certified_min AS na_min,
                   r.risk_average_below AS average_below, r.risk_absence_level AS absence_level,
                   r.risk_debts_min AS debts_min
            FROM curator_rule_set r
            %s
            """;

    private static final String GROUPS = COLUMNS + """
            FROM student_group sg LEFT JOIN teacher cur ON cur.id = sg.curator_teacher_id
            WHERE sg.active AND (:admin OR cur.account_id = :account)
            """;

    private static final String STUDENT_GROUPS = COLUMNS + """
            FROM student_membership m JOIN student_group sg ON sg.id = m.group_id
                 LEFT JOIN teacher cur ON cur.id = sg.curator_teacher_id
            WHERE m.student_id = :studentId AND m.valid_from <= :to AND (m.valid_to IS NULL OR m.valid_to >= :from)
            ORDER BY m.valid_from DESC, sg.id
            """;

    private final EntityManager entityManager;

    CuratorAccess(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    /**
     * The group if the caller curates it or is an admin.
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException otherwise, or for an unknown group
     */
    GroupAccess group(UUID groupId, CurrentUser user) {
        List<Tuple> rows = entityManager.createNativeQuery(GROUP, Tuple.class)
                .setParameter("groupId", groupId)
                .setParameter("account", account(user))
                .getResultList();
        return rows.stream().map(CuratorAccess::access)
                .filter(group -> user.isAdmin() || group.mine())
                .findFirst().orElseThrow(CuratorProblems::groupNotFound);
    }

    /**
     * The group (as {@link #group}), the semester ({@code semesterId}, otherwise the active one) and the rule set in
     * one statement.
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException a group the caller may not open, an unknown semester
     * @throws ua.vtc.rozklad.core.shared.error.BusinessRuleException no {@code semesterId} and no active semester
     */
    GroupContext groupContext(UUID groupId, UUID semesterId, CurrentUser user) {
        var query = entityManager.createNativeQuery(GROUP_CONTEXT.formatted(semesterJoin(semesterId)), Tuple.class)
                .setParameter("groupId", groupId)
                .setParameter("account", account(user));
        if (semesterId != null) {
            query.setParameter("semesterId", semesterId);
        }
        List<Tuple> rows = query.getResultList();
        Tuple row = rows.stream().filter(r -> user.isAdmin() || Boolean.TRUE.equals(r.get("mine")))
                .findFirst().orElseThrow(CuratorProblems::groupNotFound);
        return new GroupContext(access(row), semester(row, semesterId), rules(row));
    }

    /**
     * The semester ({@code semesterId}, otherwise the active one) and the rule set in one statement.
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException an unknown semester
     * @throws ua.vtc.rozklad.core.shared.error.BusinessRuleException no {@code semesterId} and no active semester
     */
    Context context(UUID semesterId) {
        var query = entityManager.createNativeQuery(CONTEXT.formatted(semesterJoin(semesterId)), Tuple.class);
        if (semesterId != null) {
            query.setParameter("semesterId", semesterId);
        }
        List<Tuple> rows = query.getResultList();
        Tuple row = rows.getFirst();
        return new Context(semester(row, semesterId), rules(row));
    }

    /** Active groups the caller curates (every active group for an admin), by code. */
    List<GroupAccess> groups(CurrentUser user) {
        List<Tuple> rows = entityManager.createNativeQuery(GROUPS, Tuple.class)
                .setParameter("account", account(user))
                .setParameter("admin", user.isAdmin())
                .getResultList();
        List<GroupAccess> groups = new ArrayList<>(rows.stream().map(CuratorAccess::access).toList());
        groups.sort(Comparator.comparing(GroupAccess::code, UkrainianOrder.NATURAL).thenComparing(GroupAccess::id));
        return groups;
    }

    /**
     * The student's latest group within {@code [from, to]} that the caller may open (any of them for an admin).
     *
     * @throws ua.vtc.rozklad.core.shared.error.NotFoundException the student was in none of the caller's groups in
     *                                                            the range, or is unknown
     */
    GroupAccess studentGroup(UUID studentId, LocalDate from, LocalDate to, CurrentUser user) {
        List<Tuple> rows = entityManager.createNativeQuery(STUDENT_GROUPS, Tuple.class)
                .setParameter("studentId", studentId)
                .setParameter("from", from)
                .setParameter("to", to)
                .setParameter("account", account(user))
                .getResultList();
        return rows.stream().map(CuratorAccess::access)
                .filter(group -> user.isAdmin() || group.mine())
                .findFirst().orElseThrow(CuratorProblems::studentNotFound);
    }

    /** The student has (or had) a membership in the group, at any time. One statement. */
    boolean wasMember(UUID groupId, UUID studentId) {
        return !entityManager.createNativeQuery("""
                        SELECT 1 FROM student_membership m WHERE m.group_id = :groupId AND m.student_id = :studentId
                        LIMIT 1""")
                .setParameter("groupId", groupId)
                .setParameter("studentId", studentId)
                .getResultList().isEmpty();
    }

    /** The teacher linked to the caller's account; {@code null} without one. One statement. */
    UUID teacherOf(CurrentUser user) {
        if (user.id() == null) {
            return null;
        }
        List<?> rows = entityManager.createNativeQuery("SELECT t.id FROM teacher t WHERE t.account_id = :account")
                .setParameter("account", user.id())
                .getResultList();
        return rows.isEmpty() ? null : uuid(rows.getFirst());
    }

    /** Who a change is attributed to: the curator's short name, otherwise «Адміністратор». */
    static String actorName(GroupAccess group) {
        return group.mine() && group.curator() != null ? group.curator().shortName() : ADMIN_ACTOR;
    }

    /** The actor of an admin's change in the curator's views (as the journal's audit names an admin). */
    static final String ADMIN_ACTOR = "Адміністратор";

    private static String semesterJoin(UUID semesterId) {
        return semesterId == null ? SEMESTER_ACTIVE : SEMESTER_BY_ID;
    }

    private static SemesterRef semester(Tuple row, UUID requested) {
        Object id = row.get("semester_id");
        if (id == null) {
            if (requested != null) {
                throw new NotFoundException("Семестр не знайдено.");
            }
            throw CuratorProblems.noSemester();
        }
        return new SemesterRef(uuid(id), row.get("semester_name", String.class), date(row.get("starts_on")),
                date(row.get("ends_on")));
    }

    private static CuratorRules rules(Tuple row) {
        return new CuratorRules(((Number) row.get("rules_version")).longValue(), number(row, "warn"),
                number(row, "critical"), ThresholdScope.valueOf(row.get("scope", String.class)),
                new RiskParameters(number(row, "twos_min"), number(row, "na_min"),
                        (BigDecimal) row.get("average_below"),
                        AbsenceLevel.valueOf(row.get("absence_level", String.class)), number(row, "debts_min")));
    }

    private static int number(Tuple row, String alias) {
        return ((Number) row.get(alias)).intValue();
    }

    private static LocalDate date(Object value) {
        return value instanceof LocalDate date ? date : ((java.sql.Date) value).toLocalDate();
    }

    private static UUID account(CurrentUser user) {
        return user.id() == null ? NO_ACCOUNT : user.id();
    }

    private static GroupAccess access(Tuple row) {
        Object curator = row.get("curator_id");
        return new GroupAccess(uuid(row.get("id")), row.get("code", String.class),
                ((Number) row.get("course")).intValue(), Boolean.TRUE.equals(row.get("active")),
                curator == null ? null : new Curator(uuid(curator), row.get("curator_short", String.class),
                        row.get("curator_display", String.class)),
                Boolean.TRUE.equals(row.get("mine")));
    }

    private static UUID uuid(Object value) {
        return value instanceof UUID id ? id : UUID.fromString(value.toString());
    }

    /** The group the caller opened; {@code mine}: the caller is its curator (an admin may open others). */
    record GroupAccess(UUID id, String code, int course, boolean active, Curator curator, boolean mine) {
    }

    record Curator(UUID id, String shortName, String displayName) {
    }

    record SemesterRef(UUID id, String name, LocalDate startsOn, LocalDate endsOn) {
    }

    /** The semester a read covers and the rules it measures with. */
    record Context(SemesterRef semester, CuratorRules rules) {
    }

    record GroupContext(GroupAccess group, SemesterRef semester, CuratorRules rules) {
    }
}
