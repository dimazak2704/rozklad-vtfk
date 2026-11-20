package ua.vtc.rozklad.core.reports;

import java.util.Objects;
import java.util.regex.Pattern;

/**
 * One parameter of a report as the catalogue shows it: JSON name, type, whether it is required and a Ukrainian
 * label for the form. An optional parameter left out gets the builder's default (for example today).
 */
public record ReportParam(String name, ReportParamType type, boolean required, String label) {

    private static final Pattern NAME = Pattern.compile("[a-z][A-Za-z0-9]{0,39}");

    public ReportParam {
        Objects.requireNonNull(name, "name");
        if (!NAME.matcher(name).matches()) {
            throw new IllegalArgumentException("A parameter name is camelCase of at most 40 characters: " + name);
        }
        Objects.requireNonNull(type, "type");
        Objects.requireNonNull(label, "label");
        if (label.isBlank()) {
            throw new IllegalArgumentException("A parameter needs a label: " + name);
        }
    }

    public static ReportParam required(String name, ReportParamType type, String label) {
        return new ReportParam(name, type, true, label);
    }

    public static ReportParam optional(String name, ReportParamType type, String label) {
        return new ReportParam(name, type, false, label);
    }
}
