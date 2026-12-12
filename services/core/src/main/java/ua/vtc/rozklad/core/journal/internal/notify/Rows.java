package ua.vtc.rozklad.core.journal.internal.notify;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.UUID;

/** Reads native query values whatever JDBC type the driver hands over. */
final class Rows {

    private Rows() {
    }

    static UUID uuid(Object value) {
        if (value == null) {
            return null;
        }
        return value instanceof UUID id ? id : UUID.fromString(value.toString());
    }

    static int integer(Object value) {
        return ((Number) value).intValue();
    }

    static boolean bool(Object value) {
        return Boolean.TRUE.equals(value);
    }

    static String text(Object value) {
        return value == null ? null : value.toString();
    }

    static LocalDate date(Object value) {
        return switch (value) {
            case null -> null;
            case LocalDate date -> date;
            case java.sql.Date date -> date.toLocalDate();
            default -> LocalDate.parse(value.toString());
        };
    }

    static LocalTime time(Object value) {
        return switch (value) {
            case null -> null;
            case LocalTime time -> time;
            case java.sql.Time time -> time.toLocalTime();
            default -> LocalTime.parse(value.toString());
        };
    }
}
