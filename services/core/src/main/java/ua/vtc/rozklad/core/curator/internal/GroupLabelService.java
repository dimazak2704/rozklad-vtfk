package ua.vtc.rozklad.core.curator.internal;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.GroupAccess;
import ua.vtc.rozklad.core.curator.internal.CuratorAccess.GroupContext;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.DisciplineDto;
import ua.vtc.rozklad.core.curator.internal.CuratorDtos.StudentDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.GroupLabelsDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.LabelCreate;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.LabelOptionDto;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.LabelUpdate;
import ua.vtc.rozklad.core.curator.internal.CuratorInsightDtos.StudentLabelDto;
import ua.vtc.rozklad.core.journal.JournalStudentLabels;
import ua.vtc.rozklad.core.journal.JournalStudentLabels.Actor;
import ua.vtc.rozklad.core.journal.JournalStudentLabels.Placed;
import ua.vtc.rozklad.core.journal.JournalStudentLabels.Write;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Group labels from the curator (C-05): labels the group's curator or an admin puts on a student in every gradebook
 * of the group, through the journal's {@link JournalStudentLabels} (audited there, shown in each gradebook's legend).
 * The curator may use the college's STUDENT labels and their own. Labels of a single gradebook (the teacher's) are
 * listed read-only. Changes carry {@code If-Match} with the label's version: missing → 428, stale → 409.
 */
@Service
public class GroupLabelService {

    private static final Logger log = LoggerFactory.getLogger(GroupLabelService.class);

    private final CuratorAccess access;
    private final JournalStudentLabels labels;
    private final ContingentQueries contingent;
    private final CatalogQueries catalog;

    GroupLabelService(CuratorAccess access, JournalStudentLabels labels, ContingentQueries contingent,
                      CatalogQueries catalog) {
        this.access = access;
        this.labels = labels;
        this.contingent = contingent;
        this.catalog = catalog;
    }

    /** The labels the caller may put and the labels on the group's students over the semester. */
    @Transactional(readOnly = true)
    public GroupLabelsDto list(UUID groupId, UUID semesterId, CurrentUser user) {
        GroupContext context = access.groupContext(groupId, semesterId, user);
        List<LabelOptionDto> options = labels.options(teacherId(context.group())).stream()
                .map(o -> new LabelOptionDto(o.id(), o.name(), o.meaning(), o.colorToken(), o.visibleToStudent(),
                        o.teacherOwned()))
                .toList();
        List<Placed> placed = labels.ofGroup(groupId, context.semester().startsOn(), context.semester().endsOn());
        return new GroupLabelsDto(CuratorReadService.group(context.group()),
                CuratorReadService.semester(context.semester()), options, dtos(placed));
    }

    @Transactional
    public Saved create(UUID groupId, LabelCreate request, CurrentUser user) {
        GroupContext context = access.groupContext(groupId, request.semesterId(), user);
        Placed placed = labels.put(new Write(groupId, context.semester().id(), request.studentId(),
                request.labelId(), request.validFrom(), request.validTo()), actor(context.group(), user));
        log.info("Group label {} on student {} in group {} put by {}", placed.id(), placed.studentId(), groupId,
                user.username());
        return saved(placed);
    }

    /** @throws org.springframework.web.ErrorResponseException 428 without {@code If-Match}, 409 when stale */
    @Transactional
    public Saved update(UUID groupId, UUID id, String ifMatch, LabelUpdate request, CurrentUser user) {
        GroupContext context = access.groupContext(groupId, request.semesterId(), user);
        long version = ExcuseService.version(ifMatch);
        try {
            Placed placed = labels.change(id, version, new Write(groupId, context.semester().id(), null,
                    request.labelId(), request.validFrom(), request.validTo()), actor(context.group(), user));
            log.info("Group label {} in group {} changed by {}", id, groupId, user.username());
            return saved(placed);
        } catch (OptimisticLockingFailureException stale) {
            throw CuratorProblems.labelChanged();
        }
    }

    @Transactional
    public void delete(UUID groupId, UUID id, String ifMatch, UUID semesterId, CurrentUser user) {
        GroupContext context = access.groupContext(groupId, semesterId, user);
        long version = ExcuseService.version(ifMatch);
        try {
            labels.remove(groupId, context.semester().id(), id, version, actor(context.group(), user));
        } catch (OptimisticLockingFailureException stale) {
            throw CuratorProblems.labelChanged();
        }
        log.info("Group label {} in group {} removed by {}", id, groupId, user.username());
    }

    // ------------------------------------------------------------------ mapping

    /** The labels as DTOs: student names in one statement, discipline names of gradebook labels in one more. */
    List<StudentLabelDto> dtos(List<Placed> placed) {
        if (placed.isEmpty()) {
            return List.of();
        }
        Set<UUID> students = new HashSet<>();
        Set<UUID> disciplines = new HashSet<>();
        placed.forEach(label -> {
            students.add(label.studentId());
            if (label.disciplineId() != null) {
                disciplines.add(label.disciplineId());
            }
        });
        Map<UUID, StudentRef> refs = contingent.studentRefs(students);
        Map<UUID, DisciplineRef> disciplineRefs = disciplines.isEmpty() ? Map.of()
                : catalog.disciplineRefs(disciplines);
        return placed.stream()
                .map(label -> dto(label, refs.get(label.studentId()), discipline(label, disciplineRefs)))
                .toList();
    }

    private static DisciplineDto discipline(Placed label, Map<UUID, DisciplineRef> refs) {
        if (label.disciplineId() == null) {
            return null;
        }
        DisciplineRef ref = refs.get(label.disciplineId());
        return ref == null ? new DisciplineDto(label.disciplineId(), "?", "?")
                : new DisciplineDto(ref.id(), ref.shortName(), ref.name());
    }

    static StudentLabelDto dto(Placed label, StudentRef student, DisciplineDto discipline) {
        StudentDto studentDto = student == null ? new StudentDto(label.studentId(), "?", "?")
                : CuratorReadService.student(student);
        return new StudentLabelDto(label.id(), studentDto, label.labelId(), label.name(), label.meaning(),
                label.colorToken(), label.visibleToStudent(), label.groupWide(), discipline, label.validFrom(),
                label.validTo(), label.groupWide(), label.version());
    }

    private Saved saved(Placed placed) {
        StudentRef student = contingent.studentRefs(List.of(placed.studentId())).get(placed.studentId());
        return new Saved("\"" + placed.version() + "\"", dto(placed, student, null));
    }

    private UUID teacherId(GroupAccess group) {
        return group.mine() && group.curator() != null ? group.curator().id() : null;
    }

    private Actor actor(GroupAccess group, CurrentUser user) {
        return new Actor(CuratorAccess.actorName(group), user.id(), teacherId(group));
    }

    /** A written label with its ETag. */
    public record Saved(String etag, StudentLabelDto body) {
    }
}
