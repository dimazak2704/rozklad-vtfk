package ua.vtc.rozklad.notification.preference;

import java.time.Instant;
import java.time.LocalTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.Objects;
import java.util.Optional;
import ua.vtc.rozklad.notification.config.InfrastructureConfig;

/**
 * A person's quiet hours in Kyiv time (DEC-20: 22:00–07:30 by default): Telegram pushes of non-urgent kinds wait
 * until the window ends. The inbox is never deferred. {@code from} after {@code to} means the window crosses
 * midnight; {@code from == to} is refused (an empty or a whole-day window is not a quiet-hours setting).
 */
public record QuietHours(boolean enabled, LocalTime from, LocalTime to) {

    public static final LocalTime DEFAULT_FROM = LocalTime.of(22, 0);
    public static final LocalTime DEFAULT_TO = LocalTime.of(7, 30);
    public static final QuietHours DEFAULT = new QuietHours(true, DEFAULT_FROM, DEFAULT_TO);

    private static final ZoneId ZONE = InfrastructureConfig.KYIV;

    public QuietHours {
        Objects.requireNonNull(from, "from");
        Objects.requireNonNull(to, "to");
        if (from.equals(to)) {
            throw new IllegalArgumentException("quiet hours start and end at the same time");
        }
    }

    /** Whether {@code time} (Kyiv local time) falls inside the window, the start included and the end excluded. */
    public boolean contains(LocalTime time) {
        if (!enabled) {
            return false;
        }
        return from.isBefore(to)
                ? !time.isBefore(from) && time.isBefore(to)
                : !time.isBefore(from) || time.isBefore(to);
    }

    /** The moment the window around {@code now} ends; empty when {@code now} is outside the window. */
    public Optional<Instant> endAfter(Instant now) {
        ZonedDateTime local = now.atZone(ZONE);
        if (!contains(local.toLocalTime())) {
            return Optional.empty();
        }
        ZonedDateTime end = local.with(to);
        if (!end.isAfter(local)) {
            end = end.plusDays(1).with(to);
        }
        return Optional.of(end.toInstant());
    }
}
