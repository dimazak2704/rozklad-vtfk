package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.curator.CuratorFixture;
import ua.vtc.rozklad.core.journal.internal.notify.PendingDtos.PendingPairDto;
import ua.vtc.rozklad.core.journal.internal.notify.PendingDtos.PendingPairsDto;
import ua.vtc.rozklad.core.journal.internal.notify.PendingPairsService;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * Pairs waiting for the roll call (lane 3-3a): only ended pairs without any cell, of teachers with an account, with a
 * bell time, inside {@code [since, now]}; two statements whatever the journal holds.
 */
@CoreIntegrationTest
class JournalPendingPairsIT {

    /** Friday 20.11.2026, 10:50 in Kyiv: pairs 1 (8:30–9:30) and 2 (9:40–10:40) have ended, 3 (11:00) has not. */
    private static final Instant NOW = Instant.parse("2026-11-20T08:50:00Z");
    private static final LocalDate TODAY = CuratorFixture.TODAY;

    @Autowired
    private WebApplicationContext context;
    @Autowired
    private TransactionTemplate transaction;
    @Autowired
    private EntityManager entityManager;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private TestClock clock;
    @Autowired
    private PendingPairsService pending;

    private MockMvc mvc;
    private CuratorFixture fixture;

    @BeforeEach
    void journal() {
        clock.stopAt(NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void onlyEndedUnmarkedPairsWithABellTimeAreListed() throws Exception {
        UUID student = fixture.students(fixture.group, 1).getFirst();
        UUID first = fixture.lesson(fixture.stpBook, TODAY, 1);
        UUID second = fixture.lesson(fixture.stpBook, TODAY, 2);
        fixture.lesson(fixture.stpBook, TODAY, 3);                                 // not over yet
        fixture.cell(fixture.lesson(fixture.ndksBook, TODAY, 1), student, 5, null);  // marked
        fixture.lesson(fixture.ndksBook, TODAY.minusDays(1), 8);                   // no bell time below
        jdbc.update("""
                DELETE FROM bell_slot WHERE weekday = 4 AND pair_number = 8
                  AND profile_id = (SELECT bell_profile_id FROM semester WHERE id = ?)""", fixture.semester.getId());
        UUID yesterday = fixture.lesson(fixture.stpBook, TODAY.minusDays(1), 1);
        UUID cancelled = fixture.lesson(fixture.ndksBook, TODAY, 2);
        jdbc.update("UPDATE journal_column SET state = 'ORPHANED' WHERE id = ?", cancelled);

        PendingPairsDto today = pending.pending(Instant.parse("2026-11-20T06:00:00Z"));
        assertThat(today.pairs()).extracting(PendingPairDto::columnId).containsExactly(first, second);
        PendingPairDto pair = today.pairs().getFirst();
        assertThat(pair.endsAt()).isEqualTo(Instant.parse("2026-11-20T07:30:00Z"));
        assertThat(pair.teacher().accountId()).isEqualTo(TestJwts.KRENTSIN_ID);
        assertThat(pair.group().code()).isEqualTo("4КІ1");
        assertThat(pair.discipline().shortName()).isEqualTo("СТП");

        assertThat(pending.pending(Instant.parse("2026-11-19T00:00:00Z")).pairs())
                .extracting(PendingPairDto::columnId).containsExactly(yesterday, first, second);
        assertThat(pending.pending(Instant.parse("2026-11-20T07:40:00Z")).pairs())
                .extracting(PendingPairDto::columnId).containsExactly(second);
        assertThat(pending.pending(Instant.parse("2026-11-20T09:00:00Z")).pairs()).isEmpty();
    }

    @Test
    void teachersWithoutAnAccountAreLeftOut() {
        UUID column = fixture.lesson(fixture.stpBook, TODAY, 1);
        jdbc.update("UPDATE journal_column SET teacher_id = ? WHERE id = ?", fixture.schedule.teacher(
                "Безакаунтний Б.Б.", "Безакаунтний", null, null).getId(), column);
        assertThat(pending.pending(Instant.parse("2026-11-20T06:00:00Z")).pairs()).isEmpty();
    }

    @Test
    void theReadCostsTwoStatementsWhateverTheJournalHolds() {
        for (int day = 0; day < 5; day++) {
            for (int pair = 1; pair <= 4; pair++) {
                fixture.lesson(fixture.stpBook, TODAY.minusDays(day), pair);
                fixture.lesson(fixture.ndksBook, TODAY.minusDays(day), pair);
            }
        }
        long statements = StatementCounter.count(() -> pending.pending(Instant.parse("2026-11-14T00:00:00Z")));
        assertThat(statements).isLessThanOrEqualTo(2);
        assertThat(pending.pending(Instant.parse("2026-11-14T00:00:00Z")).pairs()).hasSizeGreaterThan(20);
    }

    @Test
    void sinceIsBoundedOverHttp() throws Exception {
        mvc.perform(get("/api/internal/notify/journal/pending").param("since", "2026-11-11T08:00:00Z")
                        .with(TestJwts.service()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("since"));
        mvc.perform(get("/api/internal/notify/journal/pending").param("since", "2026-11-21T08:00:00Z")
                        .with(TestJwts.service()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.pairs").isEmpty());
    }
}
