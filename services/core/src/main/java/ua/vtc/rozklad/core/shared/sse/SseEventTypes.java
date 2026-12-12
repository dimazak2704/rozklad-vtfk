package ua.vtc.rozklad.core.shared.sse;

/** Event names of {@code GET /api/events/stream} (CONTRACTS.md §2); data is JSON of the related DTO. */
public final class SseEventTypes {

    public static final String CHANGE_UPDATED = "change.updated";
    public static final String ABSENCE_CREATED = "absence.created";
    public static final String GENERATION_PROGRESS = "generation.progress";
    public static final String GENERATION_COMPLETED = "generation.completed";
    public static final String ORDER_PUBLISHED = "order.published";
    public static final String SCHEDULE_CHANGED = "schedule.changed";
    public static final String PING = "ping";
    /** The stream was replaced by a newer one of the same tab (a reload); it ends right after. */
    public static final String STREAM_REPLACED = "stream.replaced";

    // диплом (ROADMAP §5.9): назви оголошено наперед, щоб смуги не редагували цей клас
    /**
     * {@code {gradebookId, revision, reason?}} to every reader of the gradebook ({@code JournalQueries.readersOf}),
     * the author included: the author's other tabs refresh too, and the tab that saved ignores a revision it holds.
     */
    public static final String JOURNAL_CHANGED = "journal.changed";
    /** {@code {unread}} to one account: the in-app inbox of notification changed. */
    public static final String INBOX_CHANGED = "inbox.changed";
    /** {@code {jobId}} to one account: a generated document is ready to download. */
    public static final String DOCUMENTS_READY = "documents.ready";

    private SseEventTypes() {
    }
}
