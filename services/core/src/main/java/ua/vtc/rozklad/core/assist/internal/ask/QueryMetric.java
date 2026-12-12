package ua.vtc.rozklad.core.assist.internal.ask;

/**
 * The whitelisted measures of a natural-language question (A-02). Each one is computed by core itself from the
 * journal's public read API; the LLM never sees or produces data, only picks one of these.
 */
public enum QueryMetric {

    /** Hours missed at ACTIVE pairs ({@code JournalQueries.absenceHours}); secondary value: excused hours. */
    ABSENCE_HOURS(Kind.ABSENCE, "Пропуски, год", "З них з поважної причини"),
    /**
     * Hours missed without an excused journal mark; secondary value: all hours. Curator excuse ranges (DEC-14) live
     * in the curator module, which assist does not read, so they are not subtracted here.
     */
    UNEXCUSED_HOURS(Kind.ABSENCE, "Пропуски без поважної причини, год", "Усього пропусків"),
    /** The journal's average ({@code GradeAverages}); secondary value: graded cells. */
    AVERAGE_GRADE(Kind.GRADE, "Середній бал", "Оцінок"),
    /** Unsatisfactory grades in counting columns; secondary value: graded cells. */
    UNSATISFACTORY_COUNT(Kind.GRADE, "Незадовільні оцінки", "Оцінок"),
    /** Cells with the builtin «на» mark; secondary value: graded cells. */
    NOT_CERTIFIED_COUNT(Kind.GRADE, "Неатестації («на»)", "Оцінок");

    /** Which journal read answers the metric. */
    public enum Kind { ABSENCE, GRADE }

    private final Kind kind;
    private final String label;
    private final String secondaryLabel;

    QueryMetric(Kind kind, String label, String secondaryLabel) {
        this.kind = kind;
        this.label = label;
        this.secondaryLabel = secondaryLabel;
    }

    public Kind kind() {
        return kind;
    }

    /** Ukrainian column and chip label. */
    public String label() {
        return label;
    }

    /** Ukrainian label of the secondary column of a result. */
    public String secondaryLabel() {
        return secondaryLabel;
    }
}
