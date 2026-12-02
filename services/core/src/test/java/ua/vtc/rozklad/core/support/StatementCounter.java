package ua.vtc.rozklad.core.support;

import java.util.function.Supplier;
import org.hibernate.cfg.AvailableSettings;
import org.hibernate.resource.jdbc.spi.StatementInspector;
import org.springframework.boot.hibernate.autoconfigure.HibernatePropertiesCustomizer;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;

/**
 * Counts the SQL statements Hibernate prepares on the calling thread only. Hibernate's own
 * {@code Statistics} are global to the session factory, so a scheduled job (outbox resubmission, staleness
 * check) running at the same moment added its statements to a measured request and made the statement
 * budgets flaky (29–31 for one request). Registered for every {@link CoreIntegrationTest} context.
 */
public final class StatementCounter implements StatementInspector {

    private static final ThreadLocal<long[]> COUNT = new ThreadLocal<>();
    /** Set when Hibernate creates the inspector: without it every count would be 0 and every budget would pass. */
    private static volatile boolean registered;

    public StatementCounter() {
        registered = true;
    }

    /** Statements the call prepares on this thread; statements of other threads are not counted. */
    public static long count(Supplier<?> call) {
        if (!registered) {
            throw new IllegalStateException("StatementCounter is not registered: use @CoreIntegrationTest");
        }
        long[] count = {0};
        COUNT.set(count);
        try {
            call.get();
            return count[0];
        } finally {
            COUNT.remove();
        }
    }

    /** Same as {@link #count(Supplier)} for a call without a result. */
    public static long count(Runnable call) {
        return count(() -> {
            call.run();
            return null;
        });
    }

    @Override
    public String inspect(String sql) {
        long[] count = COUNT.get();
        if (count != null) {
            count[0]++;
        }
        return sql;
    }

    @TestConfiguration(proxyBeanMethods = false)
    public static class Configuration {

        @Bean
        HibernatePropertiesCustomizer threadStatementCounter() {
            return properties -> properties.put(AvailableSettings.STATEMENT_INSPECTOR, new StatementCounter());
        }
    }
}
