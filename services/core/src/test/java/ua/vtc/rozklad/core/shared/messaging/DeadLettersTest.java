package ua.vtc.rozklad.core.shared.messaging;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;

import io.micrometer.core.instrument.MeterRegistry;
import io.micrometer.core.instrument.simple.SimpleMeterRegistry;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.amqp.AmqpIOException;
import org.springframework.amqp.core.AmqpAdmin;
import org.springframework.amqp.core.QueueInformation;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

/** One warning per growth of the dead-letter queue of scheduler results, not one per minute. */
@ExtendWith(OutputCaptureExtension.class)
class DeadLettersTest {

    private static final String QUEUE = "core.q.scheduler-results.dlq";
    private static final String WARNING = "scheduler result(s) in " + QUEUE + " failed every retry";

    private final AmqpAdmin admin = mock(AmqpAdmin.class);
    private final MeterRegistry meters = new SimpleMeterRegistry();
    private final DeadLetters deadLetters = new DeadLetters(admin, meters);

    @Test
    void warnsWhenTheQueueGrowsAndStaysQuietOtherwise(CapturedOutput output) {
        check(0);
        assertThat(output).doesNotContain(WARNING);
        check(1);
        check(1);
        assertThat(output).containsOnlyOnce("1 " + WARNING);
        check(3);
        assertThat(output).containsOnlyOnce("3 " + WARNING);
        assertThat(gauge()).isEqualTo(3);

        check(0);
        check(1);
        assertThat(output.toString().split("1 scheduler result", -1)).as("a new one after a purge").hasSize(3);
    }

    @Test
    void theGaugeKeepsItsValueWhileTheBrokerIsDown() {
        check(2);
        given(admin.getQueueInfo(QUEUE)).willThrow(new AmqpIOException(new java.io.IOException("connection refused")));

        deadLetters.check();

        assertThat(gauge()).isEqualTo(2);
    }

    private void check(int messages) {
        given(admin.getQueueInfo(QUEUE)).willReturn(new QueueInformation(QUEUE, messages, 0));
        deadLetters.check();
    }

    private double gauge() {
        return meters.get("core.scheduler_results.dead_letters").gauge().value();
    }
}
