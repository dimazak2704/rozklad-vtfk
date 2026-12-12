package ua.vtc.rozklad.core.curator.internal.access;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * What the access panel reads from the database (lane 3-3b): who may open a group (its curator or an admin, as
 * everywhere in the curator's views; anybody else is treated as an unknown id), the roster of a day with each
 * student's linked account, e-mail presence and latest claim code. One statement per method.
 */
@Component
class AccessRoster {

    /** Bound instead of a missing account id: matches no teacher. */
    private static final UUID NO_ACCOUNT = new UUID(0, 0);

    private static final String GROUP = """
            SELECT sg.id AS id, sg.code AS code, coalesce(cur.account_id = :account, false) AS mine
            FROM student_group sg LEFT JOIN teacher cur ON cur.id = sg.curator_teacher_id
            WHERE sg.id = :groupId
            """;

    /** The open code wins over a newer revoked one (there is at most one open code per student). */
    private static final String ROSTER = """
            SELECT s.id AS id, s.last_name AS last_name, s.first_name AS first_name, s.middle_name AS middle_name,
                   s.account_id AS account_id, (s.email IS NOT NULL AND s.email <> '') AS has_email,
                   c.revoked_at AS revoked_at, c.expires_at AS expires_at, c.created_at AS claim_created_at
            FROM student_membership m JOIN student s ON s.id = m.student_id
                 LEFT JOIN LATERAL (
                     SELECT sc.revoked_at, sc.expires_at, sc.created_at FROM student_claim sc
                     WHERE sc.student_id = s.id
                     ORDER BY (sc.revoked_at IS NULL) DESC, sc.created_at DESC
                     LIMIT 1) c ON true
            WHERE m.group_id = :groupId AND m.valid_from <= :day AND (m.valid_to IS NULL OR m.valid_to >= :day)
            """;

    /** The groups the student is in on the day, the one the caller curates first. */
    private static final String STUDENT_GROUP = """
            SELECT sg.id AS id, sg.code AS code, coalesce(cur.account_id = :account, false) AS mine
            FROM student_membership m JOIN student_group sg ON sg.id = m.group_id
                 LEFT JOIN teacher cur ON cur.id = sg.curator_teacher_id
            WHERE m.student_id = :studentId AND m.valid_from <= :day AND (m.valid_to IS NULL OR m.valid_to >= :day)
            ORDER BY mine DESC, m.valid_from DESC, sg.id
            """;

    private final EntityManager entityManager;

    AccessRoster(EntityManager entityManager) {
        this.entityManager = entityManager;
    }

    /** The group if the caller curates it or is an admin; empty otherwise and for an unknown id. */
    Optional<Group> group(UUID groupId, CurrentUser user) {
        List<Tuple> rows = entityManager.createNativeQuery(GROUP, Tuple.class)
                .setParameter("groupId", groupId)
                .setParameter("account", account(user))
                .getResultList();
        return rows.stream().map(AccessRoster::group).filter(group -> user.isAdmin() || group.mine()).findFirst();
    }

    /**
     * The group the student is in on {@code day} that the caller may open (any of them for an admin); empty when the
     * student is in none of the caller's groups that day, or unknown.
     */
    Optional<Group> studentGroup(UUID studentId, LocalDate day, CurrentUser user) {
        List<Tuple> rows = entityManager.createNativeQuery(STUDENT_GROUP, Tuple.class)
                .setParameter("studentId", studentId)
                .setParameter("day", day)
                .setParameter("account", account(user))
                .getResultList();
        return rows.stream().map(AccessRoster::group).filter(group -> user.isAdmin() || group.mine()).findFirst();
    }

    /** The students of the group on {@code day}, unordered. */
    List<Row> roster(UUID groupId, LocalDate day) {
        List<Tuple> rows = entityManager.createNativeQuery(ROSTER, Tuple.class)
                .setParameter("groupId", groupId)
                .setParameter("day", day)
                .getResultList();
        return rows.stream().map(AccessRoster::row).toList();
    }

    private static Row row(Tuple row) {
        Instant claimCreated = instant(row.get("claim_created_at"));
        Claim claim = claimCreated == null ? null
                : new Claim(instant(row.get("revoked_at")), instant(row.get("expires_at")), claimCreated);
        Object account = row.get("account_id");
        return new Row(new StudentRef(uuid(row.get("id")), row.get("last_name", String.class),
                row.get("first_name", String.class), row.get("middle_name", String.class)),
                account == null ? null : uuid(account), Boolean.TRUE.equals(row.get("has_email")), claim);
    }

    private static Group group(Tuple row) {
        return new Group(uuid(row.get("id")), row.get("code", String.class), Boolean.TRUE.equals(row.get("mine")));
    }

    private static UUID account(CurrentUser user) {
        return user.id() == null ? NO_ACCOUNT : user.id();
    }

    private static UUID uuid(Object value) {
        return value instanceof UUID id ? id : UUID.fromString(value.toString());
    }

    private static Instant instant(Object value) {
        return switch (value) {
            case null -> null;
            case Instant instant -> instant;
            case OffsetDateTime time -> time.toInstant();
            case java.sql.Timestamp timestamp -> timestamp.toInstant();
            default -> throw new IllegalStateException("unexpected timestamp type " + value.getClass().getName());
        };
    }

    /** {@code mine}: the caller is the group's curator (an admin may open the others too). */
    record Group(UUID id, String code, boolean mine) {
    }

    record Row(StudentRef student, UUID accountId, boolean hasEmail, Claim claim) {
    }

    /** The latest claim code: revoked or not, until when, issued when. */
    record Claim(Instant revokedAt, Instant expiresAt, Instant createdAt) {
    }
}
