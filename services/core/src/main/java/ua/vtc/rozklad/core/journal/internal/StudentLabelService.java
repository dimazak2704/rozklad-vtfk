package ua.vtc.rozklad.core.journal.internal;

import static ua.vtc.rozklad.core.shared.persistence.EntityGuards.checkVersion;

import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.node.JsonNodeFactory;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.journal.AuditOp;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.JournalLabel;
import ua.vtc.rozklad.core.journal.JournalLabelRepository;
import ua.vtc.rozklad.core.journal.JournalStudentLabel;
import ua.vtc.rozklad.core.journal.JournalStudentLabelRepository;
import ua.vtc.rozklad.core.journal.LabelTarget;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.StudentLabelDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.StudentLabelRequest;
import ua.vtc.rozklad.core.shared.error.FieldErrors;
import ua.vtc.rozklad.core.shared.error.NotFoundException;

/**
 * Labels on students, from the gradebook (design §3, §11.9): a label in this gradebook is set by its owner or
 * ADMIN; a label in every gradebook of the group ({@code wholeGroup}) also by the group's curator
 * (**assumption**: the curator knows the group's students; the college has not said who sets these). ADMIN writes
 * with a reason. Every change is audited (CONFIG) and bumps the gradebook's revision; the other gradebooks of the
 * group see a group-wide label through their ETag stamp.
 */
@Service
public class StudentLabelService {

    static final String CURATOR_GROUP_ONLY = "Куратор ставить мітки лише для всіх журналів групи.";

    private final JournalAccess journalAccess;
    private final JournalStudentLabelRepository studentLabels;
    private final JournalLabelRepository labels;
    private final ContingentQueries contingent;
    private final JournalAudit audit;

    StudentLabelService(JournalAccess journalAccess, JournalStudentLabelRepository studentLabels,
                        JournalLabelRepository labels, ContingentQueries contingent, JournalAudit audit) {
        this.journalAccess = journalAccess;
        this.studentLabels = studentLabels;
        this.labels = labels;
        this.contingent = contingent;
        this.audit = audit;
    }

    @Transactional(readOnly = true)
    public List<StudentLabelDto> list(UUID gradebookId) {
        GradebookAccess access = journalAccess.resolve(gradebookId);
        return studentLabels.findShownIn(gradebookId, access.groupId()).stream().map(StudentLabelDto::of).toList();
    }

    @Transactional
    public StudentLabelDto create(UUID gradebookId, StudentLabelRequest request) {
        GradebookAccess access = journalAccess.resolve(gradebookId);
        boolean wholeGroup = Boolean.TRUE.equals(request.wholeGroup());
        requireWriter(access, wholeGroup);
        String reason = EntryBatchService.requireReason(access, request.reason());
        if (request.studentId() == null) {
            new FieldErrors().add("studentId", "Оберіть студента.").throwIfAny();
        }
        LocalDate from = request.validFrom() == null ? access.semesterStart() : request.validFrom();
        validate(access, request.studentId(), request.labelId(), from, request.validTo());
        journalAccess.lockForWrite(gradebookId);
        JournalStudentLabel label = new JournalStudentLabel(request.studentId(), access.groupId(),
                wholeGroup ? null : gradebookId);
        label.set(request.labelId(), from, request.validTo());
        studentLabels.saveAndFlush(label);
        audited(access, label, null, describe(label), reason);
        return StudentLabelDto.of(label);
    }

    @Transactional
    public StudentLabelDto update(UUID gradebookId, UUID id, StudentLabelRequest request) {
        GradebookAccess access = journalAccess.resolve(gradebookId);
        JournalStudentLabel label = find(access, id);
        requireWriter(access, label.getGradebookId() == null);
        String reason = EntryBatchService.requireReason(access, request.reason());
        checkVersion(label, request.version());
        LocalDate from = request.validFrom() == null ? label.getValidFrom() : request.validFrom();
        validate(access, label.getStudentId(), request.labelId(), from, request.validTo());
        journalAccess.lockForWrite(gradebookId);
        ObjectNode before = describe(label);
        label.set(request.labelId(), from, request.validTo());
        studentLabels.flush();
        audited(access, label, before, describe(label), reason);
        return StudentLabelDto.of(label);
    }

    @Transactional
    public void delete(UUID gradebookId, UUID id, Long version, String requestReason) {
        GradebookAccess access = journalAccess.resolve(gradebookId);
        JournalStudentLabel label = find(access, id);
        requireWriter(access, label.getGradebookId() == null);
        String reason = EntryBatchService.requireReason(access, requestReason);
        checkVersion(label, version);
        journalAccess.lockForWrite(gradebookId);
        ObjectNode before = describe(label);
        studentLabels.delete(label);
        studentLabels.flush();
        audited(access, label, before, null, reason);
    }

    private static void requireWriter(GradebookAccess access, boolean wholeGroup) {
        if (access.manages()) {
            return;
        }
        if (access.role() == GradebookRole.CURATOR && !wholeGroup) {
            throw JournalProblems.notOwner(CURATOR_GROUP_ONLY);
        }
        if (access.role() != GradebookRole.CURATOR) {
            throw JournalProblems.notOwner(JournalAccess.MANAGE_ONLY);
        }
    }

    private void validate(GradebookAccess access, UUID studentId, UUID labelId, LocalDate from, LocalDate to) {
        FieldErrors errors = new FieldErrors();
        JournalLabel label = labels.findById(labelId).orElse(null);
        boolean visible = label != null && (label.getOwnerTeacherId() == null
                || access.teacherId() != null && label.isOwnedBy(access.teacherId()));
        if (!visible || label.getTarget() != LabelTarget.STUDENT || !label.isActive()) {
            errors.add("labelId", "Такої мітки студента немає в довіднику.");
        }
        if (to != null && to.isBefore(from)) {
            errors.add("validTo", "Кінець не може бути раніше за початок.");
        }
        LocalDate end = to == null ? access.semesterEnd() : to;
        boolean member = !end.isBefore(from) && contingent.members(access.groupId(), from, end).stream()
                .anyMatch(span -> span.student().id().equals(studentId));
        if (!member) {
            errors.add("studentId", "Студент не навчається в групі %s у ці дати.".formatted(access.group().code()));
        }
        errors.throwIfAny();
    }

    private JournalStudentLabel find(GradebookAccess access, UUID id) {
        return studentLabels.findById(id)
                .filter(label -> label.getGroupId().equals(access.groupId())
                        && (label.getGradebookId() == null || label.getGradebookId().equals(access.gradebookId())))
                .orElseThrow(() -> NotFoundException.of("Мітку студента", id));
    }

    private void audited(GradebookAccess access, JournalStudentLabel label, ObjectNode before, ObjectNode after,
                         String reason) {
        audit.write(access.gradebookId(), AuditOp.CONFIG, access.actor(), access.accountId(), row -> row
                .cell(null, label.getStudentId(), null).change(before, after).reason(reason));
        journalAccess.bumpRevision(access.gradebookId());
    }

    private static ObjectNode describe(JournalStudentLabel label) {
        return JsonNodeFactory.instance.objectNode()
                .put("studentLabelId", label.getId().toString())
                .put("labelId", label.getLabelId().toString())
                .put("gradebookId", label.getGradebookId() == null ? null : label.getGradebookId().toString())
                .put("validFrom", label.getValidFrom().toString())
                .put("validTo", label.getValidTo() == null ? null : label.getValidTo().toString());
    }
}
