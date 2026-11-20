package ua.vtc.rozklad.core.journal.internal;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.calendar.BellProfileRepository;
import ua.vtc.rozklad.core.calendar.BellTimes;
import ua.vtc.rozklad.core.settings.SettingsService;
import ua.vtc.rozklad.core.shared.time.TimeConfig;

/**
 * «Now» for the journal and the bell times of a gradebook's semester, read with one query: the semester's own bell
 * profile, otherwise the default profile of the settings (the calendar's rule, as {@code BellTimesLoader} has it).
 */
@Component
class JournalTime {

    private final Clock clock;
    private final BellProfileRepository profiles;
    private final SettingsService settings;

    JournalTime(Clock clock, BellProfileRepository profiles, SettingsService settings) {
        this.clock = clock;
        this.profiles = profiles;
        this.settings = settings;
    }

    Now now() {
        ZonedDateTime now = clock.instant().atZone(TimeConfig.KYIV);
        return new Now(now.toLocalDate(), now.toLocalTime());
    }

    BellTimes bells(GradebookAccess access) {
        Optional<UUID> profile = Optional.ofNullable(access.bellProfileId()).or(settings::activeBellProfileId);
        return profile.flatMap(profiles::findWithSlotsById).map(BellTimes::of).orElseGet(BellTimes::none);
    }

    /** The start of the pair on the date, {@code null} without a bell time. */
    static LocalTime startOf(BellTimes bells, LocalDate date, int pair) {
        return bells.slot(date.getDayOfWeek().getValue(), pair).map(BellTimes.Slot::startsAt).orElse(null);
    }

    /** How many pairs of today have started: changes exactly when a column may open, so it goes into the ETag. */
    static int startedPairsToday(BellTimes bells, Now now) {
        int weekday = now.date().getDayOfWeek().getValue();
        int started = 0;
        for (int pair = 1; pair <= 8; pair++) {
            Optional<BellTimes.Slot> slot = bells.slot(weekday, pair);
            if (slot.isPresent() && !now.time().isBefore(slot.get().startsAt())) {
                started++;
            }
        }
        return started;
    }

    /** Every slot of the bell times as text: a change of the profile changes the gradebook's ETag. */
    static String fingerprint(BellTimes bells) {
        StringBuilder text = new StringBuilder();
        for (int weekday = 1; weekday <= 7; weekday++) {
            for (int pair = 1; pair <= 8; pair++) {
                int day = weekday;
                int number = pair;
                bells.slot(weekday, pair).ifPresent(slot -> text.append(day).append(number).append('=')
                        .append(slot.startsAt()).append('-').append(slot.endsAt()).append(';'));
            }
        }
        return text.toString();
    }

    /** Kyiv date and time of the request. */
    record Now(LocalDate date, LocalTime time) {
    }
}
