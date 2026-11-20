package ua.vtc.rozklad.core.assist.internal;

import java.time.Clock;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.assist.AssistSuggestionRepository;

/** Removes kept AI suggestions after their 7 days (reads already skip expired ones). */
@Component
class AssistSuggestionRetention {

    private static final Logger log = LoggerFactory.getLogger(AssistSuggestionRetention.class);

    private final AssistSuggestionRepository suggestions;
    private final Clock clock;

    AssistSuggestionRetention(AssistSuggestionRepository suggestions, Clock clock) {
        this.suggestions = suggestions;
        this.clock = clock;
    }

    @Scheduled(cron = "0 35 3 * * *", zone = "Europe/Kyiv")
    @Transactional
    public void purgeExpired() {
        int removed = suggestions.deleteExpired(clock.instant());
        if (removed > 0) {
            log.info("Removed {} expired AI suggestions", removed);
        }
    }
}
