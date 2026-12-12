package ua.vtc.rozklad.core.rating.internal.forecast;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraProblems;

/**
 * Keeps what-if simulations cheap (S-08): at most {@value #LIMIT} per student per minute (a fixed window in memory;
 * one core instance). A stepper fires a request per tap, so the limit is generous for a person and tight for a
 * script. Windows of idle students are dropped as new ones open, so the map stays small.
 */
@Component
public class SimulationLimiter {

    static final int LIMIT = 60;
    static final Duration WINDOW = Duration.ofMinutes(1);
    private static final int SWEEP_ABOVE = 1_000;

    private final Map<UUID, Window> windows = new ConcurrentHashMap<>();
    private final Clock clock;

    SimulationLimiter(Clock clock) {
        this.clock = clock;
    }

    /** @throws org.springframework.web.ErrorResponseException 429 {@value ExtraProblems#SIMULATION_LIMIT} */
    public void acquire(UUID studentId) {
        Instant now = clock.instant();
        if (windows.size() > SWEEP_ABOVE) {
            windows.values().removeIf(window -> !window.start().plus(WINDOW).isAfter(now));
        }
        Window window = windows.compute(studentId, (id, current) ->
                current == null || !current.start().plus(WINDOW).isAfter(now) ? new Window(now, 1)
                        : new Window(current.start(), current.count() + 1));
        if (window.count() > LIMIT) {
            throw ExtraProblems.simulationLimit(Duration.between(now, window.start().plus(WINDOW)));
        }
    }

    private record Window(Instant start, int count) {
    }
}
