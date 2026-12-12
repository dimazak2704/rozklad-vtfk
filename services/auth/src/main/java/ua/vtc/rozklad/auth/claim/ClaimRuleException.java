package ua.vtc.rozklad.auth.claim;

/** A refused claim-ticket call of core: HTTP {@code status} and the stable {@code code} of the problem. */
public class ClaimRuleException extends RuntimeException {

    private final int status;
    private final String code;

    public ClaimRuleException(int status, String code, String message) {
        super(message);
        this.status = status;
        this.code = code;
    }

    public int status() {
        return status;
    }

    public String code() {
        return code;
    }
}
