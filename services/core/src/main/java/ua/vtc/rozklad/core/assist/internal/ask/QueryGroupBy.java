package ua.vtc.rozklad.core.assist.internal.ask;

/** What one row of a result stands for. */
public enum QueryGroupBy {

    /** One row per student of the group (zeros included). */
    STUDENT("по студентах"),
    /** One row per discipline that has data. */
    DISCIPLINE("по дисциплінах"),
    /** One row per student and discipline that has data. */
    STUDENT_DISCIPLINE("по студентах і дисциплінах"),
    /** One row for the whole group. */
    GROUP("по групі загалом");

    private final String label;

    QueryGroupBy(String label) {
        this.label = label;
    }

    public String label() {
        return label;
    }
}
