package ua.vtc.rozklad.core.support;

import java.lang.annotation.Documented;
import java.lang.annotation.ElementType;
import java.lang.annotation.Inherited;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import org.springframework.boot.resttestclient.autoconfigure.AutoConfigureRestTestClient;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.context.annotation.Import;

/**
 * Full core on a random port with PostgreSQL, RabbitMQ and Redis in Docker. All test classes with
 * this annotation (and no extra configuration) share one Spring context and one set of
 * containers. Inject {@code RestTestClient} for HTTP calls. Name the class {@code *IT}. Every outbound
 * event has a queue to go to ({@link ConsumerQueuesConfiguration}), as on a real broker. Inject
 * {@link TestClock} to stop the time; {@link StatementCounter} counts the SQL statements of one call.
 */
@Target(ElementType.TYPE)
@Retention(RetentionPolicy.RUNTIME)
@Documented
@Inherited
@SpringBootTest(webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@AutoConfigureRestTestClient
@Import({TestcontainersConfiguration.class, ConsumerQueuesConfiguration.class, TestClock.Configuration.class,
        StatementCounter.Configuration.class})
public @interface CoreIntegrationTest {
}
