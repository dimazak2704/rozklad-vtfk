package ua.vtc.rozklad.importer.ai;

/**
 * A call to the model that was sent but got no answer (client timeout, dropped connection): the provider may
 * still have generated, and billed, up to {@code max_tokens}. {@link AiExtractionService} records a pessimistic
 * estimate for it, so the daily budget counts it.
 */
public class AiCallLostException extends AiUnavailableException {

    public AiCallLostException(String message, Throwable cause) {
        super(message, cause);
    }
}
