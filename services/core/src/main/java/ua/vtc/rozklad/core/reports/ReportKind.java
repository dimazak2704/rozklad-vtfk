package ua.vtc.rozklad.core.reports;

import com.fasterxml.jackson.annotation.JsonValue;
import java.util.Objects;
import java.util.regex.Pattern;

/**
 * Stable code of a report kind in URLs, the catalogue and stored jobs ({@code group-roster}). A value type, not an
 * enum: each {@link ReportBuilder} declares its own kind, so a new report is one new file (ROADMAP §4.1.6).
 */
public record ReportKind(String code) {

    private static final Pattern CODE = Pattern.compile("[a-z][a-z0-9-]{1,63}");

    public ReportKind {
        Objects.requireNonNull(code, "code");
        if (!CODE.matcher(code).matches()) {
            throw new IllegalArgumentException("A report kind is 2..64 chars of a-z, 0-9 and '-': " + code);
        }
    }

    public static ReportKind of(String code) {
        return new ReportKind(code);
    }

    /** Whether the text is a well-formed kind (a path variable is checked before it is looked up). */
    public static boolean isValid(String code) {
        return code != null && CODE.matcher(code).matches();
    }

    @JsonValue
    @Override
    public String code() {
        return code;
    }

    @Override
    public String toString() {
        return code;
    }
}
