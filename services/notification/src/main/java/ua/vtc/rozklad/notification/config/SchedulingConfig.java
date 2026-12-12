package ua.vtc.rozklad.notification.config;

import java.time.Clock;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.boot.task.SimpleAsyncTaskSchedulerCustomizer;
import org.springframework.boot.task.ThreadPoolTaskSchedulerCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.scheduling.annotation.SchedulingConfigurer;
import org.springframework.scheduling.annotation.EnableScheduling;

/**
 * Enables {@code @Scheduled} jobs (morning digest, confirmation deadlines, housekeeping); switch
 * off with {@code app.scheduling.enabled=false} (integration tests run the jobs explicitly).
 * Under the stand time the scheduler runs on the shifted clock, so the morning digest comes at
 * 07:30 of the stand day; with real time the scheduler keeps its own clock.
 */
@Configuration(proxyBeanMethods = false)
@EnableScheduling
@ConditionalOnProperty(name = "app.scheduling.enabled", havingValue = "true", matchIfMissing = true)
public class SchedulingConfig {

    /** Virtual threads (the default here). */
    @Bean
    SimpleAsyncTaskSchedulerCustomizer standTimeSimpleScheduler(Clock clock) {
        return scheduler -> {
            if (StandClock.isShifted(clock)) {
                scheduler.setClock(clock);
            }
        };
    }

    /**
     * Fixed-delay jobs (student digests, confirmation deadlines) get their first run from the registrar's scheduler
     * clock. Through Spring's default router that clock is the real one, while the scheduler itself counts on the
     * stand clock, so under a stand time in the past the first run lay weeks ahead and those jobs never ran. Handing
     * the registrar the scheduler itself keeps both on one clock.
     */
    @Bean
    SchedulingConfigurer standTimeRegistrar(Clock clock, ObjectProvider<TaskScheduler> schedulers) {
        return registrar -> {
            TaskScheduler scheduler = schedulers.getIfUnique();
            if (StandClock.isShifted(clock) && scheduler != null) {
                registrar.setTaskScheduler(scheduler);
            }
        };
    }

    /** Platform threads ({@code spring.threads.virtual.enabled=false}). */
    @Bean
    ThreadPoolTaskSchedulerCustomizer standTimeThreadPoolScheduler(Clock clock) {
        return scheduler -> {
            if (StandClock.isShifted(clock)) {
                scheduler.setClock(clock);
            }
        };
    }
}
