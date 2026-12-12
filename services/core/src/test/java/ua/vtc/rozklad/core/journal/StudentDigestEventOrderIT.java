package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.event.ApplicationEvents;
import org.springframework.test.context.event.RecordApplicationEvents;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.StudentDigestDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.StudentDigestService;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;

/**
 * The real order of a grade write and its event on a ticking clock, as in production: the cell's {@code updated_at}
 * is written first, the {@link JournalEntriesChanged#occurredAt()} the digest batch starts from comes after it. So
 * notification asks core for the digest from {@code occurredAt} minus its lookback ({@code app.student-digest.lookback})
 * and the edit that opened the batch is in the digest.
 */
@CoreIntegrationTest
@RecordApplicationEvents
class StudentDigestEventOrderIT {

    private static final LocalDate THURSDAY = LocalDate.of(2026, 11, 19);
    /** notification's default {@code app.student-digest.lookback}. */
    private static final Duration DIGEST_LOOKBACK = Duration.ofMinutes(2);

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
    private StudentDigestService digests;
    @Autowired
    private ApplicationEvents events;

    private MockMvc mvc;
    private JournalFixture fixture;

    @BeforeEach
    void gradebook() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void theEditThatOpensTheBatchIsInTheDigestAskedFromTheEventMinusTheLookback() throws Exception {
        UUID student = fixture.students(1, fixture.semester.getStartsOn()).getFirst();
        JournalColumn column = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
        // from here on the clock ticks: the cell's time and the event's time differ as in production
        clock.reset();

        mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", fixture.gradebookId)
                        .with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":false,\"source\":\"GRID\",\"ops\":[{\"opId\":\"%s\",\"columnId\":\"%s\","
                                .formatted(UUID.randomUUID(), column.getId())
                                + "\"studentId\":\"%s\",\"grade\":5}]}".formatted(student)))
                .andExpect(status().isOk());

        JournalEntriesChanged event = events.stream(JournalEntriesChanged.class).reduce((a, b) -> b).orElseThrow();
        Instant updatedAt = jdbc.queryForObject(
                "SELECT updated_at FROM journal_entry WHERE column_id = ? AND student_id = ?", Timestamp.class,
                column.getId(), student).toInstant();
        assertThat(updatedAt).as("the cell is written before the event is stamped")
                .isBeforeOrEqualTo(event.occurredAt());
        assertThat(Duration.between(updatedAt, event.occurredAt())).isLessThan(DIGEST_LOOKBACK);

        StudentDigestDto digest = digests.digest(student, event.occurredAt().minus(DIGEST_LOOKBACK),
                List.of(fixture.gradebookId));
        assertThat(digest.gradebooks()).singleElement().satisfies(book -> assertThat(book.entries())
                .singleElement().satisfies(entry -> {
                    assertThat(entry.columnId()).isEqualTo(column.getId());
                    assertThat(entry.grade()).isEqualTo(5);
                }));
    }
}
