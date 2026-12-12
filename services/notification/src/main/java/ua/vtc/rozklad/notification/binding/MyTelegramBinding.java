package ua.vtc.rozklad.notification.binding;

import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;
import ua.vtc.rozklad.notification.core.CoreClient;
import ua.vtc.rozklad.notification.core.CoreClient.LinkedStudent;
import ua.vtc.rozklad.notification.core.CoreDtos.CurrentUser;
import ua.vtc.rozklad.notification.web.BusinessRuleException;
import ua.vtc.rozklad.notification.web.ForbiddenOperationException;

/**
 * {@code /api/notify/bindings/me}: the signed-in person's own Telegram chat — its state, a one-time code for it and
 * unlinking it. A teacher is resolved from his token ({@code GET /api/me} on core); a student from the token's
 * account through core's {@code GET /api/internal/notify/students/by-account/{id}} (diploma lane 1-4a). Nothing
 * about the person is trusted from the request body; other people's bindings stay ADMIN-only.
 */
@Service
public class MyTelegramBinding {

    static final String TEACHER_NOT_LINKED = "teacher-not-linked";
    static final String STUDENT_NOT_LINKED = "student-not-linked";
    static final String STUDENT_NOT_REACHABLE = "student-not-enrolled";

    private final CoreClient core;
    private final ChatBindings bindings;
    private final BindingCodes codes;

    public MyTelegramBinding(CoreClient core, ChatBindings bindings, BindingCodes codes) {
        this.core = core;
        this.bindings = bindings;
        this.codes = codes;
    }

    /**
     * @throws BusinessRuleException {@code teacher-not-linked} (422) for a staff account without a teacher,
     *                               {@code student-not-linked} (422) for a student account core links to nobody
     */
    public Status of(Self self) {
        if (self.student()) {
            LinkedStudent student = studentOf(self);
            return Status.student(student, bindings.studentChat(student.studentId()));
        }
        CurrentUser me = teacherOf(self);
        return Status.teacher(me, bindings.teacherChat(me.teacher().id()));
    }

    /**
     * A one-time code for the caller's own chat. {@code requestedTeacherId}/{@code requestedStudentId} are only
     * compared with the caller: somebody else's id is 403, never a code.
     *
     * @throws BusinessRuleException {@code student-not-enrolled} (422) when the student is not in a group today or
     *                               the account is switched off: such a chat would get nothing
     */
    public BindingCodes.IssuedCode issueCode(Self self, UUID requestedTeacherId, UUID requestedStudentId) {
        if (self.student()) {
            LinkedStudent student = studentOf(self);
            if (requestedTeacherId != null
                    || requestedStudentId != null && !requestedStudentId.equals(student.studentId())) {
                throw new ForbiddenOperationException("Можна створити код лише для власного Telegram.");
            }
            if (!student.reachable()) {
                throw new BusinessRuleException(STUDENT_NOT_REACHABLE, "Підключити Telegram можна, коли ви "
                        + "навчаєтеся в групі й ваш обліковий запис активний. Зверніться до куратора.");
            }
            return codes.issue(BindingTarget.student(student.studentId(), student.accountId(), student.firstName(),
                    student.groupId(), student.groupCode()), self.username());
        }
        CurrentUser me = teacherOf(self);
        if (requestedStudentId != null
                || requestedTeacherId != null && !requestedTeacherId.equals(me.teacher().id())) {
            throw new ForbiddenOperationException("Можна створити код лише для власного Telegram.");
        }
        return codes.issue(BindingTarget.teacher(me.teacher().id(), me.teacher().label()), self.username());
    }

    /**
     * The person unlinks his own Telegram chat himself, without waiting for the dispatcher (a chat he does not
     * recognise, a lost phone). Idempotent.
     */
    public void unlink(Self self) {
        if (self.student()) {
            bindings.unlinkStudent(studentOf(self).studentId());
        } else {
            bindings.unlinkTeacher(teacherOf(self).teacher().id());
        }
    }

    private LinkedStudent studentOf(Self self) {
        if (self.accountId() == null) {
            throw new BusinessRuleException("account-unknown", "Обліковий запис не розпізнано. Увійдіть знову.");
        }
        return core.studentByAccount(self.accountId())
                .filter(student -> student.studentId() != null)
                .orElseThrow(() -> new BusinessRuleException(STUDENT_NOT_LINKED,
                        "Ваш обліковий запис не пов’язаний зі студентом. Зверніться до куратора."));
    }

    private CurrentUser teacherOf(Self self) {
        CurrentUser me = core.currentUser(self.bearerToken());
        if (me == null || me.teacher() == null || me.teacher().id() == null) {
            throw new BusinessRuleException(TEACHER_NOT_LINKED,
                    "Ваш обліковий запис не пов’язаний з викладачем. Зверніться до диспетчера.");
        }
        return me;
    }

    /**
     * The caller from his access token: {@code accountId} is the token subject ({@code null} when it is not an
     * account id; a student then gets 422 {@code account-unknown}), {@code student} — the token carries
     * the STUDENT role (one account is never both a student and staff, DEC-15).
     */
    public record Self(UUID accountId, String username, boolean student, String bearerToken) {

        public Self {
            Objects.requireNonNull(username, "username");
        }
    }

    /** {@code audience} is TEACHER or STUDENT; the fields of the other audience are null. */
    public record Status(BindingType audience, UUID teacherId, String teacherName, UUID studentId,
                         String studentName, String groupCode, Optional<ChatBinding> binding) {

        static Status teacher(CurrentUser me, Optional<ChatBinding> binding) {
            return new Status(BindingType.TEACHER, me.teacher().id(), me.teacher().label(), null, null, null,
                    binding);
        }

        static Status student(LinkedStudent student, Optional<ChatBinding> binding) {
            return new Status(BindingType.STUDENT, null, null, student.studentId(), student.firstName(),
                    student.groupCode(), binding);
        }
    }
}
