package ua.vtc.rozklad.core.classroom.internal.gateway;

import java.util.Objects;

/**
 * A failed call to Google Classroom (or to the token source in front of it), reduced to a {@link Reason}. The
 * message names the operation and Google's status only: never a token, a key, an e-mail or Google's free text.
 */
public class ClassroomGatewayException extends RuntimeException {

    /** What went wrong, from Google's canonical error status or the token source. */
    public enum Reason {
        /** 409 {@code ALREADY_EXISTS}: the alias is taken (create) or the user is already a member/invited. */
        ALREADY_EXISTS,
        /** 404 {@code NOT_FOUND}: no such course or user. */
        NOT_FOUND,
        /** 403 {@code PERMISSION_DENIED}: the actor may not do it (for example a consumer account creating a course). */
        PERMISSION_DENIED,
        /** 400 {@code FAILED_PRECONDITION}: a disabled owner, a full course, a URL in the title, and so on. */
        FAILED_PRECONDITION,
        /** 400 {@code INVALID_ARGUMENT} or another 4xx: the request itself was refused. */
        INVALID,
        /** 429 {@code RESOURCE_EXHAUSTED}: quota; retry later. */
        RATE_LIMITED,
        /** 5xx, a timeout or a refused connection: Google (or auth) is unavailable now. */
        UNAVAILABLE,
        /** 401 or a refused token: the grant or the delegation does not work (re-connect, check the admin console). */
        UNAUTHORIZED,
        /** The teacher has no Classroom grant in auth (provider {@code teacher}). */
        GRANT_REQUIRED,
        /** The actor has no e-mail in the college's Workspace domain to act as (provider {@code domain}). */
        ACTOR_EMAIL,
        /** The provider is not configured (no key file, no domain, an invalid key). */
        NOT_CONFIGURED
    }

    private final Reason reason;
    private final int status;

    public ClassroomGatewayException(Reason reason, int status, String message) {
        this(reason, status, message, null);
    }

    public ClassroomGatewayException(Reason reason, int status, String message, Throwable cause) {
        super(message, cause);
        this.reason = Objects.requireNonNull(reason, "reason");
        this.status = status;
    }

    public Reason reason() {
        return reason;
    }

    /** The HTTP status Google (or auth) answered, 0 without an answer. */
    public int status() {
        return status;
    }

    /** Google is throttling or down: the rest of a batch would fail the same way. */
    public boolean stopsBatch() {
        return reason == Reason.RATE_LIMITED || reason == Reason.UNAVAILABLE || reason == Reason.UNAUTHORIZED
                || reason == Reason.GRANT_REQUIRED || reason == Reason.NOT_CONFIGURED;
    }
}
