package ua.vtc.rozklad.auth.avatar;

/** A refused change of one's own avatar; the controller turns it into an RFC 9457 problem. */
public class AvatarRefusal extends RuntimeException {

    private final Problem problem;

    public AvatarRefusal(Problem problem) {
        super(problem.detail(), null, false, false);
        this.problem = problem;
    }

    public Problem problem() {
        return problem;
    }

    /** Stable codes with the Ukrainian text the SPA shows. */
    public enum Problem {
        VERSION_REQUIRED(400, "version-required", "Не вказано версію. Оновіть сторінку й спробуйте ще раз."),
        HIDDEN_REQUIRED(400, "hidden-required", "Не вказано, показувати фото чи приховати."),
        VERSION_CONFLICT(409, "avatar-version-conflict",
                "Налаштування фото вже змінено в іншому вікні. Оновіть сторінку й спробуйте ще раз.");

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
