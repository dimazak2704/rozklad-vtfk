package ua.vtc.rozklad.notification.digest;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDateTime;
import java.time.LocalTime;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.scheduling.support.CronExpression;

/** Integration tests run without the scheduler, so a wrong cron would show up only when the service starts. */
class MorningDigestScheduleTest {

    @Test
    void theDigestIsRepeatedEveryFiveMinutesUntilQuarterPastEight() throws NoSuchMethodException {
        LocalDateTime monday = LocalDateTime.of(2026, 10, 19, 0, 0);
        List<LocalTime> times = new ArrayList<>();
        for (Scheduled scheduled : MorningDigest.class.getMethod("retry").getAnnotationsByType(Scheduled.class)) {
            assertThat(scheduled.zone()).isEqualTo("Europe/Kyiv");
            CronExpression cron = CronExpression.parse(scheduled.cron());
            for (LocalDateTime run = cron.next(monday); run.isBefore(monday.plusDays(1)); run = cron.next(run)) {
                times.add(run.toLocalTime());
            }
        }
        assertThat(times).containsExactlyInAnyOrder(LocalTime.of(7, 35), LocalTime.of(7, 40), LocalTime.of(7, 45),
                LocalTime.of(7, 50), LocalTime.of(7, 55), LocalTime.of(8, 0), LocalTime.of(8, 5), LocalTime.of(8, 10),
                LocalTime.of(8, 15));
    }
}
