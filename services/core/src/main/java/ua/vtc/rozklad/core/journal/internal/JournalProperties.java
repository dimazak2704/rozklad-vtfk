package ua.vtc.rozklad.core.journal.internal;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;
import ua.vtc.rozklad.core.journal.GradeScale;

/**
 * Journal settings ({@code app.journal.*}). The defaults are assumptions until the college answers (design §9,
 * §11.2), not college rules, so they stay configurable.
 *
 * @param gradeMax             the upper bound of the system (OWNER-FEEDBACK D-F1): no gradebook may use a scale whose
 *                             top grade is above it (100: every scale; 12: no {@code HUNDRED}; 5: only {@code FIVE}).
 *                             The scale itself is per gradebook ({@code GradeScale})
 * @param substituteAccessDays how many days after the pair a substitute may still write its column (14)
 * @param clientOpRetention    how long applied client ops are kept for the offline queue's repeats (30 days)
 */
@Validated
@ConfigurationProperties("app.journal")
public record JournalProperties(@Min(5) @Max(100) @DefaultValue("100") int gradeMax,
                                @Min(0) @Max(365) @DefaultValue("14") int substituteAccessDays,
                                @NotNull @DefaultValue("30d") Duration clientOpRetention) {

    /** The scale may be used under the system's upper bound. */
    public boolean allows(GradeScale scale) {
        return scale.max() <= gradeMax;
    }

    /** Defaults, for tests that build services by hand. */
    public static JournalProperties defaults() {
        return new JournalProperties(100, 14, Duration.ofDays(30));
    }
}
