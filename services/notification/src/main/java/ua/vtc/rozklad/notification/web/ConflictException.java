package ua.vtc.rozklad.notification.web;

import java.util.Objects;

/**
 * 409: the data changed since the client read it, or the service is in a state that refuses the request
 * ({@code TELEGRAM_DISABLED}: the bot is switched off); {@code code} is machine-readable, the message Ukrainian.
 */
public class ConflictException extends RuntimeException {

    private final String code;

    public ConflictException(String code, String message) {
        super(message);
        this.code = Objects.requireNonNull(code, "code");
    }

    public String getCode() {
        return code;
    }
}
