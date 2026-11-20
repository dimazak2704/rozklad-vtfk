package ua.vtc.rozklad.core.reports;

import java.time.LocalDate;
import java.time.YearMonth;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Optional;
import java.util.UUID;
import ua.vtc.rozklad.core.shared.error.FieldErrorDto;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;

/**
 * Validated parameters of one report request, kept as their canonical text ({@code UUID}, ISO date, ISO month)
 * in the order of the definition; this map is what a job stores in {@code params}.
 */
public final class ReportParams {

    /** Longest accepted {@link ReportParamType#TEXT} value. */
    public static final int MAX_TEXT = 200;

    private final List<ReportParam> specs;
    private final Map<String, String> values;

    private ReportParams(List<ReportParam> specs, Map<String, String> values) {
        this.specs = List.copyOf(specs);
        this.values = Collections.unmodifiableMap(new LinkedHashMap<>(values));
    }

    /**
     * Parses a request body against the parameters of a report.
     *
     * @param raw {@code null} or empty is fine for a report without required parameters
     * @throws FieldValidationException listing every unknown, missing or malformed parameter
     */
    public static ReportParams parse(List<ReportParam> specs, Map<String, String> raw) {
        Map<String, String> input = raw == null ? Map.of() : raw;
        List<FieldErrorDto> errors = new ArrayList<>();
        for (String name : input.keySet()) {
            if (specs.stream().noneMatch(spec -> spec.name().equals(name))) {
                errors.add(new FieldErrorDto(String.valueOf(name), "Невідомий параметр звіту."));
            }
        }
        Map<String, String> values = new LinkedHashMap<>();
        for (ReportParam spec : specs) {
            String value = input.get(spec.name());
            if (value == null || value.isBlank()) {
                if (spec.required()) {
                    errors.add(new FieldErrorDto(spec.name(), "Обов'язковий параметр «" + spec.label() + "»."));
                }
                continue;
            }
            String canonical = canonical(spec.type(), value.strip());
            if (canonical == null) {
                errors.add(new FieldErrorDto(spec.name(), expected(spec.type())));
            } else {
                values.put(spec.name(), canonical);
            }
        }
        if (!errors.isEmpty()) {
            throw new FieldValidationException(errors);
        }
        return new ReportParams(specs, values);
    }

    /** A copy with one more value (a default filled by {@link ReportBuilder#normalize}). */
    public ReportParams with(String name, String value) {
        ReportParam spec = spec(name);
        String canonical = canonical(spec.type(), Objects.requireNonNull(value, "value"));
        if (canonical == null) {
            throw new IllegalArgumentException("Not a " + spec.type() + ": " + value);
        }
        Map<String, String> copy = new LinkedHashMap<>();
        for (ReportParam each : specs) {
            String current = each.name().equals(name) ? canonical : values.get(each.name());
            if (current != null) {
                copy.put(each.name(), current);
            }
        }
        return new ReportParams(specs, copy);
    }

    public ReportParams with(String name, LocalDate value) {
        return with(name, value.toString());
    }

    public boolean has(String name) {
        return values.containsKey(name);
    }

    public Optional<String> text(String name) {
        spec(name);
        return Optional.ofNullable(values.get(name));
    }

    public Optional<UUID> id(String name) {
        return text(name).map(UUID::fromString);
    }

    /** @throws IllegalStateException when the builder reads an absent value it did not declare required */
    public UUID requireId(String name) {
        return id(name).orElseThrow(() -> new IllegalStateException("Parameter " + name + " is absent"));
    }

    public Optional<LocalDate> date(String name) {
        return text(name).map(LocalDate::parse);
    }

    public LocalDate requireDate(String name) {
        return date(name).orElseThrow(() -> new IllegalStateException("Parameter " + name + " is absent"));
    }

    public Optional<YearMonth> month(String name) {
        return text(name).map(YearMonth::parse);
    }

    /** Canonical values in definition order (stored as the job's {@code params}). */
    public Map<String, String> asMap() {
        return values;
    }

    private ReportParam spec(String name) {
        return specs.stream().filter(spec -> spec.name().equals(name)).findFirst()
                .orElseThrow(() -> new IllegalArgumentException("The report has no parameter " + name));
    }

    private static String canonical(ReportParamType type, String value) {
        try {
            return switch (type) {
                case GROUP, TEACHER, STUDENT, SEMESTER -> uuid(value);
                case DATE -> LocalDate.parse(value).toString();
                case MONTH -> YearMonth.parse(value).toString();
                case TEXT -> value.length() <= MAX_TEXT ? value : null;
            };
        } catch (IllegalArgumentException | DateTimeParseException malformed) {
            return null;
        }
    }

    /** {@link UUID#fromString} accepts short forms such as {@code 1-1-1-1-1}; ids here are always 36 characters. */
    private static String uuid(String value) {
        if (value.length() != 36) {
            return null;
        }
        return UUID.fromString(value).toString();
    }

    private static String expected(ReportParamType type) {
        return switch (type) {
            case GROUP, TEACHER, STUDENT, SEMESTER -> "Очікується ідентифікатор (UUID).";
            case DATE -> "Очікується дата у форматі РРРР-ММ-ДД.";
            case MONTH -> "Очікується місяць у форматі РРРР-ММ.";
            case TEXT -> "Текст довший за " + MAX_TEXT + " символів.";
        };
    }

    @Override
    public boolean equals(Object other) {
        return other instanceof ReportParams params && params.values.equals(values);
    }

    @Override
    public int hashCode() {
        return values.hashCode();
    }

    @Override
    public String toString() {
        return values.toString();
    }
}
