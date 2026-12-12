package ua.vtc.rozklad.auth.google.classroom;

/** A call to Google's OAuth endpoints failed. The message never contains a token or a response body. */
class GoogleCallException extends RuntimeException {

    enum Kind {
        /** The code or refresh token is no longer valid (revoked at Google, expired, reused). */
        INVALID_GRANT,
        /** Google refused the request for another reason (client misconfigured, malformed response). */
        REJECTED,
        /** Google is unreachable, timed out or answered 429/5xx: worth trying again later. */
        UNAVAILABLE
    }

    private final Kind kind;

    GoogleCallException(Kind kind, String message) {
        super(message, null, false, false);
        this.kind = kind;
    }

    Kind kind() {
        return kind;
    }
}
