package ua.vtc.rozklad.core.shared.persistence;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;

/**
 * Core's database sessions run with PostgreSQL JIT off ({@code options: -c jit=off} in {@code application.yml}): a
 * short OLTP statement whose plan cost passes {@code jit_above_cost} paid ~0.4 s of compilation for ~10 ms of work
 * on the stand (docs/diploma/PERFORMANCE.md). The setting is per connection, so a pool change could drop it silently.
 */
@CoreIntegrationTest
class DatabaseSessionSettingsIT {

    @Autowired
    JdbcTemplate jdbc;

    @Test
    void everyPooledSessionHasJitOff() {
        assertThat(jdbc.queryForObject("SHOW jit", String.class)).isEqualTo("off");
    }
}
