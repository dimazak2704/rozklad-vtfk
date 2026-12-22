package ua.vtc.rozklad.core.shared.messaging;

import io.micrometer.core.instrument.Gauge;
import io.micrometer.core.instrument.MeterRegistry;
import java.util.concurrent.atomic.AtomicLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.amqp.AmqpException;
import org.springframework.amqp.core.AmqpAdmin;
import org.springframework.amqp.core.QueueInformation;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.contracts.events.RozkladEvents;

/**
 * Results of the scheduler that failed every retry land in {@code core.q.scheduler-results.dlq}, which nothing
 * consumes: a timetable computed for half an hour would be lost in silence, and the admin would only see the job
 * fail later. Every minute the depth goes to the gauge {@value #GAUGE}, and a warning is logged when it grows. What
 * to do then is in docs/RUNNING.md («Troubleshooting»).
 */
@Component
class DeadLetters {

    static final String GAUGE = "core.scheduler_results.dead_letters";
    static final String DEAD_LETTER_QUEUE =
            RozkladEvents.Queues.deadLetterQueue(RozkladEvents.Queues.CORE_SCHEDULER_RESULTS);

    private static final Logger log = LoggerFactory.getLogger(DeadLetters.class);

    private final AmqpAdmin admin;
    private final AtomicLong depth = new AtomicLong();

    DeadLetters(AmqpAdmin admin, MeterRegistry meters) {
        this.admin = admin;
        Gauge.builder(GAUGE, depth, AtomicLong::get)
                .description("Scheduler results in " + DEAD_LETTER_QUEUE + " (failed every retry, not handled)")
                .register(meters);
    }

    /** When RabbitMQ cannot be asked, the gauge keeps its value. */
    @Scheduled(fixedDelayString = "PT1M", initialDelayString = "PT1M")
    void check() {
        long count;
        try {
            QueueInformation info = admin.getQueueInfo(DEAD_LETTER_QUEUE);
            count = info == null ? 0 : info.getMessageCount();
        } catch (AmqpException e) {
            log.debug("Cannot read {}: {}", DEAD_LETTER_QUEUE, e.getMessage());
            return;
        }
        if (count > depth.getAndSet(count)) {
            log.warn("{} scheduler result(s) in {} failed every retry and were not handled: a generated timetable "
                    + "may be missing. See docs/RUNNING.md, «Troubleshooting»", count, DEAD_LETTER_QUEUE);
        }
    }
}
