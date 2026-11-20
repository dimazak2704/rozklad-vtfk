package ua.vtc.rozklad.core.journal.internal;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/**
 * Journal settings ({@code app.journal.*}). The defaults are assumptions until the college answers (design §9,
 * §11.2), not college rules, so they stay configurable.
 *
 * @param gradeMin             the lowest grade of the scale (12-point scale: 1)
 * @param gradeMax             the highest grade of the scale (12)
 * @param substituteAccessDays how many days after the pair a substitute may still write its column (14)
 * @param clientOpRetention    how long applied client ops are kept for the offline queue's repeats (30 days)
 */
@Validated
@ConfigurationProperties("app.journal")
public record JournalProperties(@Min(0) @Max(12) @DefaultValue("1") int gradeMin,
                                @Min(0) @Max(12) @DefaultValue("12") int gradeMax,
                                @Min(0) @Max(365) @DefaultValue("14") int substituteAccessDays,
                                @NotNull @DefaultValue("30d") Duration clientOpRetention) {

    public JournalProperties {
        if (gradeMin > gradeMax) {
            throw new IllegalArgumentException("app.journal.grade-min must not exceed grade-max");
        }
    }

    /** Defaults, for tests that build services by hand. */
    public static JournalProperties defaults() {
        return new JournalProperties(1, 12, 14, Duration.ofDays(30));
    }
}
