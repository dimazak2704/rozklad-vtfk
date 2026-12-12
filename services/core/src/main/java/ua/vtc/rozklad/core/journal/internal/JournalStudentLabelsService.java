package ua.vtc.rozklad.core.journal.internal;

import jakarta.persistence.EntityManager;
import jakarta.persistence.Query;
import jakarta.persistence.Tuple;
import java.time.Clock;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.JournalChangeSource;
import ua.vtc.rozklad.core.journal.JournalEntriesChanged;
import ua.vtc.rozklad.core.journal.JournalLabel;
import ua.vtc.rozklad.core.journal.JournalLabelRepository;
import ua.vtc.rozklad.core.journal.JournalStudentLabel;
import ua.vtc.rozklad.core.journal.JournalStudentLabelRepository;
import ua.vtc.rozklad.core.journal.JournalStudentLabels;
import ua.vtc.rozklad.core.journal.LabelTarget;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.NotFoundException;

/**
 * {@link JournalStudentLabels}: group-wide student labels for the curator. A write locks every gradebook of the
 * group in the semester (by id, so writers never deadlock), then audits the change in each of them, bumps their
 * revisions and publishes one {@link JournalEntriesChanged} per gradebook, as {@code StudentLabelService} does for
 * one gradebook.
 */
@Service
class JournalStudentLabelsService implements JournalStudentLabels {

    /** 422: the group has no gradebook in the semester, so a group label would be shown nowhere. */
    static final String NO_GRADEBOOKS = "GROUP_LABEL_NO_GRADEBOOKS";

    /** Bound instead of a missing teacher id: matches no label owner. */
    private static final UUID NOBODY = new UUID(0, 0);

    private static final String PLACED = """
            SELECT b.id AS id, b.student_id AS student_id, b.group_id AS group_id, b.gradebook_id AS gradebook_id,
                   g.discipline_id AS discipline_id, b.label_id AS label_id, l.name AS name, l.meaning AS meaning,
                   l.color_token AS color_token, l.visible_to_student AS visible, b.valid_from AS valid_from,
                   b.valid_to AS valid_to, b.version AS version
            FROM journal_student_label b JOIN journal_label l ON l.id = b.label_id
                 LEFT JOIN gradebook g ON g.id = b.gradebook_id
            WHERE b.group_id = :groupId AND b.valid_from <= :to AND (b.valid_to IS NULL OR b.valid_to >= :from)
            %s
            ORDER BY b.student_id, b.valid_from, b.id
            """;

    private static final String OPTIONS = """
            SELECT l.id AS id, l.name AS name, l.meaning AS meaning, l.color_token AS color_token,
                   l.visible_to_student AS visible, l.owner_teacher_id IS NOT NULL AS own
            FROM journal_label l
            WHERE l.target = 'STUDENT' AND l.active AND (l.owner_teacher_id IS NULL OR l.owner_teacher_id = :teacher)
            ORDER BY l.position, l.name, l.id
            """;

    private final EntityManager entityManager;
    private final JournalStudentLabelRepository studentLabels;
    private final JournalLabelRepository labels;
    private final ContingentQueries contingent;
    private final JournalAudit audit;
    private final JournalAccess journalAccess;
    private final ApplicationEventPublisher publisher;
    private final Clock clock;

    JournalStudentLabelsService(EntityManager entityManager, JournalStudentLabelRepository studentLabels,
                                JournalLabelRepository labels, ContingentQueries contingent, JournalAudit audit,
                                JournalAccess journalAccess, ApplicationEventPublisher publisher, Clock clock) {
        this.entityManager = entityManager;
        this.studentLabels = studentLabels;
        this.labels = labels;
        this.contingent = contingent;
        this.audit = audit;
        this.journalAccess = journalAccess;
        this.publisher = publisher;
        this.clock = clock;
    }

    @Override
    @Transactional(readOnly = true)
    public List<Option> options(UUID teacherId) {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(OPTIONS, Tuple.class)
                .setParameter("teacher", teacherId == null ? NOBODY : teacherId)
                .getResultList();
        return rows.stream().map(row -> new Option(uuid(row.get("id")), row.get("name", String.class),
                row.get("meaning", String.class), row.get("color_token", String.class),
                Boolean.TRUE.equals(row.get("visible")), Boolean.TRUE.equals(row.get("own")))).toList();
    }

    @Override
    @Transactional(readOnly = true)
    public List<Placed> ofGroup(UUID groupId, LocalDate from, LocalDate to) {
        return placed(groupId, null, from, to);
    }

    @Override
    @Transactional(readOnly = true)
    public List<Placed> ofStudents(UUID groupId, Collection<UUID> studentIds, LocalDate from, LocalDate to) {
        if (studentIds.isEmpty()) {
            return List.of();
        }
        return placed(groupId, Set.copyOf(studentIds), from, to);
    }

    @Override
    @Transactional
    public Placed put(Write write, Actor actor) {
        Semester semester = semester(write.semesterId());
        LocalDate from = write.validFrom() == null ? semester.startsOn() : write.validFrom();
        FieldErrors errors = new FieldErrors();
        if (write.studentId() == null) {
            errors.add("studentId", "Оберіть студента.");
        }
        JournalLabel label = validate(errors, write, from, semester, actor);
        errors.throwIfAny();
        List<UUID> gradebooks = lockGradebooks(write.groupId(), write.semesterId());
        JournalStudentLabel row = new JournalStudentLabel(write.studentId(), write.groupId(), null);
        row.set(write.labelId(), from, write.validTo());
        studentLabels.saveAndFlush(row);
        audited(gradebooks, row, null, describe(row), actor);
        return placed(row, label);
    }

    @Override
    @Transactional
    public Placed change(UUID id, long version, Write write, Actor actor) {
        JournalStudentLabel row = groupWide(write.groupId(), id);
        Semester semester = semester(write.semesterId());
        LocalDate from = write.validFrom() == null ? row.getValidFrom() : write.validFrom();
        FieldErrors errors = new FieldErrors();
        JournalLabel label = validate(errors, new Write(write.groupId(), write.semesterId(), row.getStudentId(),
                write.labelId(), from, write.validTo()), from, semester, actor);
        errors.throwIfAny();
        List<UUID> gradebooks = lockGradebooks(write.groupId(), write.semesterId());
        checkVersion(row, version);
        ObjectNode before = describe(row);
        row.set(write.labelId(), from, write.validTo());
        studentLabels.flush();
        audited(gradebooks, row, before, describe(row), actor);
        return placed(row, label);
    }

    @Override
    @Transactional
    public void remove(UUID groupId, UUID semesterId, UUID id, long version, Actor actor) {
        JournalStudentLabel row = groupWide(groupId, id);
        semester(semesterId);
        List<UUID> gradebooks = lockGradebooks(groupId, semesterId);
        checkVersion(row, version);
        ObjectNode before = describe(row);
        studentLabels.delete(row);
        studentLabels.flush();
        audited(gradebooks, row, before, null, actor);
    }

    // ------------------------------------------------------------------ rules

    private JournalLabel validate(FieldErrors errors, Write write, LocalDate from, Semester semester, Actor actor) {
        JournalLabel label = write.labelId() == null ? null : labels.findById(write.labelId()).orElse(null);
        boolean usable = label != null && label.getTarget() == LabelTarget.STUDENT && label.isActive()
                && (label.getOwnerTeacherId() == null
                || actor.teacherId() != null && label.isOwnedBy(actor.teacherId()));
        if (!usable) {
            errors.add("labelId", "Такої мітки студента немає в довіднику.");
        }
        LocalDate to = write.validTo();
        if (to != null && to.isBefore(from)) {
            errors.add("validTo", "Кінець не може бути раніше за початок.");
            return label;
        }
        if (from.isAfter(semester.endsOn()) || to != null && to.isBefore(semester.startsOn())) {
            errors.add("validFrom", "Мітка має діяти хоча б один день семестру.");
            return label;
        }
        if (write.studentId() != null) {
            LocalDate end = to == null ? semester.endsOn() : to;
            boolean member = contingent.members(write.groupId(), from, end).stream()
                    .anyMatch(span -> span.student().id().equals(write.studentId()));
            if (!member) {
                errors.add("studentId", "Студент не навчається в цій групі в ці дати.");
            }
        }
        return label;
    }

    private JournalStudentLabel groupWide(UUID groupId, UUID id) {
        return studentLabels.findById(id)
                .filter(row -> row.getGroupId().equals(groupId) && row.getGradebookId() == null)
                .orElseThrow(() -> NotFoundException.of("Мітку студента", id));
    }

    private static void checkVersion(JournalStudentLabel row, long version) {
        if (row.getVersion() != version) {
            throw new ObjectOptimisticLockingFailureException(JournalStudentLabel.class, row.getId());
        }
    }

    /** Locks the group's gradebooks of the semester in id order; none is 422. */
    private List<UUID> lockGradebooks(UUID groupId, UUID semesterId) {
        @SuppressWarnings("unchecked")
        List<Object> rows = entityManager.createNativeQuery("""
                        SELECT g.id FROM gradebook g WHERE g.group_id = :groupId AND g.semester_id = :semesterId
                        ORDER BY g.id FOR UPDATE""")
                .setParameter("groupId", groupId)
                .setParameter("semesterId", semesterId)
                .getResultList();
        if (rows.isEmpty()) {
            throw new BusinessRuleException(NO_GRADEBOOKS,
                    "У групи немає журналів у цьому семестрі: мітку ніде не буде видно.");
        }
        return rows.stream().map(JournalStudentLabelsService::uuid).toList();
    }

    private Semester semester(UUID semesterId) {
        @SuppressWarnings("unchecked")
        List<Tuple> rows = entityManager.createNativeQuery(
                        "SELECT s.starts_on AS starts_on, s.ends_on AS ends_on FROM semester s WHERE s.id = :id",
                        Tuple.class)
                .setParameter("id", semesterId)
                .getResultList();
        if (rows.isEmpty()) {
            throw new NotFoundException("Семестр не знайдено.");
        }
        return new Semester(date(rows.getFirst().get("starts_on")), date(rows.getFirst().get("ends_on")));
    }

    private void audited(List<UUID> gradebooks, JournalStudentLabel row, ObjectNode before, ObjectNode after,
                         Actor actor) {
        for (UUID gradebookId : gradebooks) {
            audit.write(gradebookId, AuditOp.CONFIG, actor.name(), actor.accountId(), entry -> entry
                    .cell(null, row.getStudentId(), null).change(before, after));
            long revision = journalAccess.bumpRevision(gradebookId);
            publisher.publishEvent(new JournalEntriesChanged(gradebookId, row.getGroupId(), revision, List.of(),
                    List.of(row.getStudentId()), JournalChangeSource.STUDENT_LABEL, clock.instant(),
                    actor.accountId()));
        }
    }

    private static ObjectNode describe(JournalStudentLabel row) {
        return JsonNodeFactory.instance.objectNode()
                .put("studentLabelId", row.getId().toString())
                .put("labelId", row.getLabelId().toString())
                .put("gradebookId", (String) null)
                .put("validFrom", row.getValidFrom().toString())
                .put("validTo", row.getValidTo() == null ? null : row.getValidTo().toString());
    }

    private List<Placed> placed(UUID groupId, Set<UUID> students, LocalDate from, LocalDate to) {
        Objects.requireNonNull(groupId, "groupId");
        if (to.isBefore(from)) {
            throw new IllegalArgumentException("to before from: " + from + " – " + to);
        }
        Query query = entityManager.createNativeQuery(
                        PLACED.formatted(students == null ? "" : "AND b.student_id IN (:students)"), Tuple.class)
                .setParameter("groupId", groupId)
                .setParameter("from", from)
                .setParameter("to", to);
        if (students != null) {
            query.setParameter("students", students);
        }
        @SuppressWarnings("unchecked")
        List<Tuple> rows = query.getResultList();
        return rows.stream().map(row -> new Placed(uuid(row.get("id")), uuid(row.get("student_id")),
                uuid(row.get("group_id")), uuid(row.get("gradebook_id")), uuid(row.get("discipline_id")),
                uuid(row.get("label_id")), row.get("name", String.class), row.get("meaning", String.class),
                row.get("color_token", String.class), Boolean.TRUE.equals(row.get("visible")),
                date(row.get("valid_from")), date(row.get("valid_to")),
                ((Number) row.get("version")).longValue())).toList();
    }

    private static Placed placed(JournalStudentLabel row, JournalLabel label) {
        return new Placed(row.getId(), row.getStudentId(), row.getGroupId(), null, null, row.getLabelId(),
                label.getName(), label.getMeaning(), label.getColorToken(), label.isVisibleToStudent(),
                row.getValidFrom(), row.getValidTo(), row.getVersion());
    }

    private static UUID uuid(Object value) {
        if (value == null) {
            return null;
        }
        return value instanceof UUID id ? id : UUID.fromString(value.toString());
    }

    private static LocalDate date(Object value) {
        if (value == null) {
            return null;
        }
        return value instanceof LocalDate date ? date : ((java.sql.Date) value).toLocalDate();
    }

    private record Semester(LocalDate startsOn, LocalDate endsOn) {
    }
}
