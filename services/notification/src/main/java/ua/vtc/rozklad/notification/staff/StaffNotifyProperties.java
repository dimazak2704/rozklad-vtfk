package ua.vtc.rozklad.notification.staff;

import jakarta.validation.constraints.NotNull;
import java.time.Duration;
import org.springframework.boot.context.properties.ConfigurationProperties;
import org.springframework.boot.context.properties.bind.DefaultValue;
import org.springframework.validation.annotation.Validated;

/**
 * Reminders to teachers and summaries to curators ({@code app.staff-notify.*}, diploma lane 3-3a). The crons are read
 * by {@link StaffNotifyJobs} straight from the keys {@code app.staff-notify.curator-daily-cron} (default
 * {@code 0 30 16 * * MON-FRI}) and {@code app.bot.digest-cron} (the morning digest's 07:30).
 *
 * @param enabled         switch for all of it (the jobs do nothing when off)
 * @param pollInterval    how often ended pairs without a roll call and new threshold alerts are looked for
 * @param grace           a pair is reminded about this long after its end (the teacher may be finishing the roll call)
 * @param lookback        how far back the poll asks core for ended pairs (a restart catches up within it)
 * @param morningLookback range of the morning count «Чекають заповнення» (core allows at most 8 days)
 * @param alertSettle     a threshold alert waits this long before it is told (a corrected mark may withdraw it)
 * @param retention       reminder dedupe rows older than this are removed at night
 */
@Validated
@ConfigurationProperties("app.staff-notify")
public record StaffNotifyProperties(
        @DefaultValue("true") boolean enabled,
        @DefaultValue("5m") @NotNull Duration pollInterval,
        @DefaultValue("10m") @NotNull Duration grace,
        @DefaultValue("6h") @NotNull Duration lookback,
        @DefaultValue("7d") @NotNull Duration morningLookback,
        @DefaultValue("10m") @NotNull Duration alertSettle,
        @DefaultValue("30d") @NotNull Duration retention) {

    public StaffNotifyProperties {
        if (lookback.compareTo(Duration.ofDays(8)) > 0 || morningLookback.compareTo(Duration.ofDays(8)) > 0) {
            throw new IllegalArgumentException("core lists pending pairs at most 8 days back");
        }
    }
}
