package ua.vtc.rozklad.core.reports.internal;

import java.util.Optional;
import java.util.UUID;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.catalog.TeacherInfo;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.ReportScope;
import ua.vtc.rozklad.core.reports.ReportTarget;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.security.CurrentUser;

/**
 * Who may build or read a report (ROADMAP 0b-4b), checked when a report is asked for and again on every download
 * or preview of its job (a curator replaced in the meantime loses the files of the group):
 * <ul>
 *   <li>{@link ReportChannel#ADMIN}: an ADMIN builds every report;</li>
 *   <li>{@link ReportChannel#STAFF}: an ADMIN everything; a teacher the reports of the groups they curate
 *       ({@code student_group.curator_teacher_id}, DEC-05) and the reports about themselves; college-wide and
 *       per-student reports stay ADMIN-only here;</li>
 *   <li>{@link ReportChannel#STUDENT}: a STUDENT only documents about their own student record.</li>
 * </ul>
 * A group that does not exist is 404 for every caller; a group of another curator is 403 (group codes are public:
 * the schedule lists them, so this leaks nothing).
 */
@Component
public class ReportAccess {

    static final String NOT_CURATOR = "Цей звіт доступний лише куратору групи та адміністрації.";
    static final String NOT_SELF = "Цей звіт доступний лише вам самим та адміністрації.";
    static final String ADMIN_ONLY = "Цей звіт доступний лише адміністрації.";
    static final String OWN_ONLY = "Студент може отримати лише документи про себе.";

    private final CatalogQueries catalog;
    private final ObjectProvider<StudentSelf> studentSelf;

    public ReportAccess(CatalogQueries catalog, ObjectProvider<StudentSelf> studentSelf) {
        this.catalog = catalog;
        this.studentSelf = studentSelf;
    }

    /**
     * The caller's own student record for the student channel.
     *
     * @throws org.springframework.web.ErrorResponseException 403 {@code ACCOUNT_NOT_LINKED_TO_STUDENT}
     */
    public UUID requireStudentId(CurrentUser user) {
        StudentSelf resolver = studentSelf.getIfAvailable();
        Optional<UUID> student = resolver == null || user.id() == null ? Optional.empty()
                : resolver.studentIdOf(user.id());
        return student.orElseThrow(ReportProblems::notLinkedToStudent);
    }

    /**
     * @param studentId the caller's student record in the student channel, otherwise ignored
     * @throws org.springframework.web.ErrorResponseException 403 {@code REPORT_FORBIDDEN}
     * @throws NotFoundException                               the target group does not exist
     */
    public void check(ReportChannel channel, CurrentUser user, UUID studentId, ReportTarget target) {
        check(channel, user, studentId, target, true);
    }

    /**
     * The same rules for reading a job that was already built: the target need not exist any more for an admin
     * (no statement for an admin), while a curator or teacher who lost the right loses the job.
     *
     * @throws org.springframework.web.ErrorResponseException 403 {@code REPORT_FORBIDDEN}
     * @throws NotFoundException                               the target group is gone (non-admin staff)
     */
    public void checkRead(ReportChannel channel, CurrentUser user, UUID studentId, ReportTarget target) {
        check(channel, user, studentId, target, false);
    }

    private void check(ReportChannel channel, CurrentUser user, UUID studentId, ReportTarget target,
                       boolean targetMustExist) {
        switch (channel) {
            case ADMIN -> {
                if (!user.isAdmin()) {
                    throw ReportProblems.forbidden(ADMIN_ONLY);
                }
                if (targetMustExist) {
                    requireExisting(target);
                }
            }
            case STAFF -> checkStaff(user, target, targetMustExist);
            case STUDENT -> {
                if (target.id() == null || !target.id().equals(studentId)) {
                    throw ReportProblems.forbidden(OWN_ONLY);
                }
            }
        }
    }

    private void checkStaff(CurrentUser user, ReportTarget target, boolean targetMustExist) {
        if (user.isAdmin()) {
            if (targetMustExist) {
                requireExisting(target);
            }
            return;
        }
        switch (target.scope()) {
            case GROUP -> {
                GroupInfo group = group(target.id());
                UUID teacher = ownTeacherId(user);
                if (teacher == null || !teacher.equals(group.curatorTeacherId())) {
                    throw ReportProblems.forbidden(NOT_CURATOR);
                }
            }
            case TEACHER -> {
                UUID teacher = ownTeacherId(user);
                if (teacher == null || !teacher.equals(target.id())) {
                    throw ReportProblems.forbidden(NOT_SELF);
                }
            }
            case COLLEGE, STUDENT -> throw ReportProblems.forbidden(ADMIN_ONLY);
        }
    }

    private void requireExisting(ReportTarget target) {
        if (target.scope() == ReportScope.GROUP) {
            group(target.id());
        }
    }

    private GroupInfo group(UUID id) {
        return catalog.group(id).orElseThrow(() -> NotFoundException.of("Групу", id));
    }

    private UUID ownTeacherId(CurrentUser user) {
        if (!user.isTeacher() || user.id() == null) {
            return null;
        }
        return catalog.teacherByAccount(user.id()).map(TeacherInfo::id).orElse(null);
    }
}
