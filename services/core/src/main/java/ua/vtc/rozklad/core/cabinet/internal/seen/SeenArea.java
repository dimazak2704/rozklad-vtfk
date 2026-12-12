package ua.vtc.rozklad.core.cabinet.internal.seen;

import java.util.Locale;
import java.util.Optional;

/** Areas of the cabinet with a «нове» badge ({@code cabinet_seen.area}). */
public enum SeenArea {
    SCHEDULE,
    GRADES,
    ABSENCES;

    /** {@code schedule} → SCHEDULE; empty for anything else. */
    public static Optional<SeenArea> fromPathSegment(String segment) {
        for (SeenArea area : values()) {
            if (area.name().toLowerCase(Locale.ROOT).equals(segment)) {
                return Optional.of(area);
            }
        }
        return Optional.empty();
    }
}
