package ua.vtc.rozklad.notification.email;

/**
 * A letter was not sent. {@code permanent}: retrying cannot help (the server refused the recipient with a 5xx
 * reply, or the letter could not be built); otherwise it is tried again later. {@code configProblem}: the
 * channel itself is misconfigured (wrong password), so every letter will fail until an admin fixes it.
 * {@code connectionProblem}: the server could not be reached or let nobody in, so every letter will fail until it is
 * back. The message is Ukrainian, carries no credentials and masks every address.
 */
public class MailTransportException extends RuntimeException {

    private final boolean permanent;
    private final boolean configProblem;
    private final boolean connectionProblem;
    private final Integer smtpCode;

    public MailTransportException(String message, boolean permanent, boolean configProblem, Integer smtpCode,
                                  Throwable cause) {
        this(message, permanent, configProblem, false, smtpCode, cause);
    }

    private MailTransportException(String message, boolean permanent, boolean configProblem,
                                   boolean connectionProblem, Integer smtpCode, Throwable cause) {
        super(MailAddresses.maskAll(message), cause);
        this.permanent = permanent;
        this.configProblem = configProblem;
        this.connectionProblem = connectionProblem;
        this.smtpCode = smtpCode;
    }

    public static MailTransportException transientFailure(String message) {
        return new MailTransportException(message, false, false, null, null);
    }

    public static MailTransportException permanentFailure(String message) {
        return new MailTransportException(message, true, false, null, null);
    }

    public static MailTransportException connectionFailure(String message, Integer smtpCode, Throwable cause) {
        return new MailTransportException(message, false, false, true, smtpCode, cause);
    }

    public boolean permanent() {
        return permanent;
    }

    public boolean configProblem() {
        return configProblem;
    }

    public boolean connectionProblem() {
        return connectionProblem;
    }

    public Integer smtpCode() {
        return smtpCode;
    }
}
