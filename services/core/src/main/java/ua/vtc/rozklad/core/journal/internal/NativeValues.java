package ua.vtc.rozklad.core.journal.internal;

import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;

/** Reads the values of native query rows whatever JDBC type the driver hands over. */
final class NativeValues {

    private NativeValues() {
    }

    static UUID uuid(Object value) {
        if (value == null) {
            return null;
        }
        return value instanceof UUID id ? id : UUID.fromString(value.toString());
    }

    static LocalDate date(Object value) {
        return switch (value) {
            case null -> null;
            case LocalDate date -> date;
            case java.sql.Date date -> date.toLocalDate();
            default -> LocalDate.parse(value.toString());
        };
    }

    static Instant instant(Object value) {
        return switch (value) {
            case null -> null;
            case Instant instant -> instant;
            case OffsetDateTime time -> time.toInstant();
            case java.sql.Timestamp timestamp -> timestamp.toInstant();
            default -> throw new IllegalArgumentException("not a timestamp: " + value.getClass());
        };
    }

    static long number(Object value) {
        return value == null ? 0 : ((Number) value).longValue();
    }

    static boolean bool(Object value) {
        return Boolean.TRUE.equals(value);
    }

    static String text(Object value) {
        return value == null ? null : value.toString();
    }

    /** A comma-separated list of uuids ({@code string_agg}); empty for {@code null}. */
    static List<UUID> uuids(Object value) {
        if (value == null || value.toString().isBlank()) {
            return List.of();
        }
        return Arrays.stream(value.toString().split(",")).map(UUID::fromString).distinct().toList();
    }

    /** A comma-separated list of integers ({@code string_agg}), ascending and distinct; empty for {@code null}. */
    static List<Integer> integers(Object value) {
        if (value == null || value.toString().isBlank()) {
            return List.of();
        }
        return Arrays.stream(value.toString().split(",")).map(String::strip).map(Integer::valueOf).distinct()
                .sorted().toList();
    }
}
