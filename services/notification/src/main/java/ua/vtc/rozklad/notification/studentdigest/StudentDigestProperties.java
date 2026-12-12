package ua.vtc.rozklad.notification.studentdigest;

import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import java.time.Duration;
import java.time.LocalTime;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/**
 * Student digests and substitution pushes ({@code app.student-digest.*}, diploma lane 2-4a).
 *
 * @param debounce      quiet time after the last edit of a student's cells before the digest goes out (IMMEDIATE);
 *                      the dev stand shortens it ({@code STUDENT_DIGEST_DEBOUNCE})
 * @param evening       Kyiv time of the once-a-day digest (DAILY, DEC-20: 19:00)
 * @param pollInterval  how often the workers look for due digests and pushes
 * @param batch         digests or pushes handled per round
 * @param maxAttempts   failed core reads before a digest or a push is given up
 * @param retryDelay    first wait after a failed core read; doubles per attempt up to {@code maxRetryDelay}
 * @param maxRetryDelay longest wait between attempts
 * @param bodyRetention after this, the grade values in sent digests (inbox bodies, Telegram copies) are redacted
 * @param lookback      how far before the batch's first event core is asked for changed cells: core stamps an event's
 *                      {@code occurredAt} after the cells are written, so the edit itself is a little older than the
 *                      event; what was already told is skipped by {@code sent_until}
 */
@Validated
@ConfigurationProperties("app.student-digest")
public record StudentDigestProperties(
        @DefaultValue("30m") @NotNull Duration debounce,
        @DefaultValue("19:00") @NotNull LocalTime evening,
        @DefaultValue("1m") @NotNull Duration pollInterval,
        @DefaultValue("50") @Positive int batch,
        @DefaultValue("12") @Positive int maxAttempts,
        @DefaultValue("2m") @NotNull Duration retryDelay,
        @DefaultValue("1h") @NotNull Duration maxRetryDelay,
        @DefaultValue("7d") @NotNull Duration bodyRetention,
        @DefaultValue("2m") @NotNull Duration lookback) {

    /** Wait before attempt {@code attempts + 1}: {@code retryDelay · 2^(attempts-1)}, at most {@code maxRetryDelay}. */
    public Duration backoff(int attempts) {
        int shift = Math.max(0, Math.min(attempts - 1, 20));
        Duration delay = retryDelay.multipliedBy(1L << shift);
        return delay.compareTo(maxRetryDelay) > 0 ? maxRetryDelay : delay;
    }
}
