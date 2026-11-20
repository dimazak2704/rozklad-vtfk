package ua.vtc.rozklad.notification.preference;

/** Where a notification can reach a person. */
public enum Channel {
    /** The in-app inbox (bell and notification centre). */
    INAPP,
    /** The person's own private chat with the bot. */
    TELEGRAM,
    /** A letter to the person's verified address. */
    EMAIL
}
