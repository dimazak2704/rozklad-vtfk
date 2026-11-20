package ua.vtc.rozklad.core.contingent.internal;

import static ua.vtc.rozklad.core.shared.persistence.EntityGuards.checkVersion;

import java.net.URI;
import java.time.Clock;
import java.time.LocalDate;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.AccountLinkRequest;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDetailDto;
import ua.vtc.rozklad.core.identity.AccountDirectory;
import ua.vtc.rozklad.core.identity.AccountDirectory.AccountSummary;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;

/**
 * Links an existing sign-in account to a student ({@code PUT /api/admin/students/{id}/account}). The account must
 * exist in {@code auth}, carry the role STUDENT and no staff role (DEC-15), and belong to no other student. The
 * student's row is locked and its {@code version} checked; the unique {@code student.account_id} index settles a race
 * between two students linking the same account.
 */
@Service
public class StudentAccountLinkService {

    static final String ACCOUNT_IS_STAFF = "ACCOUNT_IS_STAFF";
    static final String ACCOUNT_LINKED_ELSEWHERE = "ACCOUNT_LINKED_ELSEWHERE";
    static final String ACCOUNT_NOT_STUDENT = "ACCOUNT_NOT_STUDENT";
    private static final Logger log = LoggerFactory.getLogger(StudentAccountLinkService.class);

    private final StudentRepository students;
    private final StudentViews views;
    private final AccountDirectory accounts;
    private final Clock clock;

    public StudentAccountLinkService(StudentRepository students, StudentViews views, AccountDirectory accounts,
                                     Clock clock) {
        this.students = students;
        this.views = views;
        this.accounts = accounts;
        this.clock = clock;
    }

    /**
     * @throws NotFoundException              no such student (404)
     * @throws FieldValidationException       no such account in {@code auth} (400 on {@code accountId})
     * @throws ErrorResponseException         409 {@code ACCOUNT_IS_STAFF} or {@code ACCOUNT_LINKED_ELSEWHERE}; 503 when
     *                                        {@code auth} cannot be asked
     * @throws BusinessRuleException          422 {@code ACCOUNT_NOT_STUDENT}: the account has no role STUDENT
     * @throws org.springframework.orm.ObjectOptimisticLockingFailureException stale {@code version} (409)
     */
    @Transactional
    public StudentDetailDto link(UUID studentId, AccountLinkRequest request, String actor) {
        UUID accountId = request.accountId();
        // спершу питаємо auth, і лише потім блокуємо рядок студента: зовнішній виклик не тримає блокування
        AccountSummary account = accounts.find(accountId)
                .orElseThrow(() -> FieldValidationException.of("accountId", "Обліковий запис не знайдено."));
        Student student = students.lockById(studentId).orElseThrow(() -> NotFoundException.of("Студента", studentId));
        checkVersion(student, request.version());
        if (accountId.equals(student.getAccountId())) {
            return views.detail(student, today());
        }
        if (account.isStaff()) {
            throw conflict(ACCOUNT_IS_STAFF, "Це обліковий запис працівника коледжу: студентові його прив'язати не можна.");
        }
        if (!account.isStudent()) {
            throw new BusinessRuleException(ACCOUNT_NOT_STUDENT, "Обліковий запис не має ролі «Студент».");
        }
        students.findByAccountId(accountId).filter(other -> !other.getId().equals(studentId)).ifPresent(other -> {
            throw linkedElsewhere(other);
        });
        student.setAccountId(accountId);
        try {
            students.flush();
        } catch (DataIntegrityViolationException raced) {
            // інший адміністратор щойно прив'язав цей обліковий запис до іншого студента
            throw conflict(ACCOUNT_LINKED_ELSEWHERE, "Цей обліковий запис уже прив'язано до іншого студента.");
        }
        log.info("Account {} linked to student {} by {}", accountId, studentId, actor);
        return views.detail(student, today());
    }

    private static ErrorResponseException linkedElsewhere(Student other) {
        return conflict(ACCOUNT_LINKED_ELSEWHERE, "Цей обліковий запис уже прив'язано до студента %s."
                .formatted(other.ref().shortName()));
    }

    /** 409 with a stable {@code code} and a Ukrainian {@code detail}. */
    static ErrorResponseException conflict(String code, String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail);
        body.setType(URI.create("urn:rozklad:problem:conflict"));
        body.setTitle("Конфлікт");
        body.setProperty("code", code);
        return new ErrorResponseException(HttpStatus.CONFLICT, body, null);
    }

    private LocalDate today() {
        return LocalDate.now(clock);
    }
}
