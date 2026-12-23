package ua.vtc.rozklad.core.shared.messaging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;

import io.micrometer.core.instrument.MeterRegistry;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.amqp.core.AmqpAdmin;
import org.springframework.amqp.core.Message;
import org.springframework.amqp.core.MessageProperties;
import org.springframework.amqp.rabbit.core.RabbitTemplate;
import org.springframework.beans.factory.annotation.Autowired;
import ua.vtc.rozklad.contracts.events.RozkladEvents;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;

/** A result core cannot handle ends in the real dead-letter queue, and the gauge counts it. */
@CoreIntegrationTest
class DeadLettersIT {

    private static final String DLQ =
            RozkladEvents.Queues.deadLetterQueue(RozkladEvents.Queues.CORE_SCHEDULER_RESULTS);

    @Autowired
    private RabbitTemplate rabbit;

    @Autowired
    private AmqpAdmin amqpAdmin;

    @Autowired
    private MeterRegistry meters;

    @Autowired
    private DeadLetters deadLetters;

    @BeforeEach
    @AfterEach
    void emptyDeadLetters() {
        amqpAdmin.purgeQueue(DLQ, false);
        deadLetters.check();
    }

    @Test
    void anUnreadableResultIsCounted() {
        assertThat(gauge()).isZero();
        MessageProperties properties = new MessageProperties();
        properties.setContentType(MessageProperties.CONTENT_TYPE_JSON);

        rabbit.send(RozkladEvents.EXCHANGE, RozkladEvents.GENERATION_COMPLETED,
                new Message("{\"jobId\": ".getBytes(StandardCharsets.UTF_8), properties));

        await().atMost(Duration.ofSeconds(30)).untilAsserted(() -> {
            deadLetters.check();
            assertThat(gauge()).isEqualTo(1);
        });
    }

    private double gauge() {
        return meters.get("core.scheduler_results.dead_letters").gauge().value();
    }
}
