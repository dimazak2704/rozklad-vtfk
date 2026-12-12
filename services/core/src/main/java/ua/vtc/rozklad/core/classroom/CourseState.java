package ua.vtc.rozklad.core.classroom;

/**
 * The state of a Google Classroom course as Google reports it ({@code Course.courseState}); {@link #UNKNOWN} stands
 * for a value this code does not know yet (Google may add states).
 */
public enum CourseState {
    ACTIVE,
    ARCHIVED,
    PROVISIONED,
    DECLINED,
    SUSPENDED,
    UNKNOWN;

    /** Google's value; {@code COURSE_STATE_UNSPECIFIED}, an empty or a new value is {@link #UNKNOWN}. */
    public static CourseState fromGoogle(String value) {
        if (value == null) {
            return UNKNOWN;
        }
        for (CourseState state : values()) {
            if (state.name().equals(value)) {
                return state;
            }
        }
        return UNKNOWN;
    }
}
