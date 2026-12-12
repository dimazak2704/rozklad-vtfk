package ua.vtc.rozklad.auth.google.classroom;

import java.net.URI;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.http.ResponseEntity;

/** A refused Classroom grant operation: a stable {@code code}, an HTTP status and a Ukrainian detail. */
class ClassroomGrantRefusal extends RuntimeException {

    static final String PROBLEM_BASE = "urn:rozklad:auth:";

    enum Problem {
        STAFF_ONLY(403, "classroom-staff-only", "Google Classroom підключають лише викладачі й адміністратори."),
        UNAVAILABLE(503, "classroom-grant-unavailable",
                "Підключення Google Classroom на цьому сервері не налаштоване. Зверніться до адміністратора."),
        NOT_CONNECTED(409, "classroom-not-connected", "Підключіть Google Classroom у своєму профілі."),
        RECONNECT(409, "classroom-reconnect",
                "Google відкликав доступ до Classroom. Підключіть Google Classroom у профілі знову."),
        GOOGLE_UNAVAILABLE(503, "google-unavailable", "Google зараз не відповідає. Спробуйте за кілька хвилин."),
        GOOGLE_REJECTED(502, "google-rejected",
                "Google відхилив запит. Зверніться до адміністратора: можливо, неправильно налаштований клієнт Google."),
        INVALID_REQUEST(400, "invalid-request", "Некоректний запит.");

        private final int status;
        private final String code;
        private final String detail;

        Problem(int status, String code, String detail) {
            this.status = status;
            this.code = code;
            this.detail = detail;
        }

        int status() {
            return status;
        }

        String code() {
            return code;
        }

        String detail() {
            return detail;
        }
    }

    private final Problem problem;

    ClassroomGrantRefusal(Problem problem) {
        super(problem.code(), null, false, false);
        this.problem = problem;
    }

    Problem problem() {
        return problem;
    }

    ResponseEntity<ProblemDetail> toResponse() {
        HttpStatus status = HttpStatus.valueOf(problem.status());
        ProblemDetail body = ProblemDetail.forStatusAndDetail(status, problem.detail());
        body.setType(URI.create(PROBLEM_BASE + problem.code()));
        body.setProperty("code", problem.code());
        return ResponseEntity.status(status).body(body);
    }
}
