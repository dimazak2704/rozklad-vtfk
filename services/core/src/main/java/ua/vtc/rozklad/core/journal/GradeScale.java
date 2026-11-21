package ua.vtc.rozklad.core.journal;

/**
 * A grading scale of a gradebook (OWNER-FEEDBACK D-F1): the gradebook's own, otherwise its discipline's default,
 * otherwise the college's. Averages, control periods and finals are computed in the gradebook's own scale; the
 * rating converts other scales to five points through {@link RatingConversion}.
 */
public enum GradeScale {

    /** 1..5, the college's usual scale; 1 and 2 are unsatisfactory. */
    FIVE(1, 5, 2),
    /** 1..12, the school component; 1..3 are the initial (unsatisfactory) level. */
    TWELVE(1, 12, 3),
    /** 0..100; below 60 is unsatisfactory. */
    HUNDRED(0, 100, 59);

    private final int min;
    private final int max;
    private final int unsatisfactoryMax;

    GradeScale(int min, int max, int unsatisfactoryMax) {
        this.min = min;
        this.max = max;
        this.unsatisfactoryMax = unsatisfactoryMax;
    }

    public int min() {
        return min;
    }

    public int max() {
        return max;
    }

    /** Grades at or below this are unsatisfactory («двійки» of the five-point scale). */
    public int unsatisfactoryMax() {
        return unsatisfactoryMax;
    }

    public boolean contains(int grade) {
        return grade >= min && grade <= max;
    }

    /** The Ukrainian detail of {@code GRADE_OUT_OF_SCALE}. */
    public String outOfScaleDetail() {
        return "Оцінка — ціле число від %d до %d.".formatted(min, max);
    }
}
