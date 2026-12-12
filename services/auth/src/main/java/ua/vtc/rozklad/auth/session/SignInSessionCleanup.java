package ua.vtc.rozklad.auth.session;

import java.sql.Timestamp;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.auth.config.AuthServerProperties;

/**
 * Hourly cleanup of {@code authorization_meta}: a description outlives its session only when the session ended
 * without us (idle timeout, sign-out, a password change elsewhere). No session lives longer than the absolute
 * lifetime after its sign-in, so rows older than that plus a day describe nothing.
 */
@Component
public class SignInSessionCleanup {

    static final Duration MARGIN = Duration.ofDays(1);
    private static final Logger log = LoggerFactory.getLogger(SignInSessionCleanup.class);

    private final JdbcClient jdbc;
    private final Clock clock;
    private final Duration maxLifetime;

    public SignInSessionCleanup(JdbcClient jdbc, Clock clock, AuthServerProperties properties) {
        this.jdbc = jdbc;
        this.clock = clock;
        this.maxLifetime = properties.session().maxLifetime();
    }

    @Scheduled(cron = "0 23 * * * *")
    public void run() {
        int removed = purge(clock.instant());
        if (removed > 0) {
            log.info("removed {} descriptions of ended sign-in sessions", removed);
        }
    }

    int purge(Instant now) {
        return jdbc.sql("DELETE FROM authorization_meta WHERE created_at < ?")
                .param(Timestamp.from(now.minus(maxLifetime).minus(MARGIN)))
                .update();
    }
}
