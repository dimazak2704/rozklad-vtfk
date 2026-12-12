package ua.vtc.rozklad.core.curator.internal;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.curator.CuratedGroup;
import ua.vtc.rozklad.core.curator.CuratorExcuse;
import ua.vtc.rozklad.core.curator.CuratorExcuseRepository;
import ua.vtc.rozklad.core.curator.CuratorQueries;
import ua.vtc.rozklad.core.curator.CuratorRules;
import ua.vtc.rozklad.core.curator.ExcuseRange;

/** {@link CuratorQueries} on PostgreSQL: one statement per call. */
@Service
class CuratorQueriesService implements CuratorQueries {

    static final String CURATED_BY_TEACHER = """
            SELECT sg.id AS id, sg.code AS code, sg.course AS course FROM student_group sg
            WHERE sg.active AND sg.curator_teacher_id = :teacherId
            """;

    static final String CURATED_BY_ACCOUNT = """
            SELECT sg.id AS id, sg.code AS code, sg.course AS course FROM student_group sg
                JOIN teacher t ON t.id = sg.curator_teacher_id
            WHERE sg.active AND t.account_id = :accountId
            """;

    private final EntityManager entityManager;
    private final CuratorExcuseRepository excuses;
    private final CuratorRulesService rules;

    CuratorQueriesService(EntityManager entityManager, CuratorExcuseRepository excuses, CuratorRulesService rules) {
        this.entityManager = entityManager;
        this.excuses = excuses;
        this.rules = rules;
    }

    @Override
    @Transactional(readOnly = true)
    public List<CuratedGroup> curatedGroups(UUID teacherId) {
        return groups(CURATED_BY_TEACHER, "teacherId", teacherId);
    }

    /** Active groups curated by the teacher linked to the account, by code (the profile contributor). */
    @Transactional(readOnly = true)
    public List<CuratedGroup> curatedGroupsOfAccount(UUID accountId) {
        return groups(CURATED_BY_ACCOUNT, "accountId", accountId);
    }

    @Override
    @Transactional(readOnly = true)
    public List<ExcuseRange> excuseRanges(UUID groupId, LocalDate from, LocalDate to) {
        if (to.isBefore(from)) {
            throw new IllegalArgumentException("Range ends before it starts: " + from + " – " + to);
        }
        return excuses.findForGroupMembers(groupId, from, to).stream().map(CuratorExcuse::range).toList();
    }

    @Override
    public CuratorRules ruleSet() {
        return rules.rules();
    }

    private List<CuratedGroup> groups(String sql, String parameter, UUID value) {
        List<Tuple> rows = entityManager.createNativeQuery(sql, Tuple.class).setParameter(parameter, value)
                .getResultList();
        return rows.stream()
                .map(row -> new CuratedGroup(uuid(row.get("id")), row.get("code", String.class),
                        ((Number) row.get("course")).intValue()))
                .sorted(Comparator.comparing(CuratedGroup::code, UkrainianOrder.NATURAL)
                        .thenComparing(CuratedGroup::id))
                .toList();
    }

    private static UUID uuid(Object value) {
        return value instanceof UUID id ? id : UUID.fromString(value.toString());
    }
}
