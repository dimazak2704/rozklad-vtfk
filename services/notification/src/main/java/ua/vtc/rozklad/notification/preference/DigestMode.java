package ua.vtc.rozklad.notification.preference;

/**
 * How often a kind reaches the person. Each kind lists the modes it supports; the first one is its default. The
 * sender of a kind owns the schedule (for example the student digest: 30 minutes after the last edit of a pair for
 * {@code IMMEDIATE}, 19:00 for {@code DAILY}).
 */
public enum DigestMode {
    /** As soon as the event is final (a sender may still debounce a burst of edits). */
    IMMEDIATE,
    /** Collected into one message a day. */
    DAILY,
    /** Collected into one message a week. */
    WEEKLY
}
