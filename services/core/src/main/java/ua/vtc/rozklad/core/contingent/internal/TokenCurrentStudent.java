package ua.vtc.rozklad.core.contingent.internal;

import java.net.URI;
import java.util.Optional;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.contingent.CurrentStudent;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.identity.CurrentUserService;
import ua.vtc.rozklad.core.shared.security.CurrentUser;
import ua.vtc.rozklad.core.shared.security.Roles;

/** {@link CurrentStudent} from the access token ({@code sub}, role STUDENT) and {@code student.account_id}. */
@Service
@Transactional(readOnly = true)
class TokenCurrentStudent implements CurrentStudent {

    private final CurrentUserService currentUser;
    private final StudentRepository students;

    TokenCurrentStudent(CurrentUserService currentUser, StudentRepository students) {
        this.currentUser = currentUser;
        this.students = students;
    }

    @Override
    public Optional<StudentRef> current() {
        return currentUser.find().flatMap(TokenCurrentStudent::studentAccount)
                .flatMap(students::findByAccountId).map(Student::ref);
    }

    @Override
    public UUID requireStudentId() {
        CurrentUser user = currentUser.require();
        return studentAccount(user).flatMap(students::findIdByAccountId)
                .orElseThrow(TokenCurrentStudent::notLinked);
    }

    /** The account id of a caller with the role STUDENT. */
    private static Optional<UUID> studentAccount(CurrentUser user) {
        return user.hasRole(Roles.STUDENT) ? Optional.ofNullable(user.id()) : Optional.empty();
    }

    static ErrorResponseException notLinked() {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN,
                "Ваш обліковий запис не прив'язано до студента. Зверніться до куратора або навчальної частини.");
        body.setType(URI.create("urn:rozklad:problem:forbidden"));
        body.setTitle("Доступ заборонено");
        body.setProperty("code", NOT_LINKED);
        return new ErrorResponseException(HttpStatus.FORBIDDEN, body, null);
    }
}
