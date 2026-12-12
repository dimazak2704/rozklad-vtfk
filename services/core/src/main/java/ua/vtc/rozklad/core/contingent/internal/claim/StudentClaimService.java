package ua.vtc.rozklad.core.contingent.internal.claim;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.sql.Date;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Optional;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.context.properties.EnableConfigurationProperties;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentClaim;
import ua.vtc.rozklad.core.contingent.StudentClaim.RevokeReason;
import ua.vtc.rozklad.core.contingent.StudentClaimRepository;
import ua.vtc.rozklad.core.contingent.StudentClaims;
import ua.vtc.rozklad.core.contingent.StudentRepository;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.shared.persistence.EntityGuards;
import ua.vtc.rozklad.core.shared.time.StandClock;

/**
 * {@link StudentClaims} (S-02, ROADMAP §5.8). Issuing locks the student row, settles the prepared account id (the
 * student's linked account, else the deterministic id lane 1-3a also uses, which core links to the student now),
 * revokes the previous code, stores the hash of a new one and registers the ticket in auth — all under the lock, so two
 * admins at once cannot leave core and auth disagreeing about which code is the open one. If auth refuses or cannot be
 * reached, nothing is stored. The code is never logged and never stored in clear.
 */
@Service
@EnableConfigurationProperties(ClaimProperties.class)
public class StudentClaimService implements StudentClaims {

    static final String STUDENT_NOT_STUDYING = "STUDENT_NOT_STUDYING";
    static final String STUDENT_ALREADY_SIGNED_IN = "STUDENT_ALREADY_SIGNED_IN";
    static final String ACCOUNT_IS_STAFF = "ACCOUNT_IS_STAFF";
    static final String ACCOUNT_NOT_STUDENT = "ACCOUNT_NOT_STUDENT";
    static final String ACCOUNT_DISABLED = "ACCOUNT_DISABLED";
    static final String ACCOUNT_LINKED_ELSEWHERE = "ACCOUNT_LINKED_ELSEWHERE";
    private static final String NOT_ISSUED = "Сервер входу не відповідає, код не створено. Спробуйте ще раз за хвилину.";
    private static final String NOT_REVOKED = "Сервер входу не відповідає, код не відкликано. Спробуйте ще раз за хвилину.";
    /** Attempts when a new code happens to collide with a stored one (50 bits: practically never). */
    static final int CODE_ATTEMPTS = 3;
    private static final Logger log = LoggerFactory.getLogger(StudentClaimService.class);

    private final StudentRepository students;
    private final StudentClaimRepository claims;
    private final ClaimTicketClient tickets;
    private final JdbcClient jdbc;
    private final ClaimProperties properties;
    /** The domain clock: which group the student is in today. */
    private final Clock clock;
    /** Real time for the code's own instants: auth checks the ticket expiry against real time, not the stand time. */
    private final Clock realClock;

    public StudentClaimService(StudentRepository students, StudentClaimRepository claims, ClaimTicketClient tickets,
            JdbcClient jdbc, ClaimProperties properties, Clock clock) {
        this.students = students;
        this.claims = claims;
        this.tickets = tickets;
        this.jdbc = jdbc;
        this.properties = properties;
        this.clock = clock;
        this.realClock = StandClock.real(clock);
    }

    /**
     * The account id lane 1-3a gives a student: {@code UUID.nameUUIDFromBytes("rozklad:student-account:" + id)}, so a
     * code and a later e-mail grant end in the same account.
     */
    public static UUID preparedAccountId(UUID studentId) {
        return UUID.nameUUIDFromBytes(("rozklad:student-account:" + studentId).getBytes(StandardCharsets.UTF_8));
    }

    @Override
    @Transactional
    public IssuedClaim issue(UUID studentId, String actor) {
        Student student = students.lockById(studentId).orElseThrow(() -> NotFoundException.of("Студента", studentId));
        Instant now = realClock.instant();
        String groupCode = groupCodeOn(studentId, LocalDate.now(clock))
                .orElseThrow(() -> new BusinessRuleException(STUDENT_NOT_STUDYING,
                        "Студент зараз не навчається в жодній групі: код доступу не потрібен."));
        UUID accountId = student.getAccountId();
        if (accountId == null) {
            accountId = preparedAccountId(studentId);
            student.setAccountId(accountId);
            try {
                students.flush();
            } catch (DataIntegrityViolationException taken) {
                throw conflict(ACCOUNT_LINKED_ELSEWHERE, "Обліковий запис для цього студента вже прив'язано до іншого.");
            }
        }
        claims.findOpen(studentId).ifPresent(previous -> previous.revoke(RevokeReason.REPLACED, actor, now));
        claims.flush();
        Instant expiresAt = now.plus(properties.lifetime());
        for (int attempt = 1; ; attempt++) {
            String code = ClaimCode.generate();
            byte[] hash = ClaimCode.hash(code);
            StudentClaim claim = new StudentClaim(studentId, hash, accountId, expiresAt, actor);
            try {
                tickets.register(new ClaimTicketClient.Ticket(claim.getId(), ClaimCode.hex(hash), accountId,
                        student.ref().fullName(), hint(student), groupCode, emptyToNull(properties.emailDomain()),
                        expiresAt), actor);
            } catch (ClaimTicketClient.Refused refused) {
                if ("code-taken".equals(refused.code()) && attempt < CODE_ATTEMPTS) {
                    continue;
                }
                throw refusal(refused);
            } catch (ClaimTicketClient.Unavailable failed) {
                log.warn("Claim code for student {} not issued: {}", studentId, failed.getMessage());
                throw unavailable(failed, NOT_ISSUED);
            }
            claims.saveAndFlush(claim);
            log.info("Claim code {} issued for student {} by {}", claim.getId(), studentId, actor);
            return new IssuedClaim(claim.getId(), studentId, code, student.ref().fullName(), groupCode, expiresAt,
                    claim.getVersion());
        }
    }

    @Override
    @Transactional
    public void revoke(UUID studentId, long version, String actor) {
        students.lockById(studentId).orElseThrow(() -> NotFoundException.of("Студента", studentId));
        StudentClaim claim = claims.findOpen(studentId)
                .orElseThrow(() -> new NotFoundException("Відкликати нічого: у студента немає чинного коду доступу."));
        EntityGuards.checkVersion(claim, version);
        claim.revoke(RevokeReason.ADMIN, actor, realClock.instant());
        claims.flush();
        try {
            tickets.revoke(claim.getId(), actor);
        } catch (ClaimTicketClient.Unavailable failed) {
            log.warn("Claim code {} not revoked in auth: {}", claim.getId(), failed.getMessage());
            throw unavailable(failed, NOT_REVOKED);
        }
        log.info("Claim code {} of student {} revoked by {}", claim.getId(), studentId, actor);
    }

    @Override
    @Transactional(readOnly = true)
    public Optional<ClaimView> current(UUID studentId) {
        // невідкликаний код (він один) важливіший за дату: два коди за ту саму мить мають однаковий created_at
        return claims.findOpen(studentId)
                .or(() -> claims.findAllByStudentIdOrderByCreatedAtDesc(studentId).stream().findFirst())
                .map(this::view);
    }

    /** The slip page: who the student is, their group today and the latest code. */
    @Transactional(readOnly = true)
    public ClaimStatus status(UUID studentId) {
        Student student = students.findById(studentId).orElseThrow(() -> NotFoundException.of("Студента", studentId));
        return new ClaimStatus(studentId, student.getLastName(), student.getFirstName(), student.getMiddleName(),
                groupCodeOn(studentId, LocalDate.now(clock)).orElse(null), current(studentId).orElse(null));
    }

    /** {@code GET /api/admin/students/{id}/claim-code}; {@code groupCode} is {@code null} outside every group. */
    public record ClaimStatus(UUID studentId, String lastName, String firstName, String middleName, String groupCode,
            ClaimView claim) {
    }

    private ClaimView view(StudentClaim claim) {
        Instant now = realClock.instant();
        if (claim.isRevoked()) {
            return view(claim, ClaimState.REVOKED, true);
        }
        ClaimState local = now.isBefore(claim.getExpiresAt()) ? ClaimState.OPEN : ClaimState.EXPIRED;
        try {
            Optional<String> remote = tickets.state(claim.getId());
            // USED знає лише auth; невідомий квиток (не зареєстровано) лишається тим, що знає core
            return view(claim, remote.filter("USED"::equals).map(used -> ClaimState.USED).orElse(local), true);
        } catch (ClaimTicketClient.Unavailable failed) {
            log.warn("Claim code {} state not checked in auth: {}", claim.getId(), failed.getMessage());
            return view(claim, local, false);
        }
    }

    private static ClaimView view(StudentClaim claim, ClaimState state, boolean checked) {
        return new ClaimView(claim.getId(), claim.getStudentId(), state, claim.getExpiresAt(), claim.getCreatedAt(),
                claim.getCreatedBy(), claim.getVersion(), checked);
    }

    private Optional<String> groupCodeOn(UUID studentId, LocalDate date) {
        return jdbc.sql("""
                SELECT g.code FROM student_membership m JOIN student_group g ON g.id = m.group_id
                 WHERE m.student_id = ? AND m.valid_from <= ? AND (m.valid_to IS NULL OR m.valid_to >= ?)
                 ORDER BY m.valid_from DESC LIMIT 1
                """).params(studentId, Date.valueOf(date), Date.valueOf(date)).query(String.class).optional();
    }

    /** «Прізвище І.»: enough for «Ви — …?» and nothing more for whoever holds the code. */
    static String hint(Student student) {
        return student.getLastName() + " " + student.getFirstName().charAt(0) + ".";
    }

    private static String emptyToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }

    private static ErrorResponseException refusal(ClaimTicketClient.Refused refused) {
        return switch (refused.code()) {
            case "already-linked" -> conflict(STUDENT_ALREADY_SIGNED_IN,
                    "Студент уже входить через Google: код доступу йому не потрібен.");
            case "account-is-staff" -> conflict(ACCOUNT_IS_STAFF,
                    "До студента прив'язано обліковий запис працівника коледжу. Виправте прив'язку облікового запису.");
            case "account-not-student" -> conflict(ACCOUNT_NOT_STUDENT,
                    "Прив'язаний обліковий запис не має ролі «Студент». Виправте прив'язку облікового запису.");
            case "account-disabled" -> conflict(ACCOUNT_DISABLED,
                    "Доступ студента вимкнено. Спершу увімкніть доступ, потім створіть код.");
            default -> unavailable(refused, NOT_ISSUED);
        };
    }

    static ErrorResponseException conflict(String code, String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.CONFLICT, detail);
        body.setType(URI.create("urn:rozklad:problem:conflict"));
        body.setTitle("Конфлікт");
        body.setProperty("code", code);
        return new ErrorResponseException(HttpStatus.CONFLICT, body, null);
    }

    static ErrorResponseException unavailable(Throwable cause, String detail) {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.SERVICE_UNAVAILABLE, detail);
        body.setType(URI.create("urn:rozklad:problem:service-unavailable"));
        body.setTitle("Сервіс входу недоступний");
        body.setProperty("code", "IDENTITY_UNAVAILABLE");
        return new ErrorResponseException(HttpStatus.SERVICE_UNAVAILABLE, body, cause);
    }
}
