package ua.vtc.rozklad.core.classroom;

import java.util.Locale;

/**
 * Who talks to Google for the classroom module (DEC-44): {@link #FAKE} answers deterministically in memory (the
 * stand and the tests, labelled «демо-Classroom»), {@link #DOMAIN} uses a Google Workspace service account with
 * domain-wide delegation that impersonates the gradebook owner's college e-mail, {@link #TEACHER} uses the
 * teacher's own Classroom grant kept by auth.
 */
public enum ClassroomProvider {
    FAKE,
    DOMAIN,
    TEACHER;

    /** {@code app.classroom.provider} value ({@code fake}, {@code domain}, {@code teacher}, any case). */
    public static ClassroomProvider parse(String value) {
        if (value == null || value.isBlank()) {
            return FAKE;
        }
        return valueOf(value.strip().toUpperCase(Locale.ROOT));
    }
}
