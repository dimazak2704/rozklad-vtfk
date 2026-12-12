package ua.vtc.rozklad.auth.session;

/** A refused action on one's own sign-in sessions; the controller turns it into an RFC 9457 problem. */
public class SessionRefusal extends RuntimeException {

    private final Problem problem;

    public SessionRefusal(Problem problem) {
        super(problem.detail(), null, false, false);
        this.problem = problem;
    }

    public Problem problem() {
        return problem;
    }

    /** Stable codes with the Ukrainian text the SPA shows. */
    public enum Problem {
        NOT_FOUND(404, "session-not-found", "Сеанс не знайдено: можливо, він уже завершився."),
        CURRENT(409, "session-current", "Це ваш поточний сеанс. Щоб завершити його, натисніть «Вийти».");

        private final int status;
        private final String code;
        private final String detail;

        Problem(int status, String code, String detail) {
            this.status = status;
            this.code = code;
            this.detail = detail;
        }

        public int status() {
            return status;
        }

        public String code() {
            return code;
        }

        public String detail() {
            return detail;
        }
    }
}
