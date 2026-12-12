package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;

/**
 * {@code journal.changed} over SSE (ROADMAP 1-2a, J-06): a write by one teacher reaches the open streams of the
 * gradebook's other readers (a substitute of one of its pairs, the group's curator) and the author's other tabs,
 * never a teacher unrelated to the gradebook; the data is the gradebook id and its revision, no student names or
 * values; a rejected write announces nothing.
 */
@CoreIntegrationTest
class JournalSseRelayIT {

    private static final Duration WAIT = Duration.ofSeconds(15);
    /** The quiet period after which a stream that should get nothing is checked. */
    private static final Duration QUIET = Duration.ofMillis(700);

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

    private final List<MvcResult> streams = new ArrayList<>();
    private MockMvc mvc;
    private JournalFixture fixture;
    private List<UUID> students;
    private JournalColumn second;

    @BeforeEach
    void gradebook() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        students = fixture.students(2, fixture.semester.getStartsOn());
        second = fixture.lesson(JournalFixture.TODAY, 2, 0, fixture.owner, null);
        // заміна веде пару 1 цього журналу, тож теж його читає
        fixture.lesson(JournalFixture.TODAY, 1, 0, fixture.substitute, Ids.newId());
    }

    @AfterEach
    void cleanUp() {
        streams.forEach(stream -> stream.getRequest().getAsyncContext().complete());
        streams.clear();
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void aWriteReachesTheOtherReadersAndTheAuthorsOtherTabButNoUnrelatedTeacher() throws Exception {
        MvcResult authorsOtherTab = open(fixture.ownerJwt());
        MvcResult substitute = open(fixture.substituteJwt());
        MvcResult curator = open(fixture.curatorJwt());
        MvcResult stranger = open(fixture.strangerJwt());
        long before = fixture.revision();

        write(fixture.ownerJwt(), false, null).andExpect(status().isOk());

        String expected = "data: {\"gradebookId\":\"%s\",\"revision\":%d}".formatted(fixture.gradebookId,
                before + 1);
        await().atMost(WAIT).untilAsserted(() -> {
            assertThat(content(substitute)).contains("event:journal.changed", expected);
            assertThat(content(curator)).contains("event:journal.changed", expected);
            assertThat(content(authorsOtherTab)).contains("event:journal.changed", expected);
        });
        assertThat(content(stranger)).doesNotContain("journal.changed");
        List<String> names = jdbc.queryForList("SELECT last_name FROM student WHERE id IN (?, ?)", String.class,
                students.get(0), students.get(1));
        assertThat(names).hasSize(2);
        for (MvcResult stream : List.of(substitute, curator, authorsOtherTab)) {
            String body = content(stream);
            assertThat(body).doesNotContain(names.get(0)).doesNotContain(names.get(1))
                    .doesNotContain(students.get(0).toString()).doesNotContain("markCode");
        }
    }

    @Test
    void aRejectedAtomicWriteAnnouncesNothing() throws Exception {
        MvcResult curator = open(fixture.curatorJwt());

        // атомарна вставка зі застарілою версією: нічого не збережено, тож і сповіщати нема про що
        write(fixture.ownerJwt(), true, 5L).andExpect(status().isUnprocessableContent());

        Thread.sleep(QUIET.toMillis());
        assertThat(content(curator)).doesNotContain("journal.changed");
        assertThat(fixture.entries()).isZero();
    }

    private ResultActions write(JwtRequestPostProcessor jwt, boolean atomic,
                                Long baseVersion) throws Exception {
        String op = """
                {"opId":"%s","columnId":"%s","studentId":"%s",%s"markCode":"н"}""".formatted(Ids.newId(),
                second.getId(), students.get(0), baseVersion == null ? "" : "\"baseVersion\":%d,".formatted(
                        baseVersion));
        return mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", fixture.gradebookId)
                .with(jwt).contentType(MediaType.APPLICATION_JSON)
                .content("{\"atomic\":%s,\"source\":\"PHONE\",\"ops\":[%s]}".formatted(atomic, op)));
    }

    private MvcResult open(JwtRequestPostProcessor token) throws Exception {
        MvcResult stream = mvc.perform(get("/api/events/stream").with(token).accept(MediaType.TEXT_EVENT_STREAM))
                .andExpect(request().asyncStarted())
                .andReturn();
        streams.add(stream);
        return stream;
    }

    private static String content(MvcResult stream) throws Exception {
        return stream.getResponse().getContentAsString(StandardCharsets.UTF_8);
    }
}
