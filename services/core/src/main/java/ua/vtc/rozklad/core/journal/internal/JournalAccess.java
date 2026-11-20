package ua.vtc.rozklad.core.journal.internal;

import static ua.vtc.rozklad.core.journal.internal.NativeValues.bool;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.date;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.integers;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.number;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.text;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.uuid;
import static ua.vtc.rozklad.core.journal.internal.NativeValues.uuids;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Tuple;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Who the caller is in a gradebook (design §11.2), resolved per request with one query that also reads the
 * gradebook, its semester, group and discipline, the owners and the stamp of the ETag (§11.4):
 * <ul>
 *   <li>OWNER: in {@code load_item_teacher} of any load item of (semester, group, discipline), any kind or subgroup,
 *       or the scheduled (not substitute) teacher of an ACTIVE LESSON column of the gradebook;</li>
 *   <li>ADMIN: the ADMIN role (reads all, writes with a reason);</li>
 *   <li>SUBSTITUTE: teaches a LESSON column made by a change whose access has not ended (the pair was at most
 *       {@code app.journal.substitute-access-days} ago); after that the substitute no longer sees the gradebook;</li>
 *   <li>CURATOR: the group's curator, read-only.</li>
 * </ul>
 * Nobody else sees the gradebook: 403 {@code JOURNAL_NOT_OWNER}.
 */
@Component
public class JournalAccess {

    static final String NOT_YOURS = "Цей журнал вам недоступний.";
    static final String READ_ONLY = "Куратор переглядає журнал, але не вносить змін.";
    static final String MANAGE_ONLY = "Стовпці, підгрупи й мітки журналу змінює його власник.";

    /** Owners of gradebook {@code g}: the load's teachers and the scheduled teachers of its active pairs. */
    static final String OWNERS_OF_G = """
            SELECT lt.teacher_id FROM load_item li JOIN load_item_teacher lt ON lt.load_item_id = li.id
            WHERE li.semester_id = g.semester_id AND li.group_id = g.group_id AND li.discipline_id = g.discipline_id
            UNION
            SELECT c.teacher_id FROM journal_column c
            WHERE c.gradebook_id = g.id AND c.kind = 'LESSON' AND c.state = 'ACTIVE' AND c.change_id IS NULL
              AND c.teacher_id IS NOT NULL
            """;

    /**
     * Everything a gradebook read depends on besides the gradebook's own rows (whose changes bump {@code revision}):
     * the group's memberships and their students, the subgroups of the semester, the marks and labels the caller
     * sees and the ones the gradebook's cells, columns and student labels use (another teacher's included), the
     * group's student labels, the group, the discipline and the teachers the read names. Ids with versions, so an
     * update, a delete and an insert all change it.
     */
    private static final String STAMP_OF_G = """
            SELECT md5(coalesce(string_agg(t.k, ',' ORDER BY t.k), '')) FROM (
                SELECT 'm' || m.id || ':' || m.version AS k FROM student_membership m WHERE m.group_id = g.group_id
                UNION ALL
                SELECT 's' || st.id || ':' || st.version FROM student st
                WHERE st.id IN (SELECT m.student_id FROM student_membership m WHERE m.group_id = g.group_id)
                UNION ALL
                SELECT 'u' || x.id || ':' || x.version FROM student_subgroup x
                WHERE x.semester_id = g.semester_id AND x.group_id = g.group_id
                UNION ALL
                SELECT 'k' || k.id || ':' || k.version FROM journal_mark k
                WHERE k.owner_teacher_id IS NULL OR k.owner_teacher_id = me.id
                   OR k.id IN (SELECT e.mark_id FROM journal_entry e WHERE e.gradebook_id = g.id)
                UNION ALL
                SELECT 'l' || l.id || ':' || l.version FROM journal_label l
                WHERE l.owner_teacher_id IS NULL OR l.owner_teacher_id = me.id
                   OR l.id IN (SELECT e.label_id FROM journal_entry e WHERE e.gradebook_id = g.id)
                   OR l.id IN (SELECT c.label_id FROM journal_column c WHERE c.gradebook_id = g.id)
                   OR l.id IN (SELECT b.label_id FROM journal_student_label b WHERE b.group_id = g.group_id)
                UNION ALL
                SELECT 't' || t.id || ':' || t.version FROM teacher t
                WHERE t.id IN (%s)
                   OR t.id IN (SELECT c.teacher_id FROM journal_column c WHERE c.gradebook_id = g.id)
                UNION ALL
                SELECT 'g' || sg.version || ':' || d.version
                UNION ALL
                SELECT 'b' || b.id || ':' || b.version FROM journal_student_label b WHERE b.group_id = g.group_id
                UNION ALL
                SELECT 'e' || s.version
            ) t
            """.formatted(OWNERS_OF_G);

    private static final String HEADER = """
            SELECT g.id AS id, g.semester_id AS semester_id, g.revision AS revision,
                   s.starts_on AS starts_on, s.ends_on AS ends_on, s.bell_profile_id AS bell_profile_id,
                   sg.id AS group_id, sg.code AS group_code, sg.course AS group_course,
                   sg.curator_teacher_id AS curator_id,
                   d.id AS discipline_id, d.short_name AS discipline_short, d.name AS discipline_name,
                   d.color AS discipline_color,
                   me.id AS me_id, me.short_name AS me_name,
                   (SELECT string_agg(o.teacher_id::text, ',') FROM (%s) o) AS owners,
                   EXISTS (SELECT 1 FROM journal_column c WHERE c.gradebook_id = g.id AND c.kind = 'LESSON'
                           AND c.change_id IS NOT NULL AND c.teacher_id = me.id
                           AND c.slot_date >= :substituteSince) AS substitute,
                   EXISTS (SELECT 1 FROM load_item li WHERE li.semester_id = g.semester_id
                           AND li.group_id = g.group_id AND li.discipline_id = g.discipline_id
                           AND li.split_subgroups) AS split_load,
                   (SELECT string_agg(sb.number::text, ',') FROM subgroup sb WHERE sb.group_id = g.group_id)
                       AS group_subgroups,
                   (%s) AS stamp
            FROM gradebook g
                     JOIN semester s ON s.id = g.semester_id
                     JOIN student_group sg ON sg.id = g.group_id
                     JOIN discipline d ON d.id = g.discipline_id
                     LEFT JOIN teacher me ON me.account_id = :accountId
            WHERE g.id = :id
            """.formatted(OWNERS_OF_G, STAMP_OF_G);

    /** An account id that matches no teacher, so the native query never binds a null uuid. */
    private static final UUID NOBODY = new UUID(0, 0);

    private final EntityManager entityManager;
    private final CurrentUserService currentUser;
    private final JournalTime time;
    private final JournalProperties properties;

    JournalAccess(EntityManager entityManager, CurrentUserService currentUser, JournalTime time,
                  JournalProperties properties) {
        this.entityManager = entityManager;
        this.currentUser = currentUser;
        this.time = time;
        this.properties = properties;
    }

    /** The oldest pair date a substitute still has access to today (§11.2: 14 days after the pair). */
    LocalDate substituteSince() {
        return substituteSince(time.now().date(), properties.substituteAccessDays());
    }

    static LocalDate substituteSince(LocalDate today, int substituteDays) {
        return today.minusDays(substituteDays);
    }

    /**
     * The caller's view of the gradebook.
     *
     * @throws NotFoundException when the gradebook does not exist
     * @throws org.springframework.web.ErrorResponseException 403 {@code JOURNAL_NOT_OWNER} without a role
     */
    public GradebookAccess resolve(UUID gradebookId) {
        CurrentUser user = currentUser.require();
        LocalDate substituteSince = substituteSince();
        List<Tuple> rows = entityManager.createNativeQuery(HEADER, Tuple.class)
                .setParameter("id", gradebookId)
                .setParameter("accountId", user.id() == null ? NOBODY : user.id())
                .setParameter("substituteSince", substituteSince)
                .getResultList();
        if (rows.isEmpty()) {
            throw NotFoundException.of("Журнал", gradebookId);
        }
        Tuple row = rows.getFirst();
        UUID teacherId = uuid(row.get("me_id"));
        List<UUID> owners = uuids(row.get("owners"));
        boolean owner = teacherId != null && owners.contains(teacherId);
        boolean curator = teacherId != null && teacherId.equals(uuid(row.get("curator_id")));
        GradebookRole role = GradebookAccess.roleOf(owner, user.isAdmin(), bool(row.get("substitute")), curator)
                .orElseThrow(() -> JournalProblems.notOwner(NOT_YOURS));
        String teacherName = text(row.get("me_name"));
        return new GradebookAccess(gradebookId, uuid(row.get("semester_id")), date(row.get("starts_on")),
                date(row.get("ends_on")), uuid(row.get("bell_profile_id")),
                new GroupRef(uuid(row.get("group_id")), text(row.get("group_code")),
                        (int) number(row.get("group_course"))),
                uuid(row.get("curator_id")),
                new DisciplineRef(uuid(row.get("discipline_id")), text(row.get("discipline_short")),
                        text(row.get("discipline_name")), text(row.get("discipline_color"))),
                number(row.get("revision")), role, user.id(), teacherId,
                teacherName != null ? teacherName : GradebookAccess.ADMIN_ACTOR, owners,
                bool(row.get("split_load")), integers(row.get("group_subgroups")), text(row.get("stamp")),
                substituteSince);
    }

    /** The caller writes cells (everyone but the curator; a substitute only its own columns, checked per op). */
    public GradebookAccess resolveForCells(UUID gradebookId) {
        GradebookAccess access = resolve(gradebookId);
        if (access.role() == GradebookRole.CURATOR) {
            throw JournalProblems.notOwner(READ_ONLY);
        }
        return access;
    }

    /** The caller manages the gradebook: the owner, or ADMIN. */
    public GradebookAccess resolveForManagement(UUID gradebookId) {
        GradebookAccess access = resolve(gradebookId);
        if (!access.manages()) {
            throw JournalProblems.notOwner(access.role() == GradebookRole.CURATOR ? READ_ONLY : MANAGE_ONLY);
        }
        return access;
    }

    /**
     * Locks the gradebook row until the end of the transaction: every writer of one gradebook (cells, columns,
     * the column sync) goes one at a time, so version checks and the revision stay consistent. Different gradebooks
     * never wait for each other.
     */
    public void lockForWrite(UUID gradebookId) {
        entityManager.createNativeQuery("SELECT id FROM gradebook WHERE id = :id FOR UPDATE")
                .setParameter("id", gradebookId)
                .getResultList();
    }

    /** {@code revision + 1} with {@code UPDATE … RETURNING} (§11.4), not the entity version: the new revision. */
    public long bumpRevision(UUID gradebookId) {
        Object revision = entityManager.createNativeQuery(
                        "UPDATE gradebook SET revision = revision + 1 WHERE id = :id RETURNING revision")
                .setParameter("id", gradebookId)
                .getSingleResult();
        return number(revision);
    }
}
