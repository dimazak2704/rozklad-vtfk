package ua.vtc.rozklad.notification.web;

import java.util.Objects;

/** 409: the data changed since the client read it; {@code code} is machine-readable, the message Ukrainian. */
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
