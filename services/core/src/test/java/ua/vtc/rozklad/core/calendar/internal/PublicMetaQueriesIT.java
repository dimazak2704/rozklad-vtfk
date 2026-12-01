package ua.vtc.rozklad.core.calendar.internal;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.persistence.EntityManagerFactory;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.function.Supplier;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import ua.vtc.rozklad.core.calendar.internal.CalendarDtos.PublicMetaDto;
import ua.vtc.rozklad.core.calendar.internal.CalendarDtos.SemesterDto;
import ua.vtc.rozklad.core.calendar.internal.CalendarDtos.SemesterRequest;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.shared.time.TimeConfig;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;

/**
 * {@code /api/public/meta} heads every public page, and the page's other requests wait for it. It reads the
 * calendar once per fact: the study day and the pair times of today serve the current and the next pair too.
 */
@CoreIntegrationTest
class PublicMetaQueriesIT {

    private static final Logger LOG = LoggerFactory.getLogger(PublicMetaQueriesIT.class);
    /** Wednesday 18.11.2026, 10:00 in Kyiv: a study day during the 2nd pair. */
    private static final ZonedDateTime DURING_A_PAIR = ZonedDateTime.of(2026, 11, 18, 10, 0, 0, 0, TimeConfig.KYIV);
    /**
     * Budget of one meta (JPA statements). Baseline before the study day and the pair times of today were reused
     * for the current and the next pair: 23 statements (01.12.2026, same scenario); after: 15.
     */
    private static final int META_BUDGET = 15;

    @Autowired
    private PublicCalendarService publicCalendar;

    @Autowired
    private SemesterService semesters;

    @Autowired
    private EntityManagerFactory entityManagerFactory;

    @Autowired
    private TestClock clock;

    @Autowired
    private JdbcTemplate jdbc;

    @AfterEach
    void cleanUp() {
        clock.reset();
        ApiTestSupport.cleanDatabase(jdbc);
    }

    @Test
    void metaDuringAPairStaysWithinItsStatementBudget() {
        clock.stopAt(DURING_A_PAIR.toInstant());
        SemesterDto semester = semesters.create(new SemesterRequest("2026/2027", 1, null, LocalDate.of(2026, 9, 1),
                LocalDate.of(2026, 12, 30), null, null, null, null));
        publicCalendar.meta();

        PublicMetaDto[] meta = new PublicMetaDto[1];
        long statements = statements(() -> meta[0] = publicCalendar.meta());

        LOG.info("statements: public meta={}", statements);
        assertThat(meta[0].semester().id()).isEqualTo(semester.id());
        assertThat(meta[0].studyDay()).isTrue();
        assertThat(meta[0].currentPair()).isNotNull();
        assertThat(meta[0].currentPair().number()).isEqualTo(2);
        assertThat(meta[0].currentPair().minutesLeft()).isPositive();
        assertThat(meta[0].nextPair().number()).isEqualTo(3);
        assertThat(meta[0].nextPair().startsAt()).isAfter(LocalTime.of(10, 0));
        assertThat(statements).isLessThanOrEqualTo(META_BUDGET);
    }

    private long statements(Supplier<?> call) {
        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean enabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        try {
            call.get();
            return statistics.getPrepareStatementCount();
        } finally {
            statistics.setStatisticsEnabled(enabled);
        }
    }
}
