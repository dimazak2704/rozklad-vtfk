package ua.vtc.rozklad.notification.email;

/**
 * QUEUED → SENT | RETRYING → … → SENT | FAILED; SUPERSEDED: a newer letter of the same change replaced it before
 * it was sent; NOT_NEEDED: the change moved on before it was sent (the teacher answered, or the change went to
 * another one), so there was nothing left to tell.
 */
public enum EmailMessageStatus {
    QUEUED,
    RETRYING,
    SENT,
    FAILED,
    SUPERSEDED,
    NOT_NEEDED;

    public boolean isPending() {
        return this == QUEUED || this == RETRYING;
    }

    /** Over without reaching anybody, and no newer letter took its place. */
    public boolean isDropped() {
        return this == FAILED || this == NOT_NEEDED;
    }
}
