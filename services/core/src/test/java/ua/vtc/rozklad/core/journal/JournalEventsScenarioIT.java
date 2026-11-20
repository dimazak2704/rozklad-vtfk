package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;

import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.ApplicationListener;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.modulith.test.EnableScenarios;
import org.springframework.modulith.test.Scenario;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.event.TransactionPhase;
import org.springframework.transaction.event.TransactionalApplicationListener;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.journal.internal.ColumnSync;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The journal's in-process events (ROADMAP §5.9): one batch is one {@link JournalEntriesChanged} that listeners get
 * after the commit, a rejected or unchanged batch publishes nothing they see, restores, own columns and student
 * labels publish with their source, and the column sync and dictionary edits publish {@link JournalStructureChanged}.
 */
@CoreIntegrationTest
@EnableScenarios
class JournalEventsScenarioIT {

    private static final LocalDate THURSDAY = LocalDate.of(2026, 11, 19);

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
    private ColumnSync columnSync;

    private MockMvc mvc;
    private JournalFixture fixture;
    private List<UUID> students;
    private JournalColumn first;
    private JournalColumn second;
    private final List<JournalEntriesChanged> committedEntries = new CopyOnWriteArrayList<>();
    private final List<JournalStructureChanged> committedStructure = new CopyOnWriteArrayList<>();
    private final List<ApplicationListener<?>> listeners = new CopyOnWriteArrayList<>();

    @BeforeEach
    void gradebook() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        students = fixture.students(3, fixture.semester.getStartsOn());
        first = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
        second = fixture.lesson(THURSDAY, 2, 0, fixture.owner, null);
        // what an @ApplicationModuleListener sees: only events of committed transactions
        listen(TransactionalApplicationListener.forPayload(TransactionPhase.AFTER_COMMIT, (Object payload) -> {
            if (payload instanceof JournalEntriesChanged entries) {
                committedEntries.add(entries);
            } else if (payload instanceof JournalStructureChanged structure) {
                committedStructure.add(structure);
            }
        }));
    }

    @AfterEach
    void cleanUp() {
        ConfigurableApplicationContext configurable = (ConfigurableApplicationContext) context;
        listeners.forEach(configurable::removeApplicationListener);
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void oneBatchIsOneEventAfterTheCommit(Scenario scenario) {
        scenario.stimulate(() -> perform(batch(fixture.ownerJwt(), false, "GRID",
                        op(first, 0, "\"grade\":5"), op(first, 1, "\"markCode\":\"н\""), op(second, 2, "\"grade\":4"))))
                .andWaitForEventOfType(JournalEntriesChanged.class)
                .matching(event -> event.gradebookId().equals(fixture.gradebookId))
                .toArriveAndVerify(event -> {
                    assertThat(event.groupId()).isEqualTo(fixture.group.getId());
                    assertThat(event.revision()).isEqualTo(fixture.revision());
                    assertThat(event.columnIds()).containsExactlyElementsOf(sorted(first.getId(), second.getId()));
                    assertThat(event.studentIds()).containsExactlyElementsOf(sorted(students.toArray(UUID[]::new)));
                    assertThat(event.source()).isEqualTo(JournalChangeSource.GRID);
                    assertThat(event.occurredAt()).isEqualTo(JournalFixture.NOW);
                    assertThat(event.actorAccountId()).isEqualTo(TestJwts.KRENTSIN_ID);
                });

        assertThat(committedEntries).hasSize(1);
        assertThat(committedEntries.getFirst().revision()).isEqualTo(fixture.revision());
    }

    @Test
    void aRejectedOrUnchangedBatchPublishesNothingListenersSee() throws Exception {
        batch(fixture.ownerJwt(), true, "PASTE", op(first, 0, "\"grade\":5"), op(first, 1, "\"grade\":13"))
                .andExpect(status().isUnprocessableContent());
        assertThat(committedEntries).isEmpty();

        batch(fixture.ownerJwt(), false, "PHONE", op(first, 0, "\"grade\":5")).andExpect(status().isOk());
        assertThat(committedEntries).singleElement().extracting(JournalEntriesChanged::source)
                .isEqualTo(JournalChangeSource.PHONE);
        committedEntries.clear();

        batch(fixture.ownerJwt(), false, "GRID", op(first, 0, "\"grade\":5")).andExpect(status().isOk());
        batch(fixture.ownerJwt(), false, "GRID", op(first, 0, "\"grade\":7,\"baseVersion\":42"))
                .andExpect(status().isOk());
        assertThat(committedEntries).as("unchanged value and a conflict change nothing").isEmpty();
    }

    @Test
    void aRestoreIsAnEventOfItsOwnSource() throws Exception {
        batch(fixture.ownerJwt(), false, "GRID", op(first, 0, "\"grade\":5")).andExpect(status().isOk());
        UUID audit = jdbc.queryForObject("SELECT id FROM journal_entry_audit WHERE gradebook_id = ?", UUID.class,
                fixture.gradebookId);
        committedEntries.clear();

        mvc.perform(post("/api/me/journal/gradebooks/{id}/history/{audit}/restore", fixture.gradebookId, audit)
                        .with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isOk());

        assertThat(committedEntries).singleElement().satisfies(event -> {
            assertThat(event.source()).isEqualTo(JournalChangeSource.RESTORE);
            assertThat(event.columnIds()).containsExactly(first.getId());
            assertThat(event.studentIds()).containsExactly(students.getFirst());
        });
    }

    @Test
    void ownColumnsAndStudentLabelsPublishWithTheirSource() throws Exception {
        UUID column = id(mvc.perform(post("/api/me/journal/gradebooks/{id}/columns", fixture.gradebookId)
                        .with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"MODULE\",\"title\":\"Модуль 1\",\"date\":\"2026-11-19\"}"))
                .andExpect(status().isCreated()).andReturn());
        assertThat(committedEntries).singleElement().satisfies(event -> {
            assertThat(event.source()).isEqualTo(JournalChangeSource.COLUMN);
            assertThat(event.columnIds()).containsExactly(column);
            assertThat(event.studentIds()).isEmpty();
        });
        batch(fixture.ownerJwt(), false, "GRID", "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",\"grade\":4}"
                .formatted(UUID.randomUUID(), column, students.get(1))).andExpect(status().isOk());
        committedEntries.clear();

        mvc.perform(delete("/api/me/journal/gradebooks/{id}/columns/{column}", fixture.gradebookId, column)
                        .param("version", "0").param("withEntries", "true").with(fixture.ownerJwt()))
                .andExpect(status().isNoContent());
        assertThat(committedEntries).singleElement().satisfies(event -> {
            assertThat(event.source()).isEqualTo(JournalChangeSource.COLUMN);
            assertThat(event.studentIds()).containsExactly(students.get(1));
        });
        committedEntries.clear();

        UUID label = id(mvc.perform(post("/api/me/journal/labels").with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"target\":\"STUDENT\",\"name\":\"Індивідуальний план\",\"meaning\":\"Навчається за ІП\"}"))
                .andExpect(status().isCreated()).andReturn());
        assertThat(committedStructure).as("a new label is used nowhere yet").isEmpty();
        mvc.perform(post("/api/me/journal/gradebooks/{id}/student-labels", fixture.gradebookId)
                        .with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"studentId\":\"%s\",\"labelId\":\"%s\"}".formatted(students.get(2), label)))
                .andExpect(status().isCreated());
        assertThat(committedEntries).singleElement().satisfies(event -> {
            assertThat(event.source()).isEqualTo(JournalChangeSource.STUDENT_LABEL);
            assertThat(event.columnIds()).isEmpty();
            assertThat(event.studentIds()).containsExactly(students.get(2));
        });

        mvc.perform(put("/api/me/journal/labels/{id}", label).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"target\":\"STUDENT\",\"name\":\"ІП\",\"meaning\":\"Навчається за ІП\",\"version\":0}"))
                .andExpect(status().isOk());
        assertThat(committedStructure).singleElement().satisfies(event -> {
            assertThat(event.reason()).isEqualTo(JournalStructureChanged.Reason.LABEL_EDITED);
            assertThat(event.gradebookIds()).containsExactly(fixture.gradebookId);
        });
    }

    @Test
    void editingAMarkInUseChangesTheGradebooksThatUseIt() throws Exception {
        UUID unused = id(mvc.perform(post("/api/me/journal/marks").with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"зв\",\"meaning\":\"Звільнений\"}"))
                .andExpect(status().isCreated()).andReturn());
        UUID used = id(mvc.perform(post("/api/me/journal/marks").with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"нг\",\"meaning\":\"Пропуск години\",\"absence\":true,\"absenceHours\":1}"))
                .andExpect(status().isCreated()).andReturn());
        batch(fixture.ownerJwt(), false, "GRID", op(first, 0, "\"markCode\":\"нг\"")).andExpect(status().isOk());

        mvc.perform(put("/api/me/journal/marks/{id}", unused).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"зв\",\"meaning\":\"Звільнений від заняття\",\"version\":0}"))
                .andExpect(status().isOk());
        assertThat(committedStructure).isEmpty();

        mvc.perform(put("/api/me/journal/marks/{id}", used).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"нг\",\"meaning\":\"Пропуск пари\",\"absence\":true,\"version\":0}"))
                .andExpect(status().isOk());
        assertThat(committedStructure).singleElement().satisfies(event -> {
            assertThat(event.reason()).isEqualTo(JournalStructureChanged.Reason.MARK_EDITED);
            assertThat(event.gradebookIds()).containsExactly(fixture.gradebookId);
        });
    }

    @Test
    void theColumnSyncPublishesTheGradebooksItChanged() throws Exception {
        batch(fixture.ownerJwt(), false, "GRID", op(first, 0, "\"grade\":5")).andExpect(status().isOk());

        // no lessons in the timetable: the column with a cell is orphaned, the empty one deleted
        transaction.executeWithoutResult(status -> columnSync.sync(fixture.semester.getId(), fixture.group.getId(),
                fixture.semester.getStartsOn(), fixture.semester.getEndsOn(), List.of()));

        assertThat(committedStructure).singleElement().satisfies(event -> {
            assertThat(event.reason()).isEqualTo(JournalStructureChanged.Reason.COLUMN_SYNC);
            assertThat(event.gradebookIds()).containsExactly(fixture.gradebookId);
        });
        committedStructure.clear();

        transaction.executeWithoutResult(status -> columnSync.sync(fixture.semester.getId(), fixture.group.getId(),
                fixture.semester.getStartsOn(), fixture.semester.getEndsOn(), List.of()));
        assertThat(committedStructure).as("a repeated sync changes nothing").isEmpty();
    }

    private void listen(ApplicationListener<?> listener) {
        listeners.add(listener);
        ((ConfigurableApplicationContext) context).addApplicationListener(listener);
    }

    private static List<UUID> sorted(UUID... ids) {
        return java.util.Arrays.stream(ids).sorted().toList();
    }

    private static void perform(ResultActions actions) {
        try {
            actions.andExpect(status().isOk());
        } catch (Exception failure) {
            throw new IllegalStateException(failure);
        }
    }

    private String op(JournalColumn column, int student, String fields) {
        return "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",%s}".formatted(UUID.randomUUID(),
                column.getId(), students.get(student), fields);
    }

    private ResultActions batch(JwtRequestPostProcessor jwt, boolean atomic, String source, String... ops) {
        try {
            return mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", fixture.gradebookId).with(jwt)
                    .contentType(MediaType.APPLICATION_JSON)
                    .content("{\"atomic\":%s,\"source\":\"%s\",\"ops\":[%s]}".formatted(atomic, source,
                            String.join(",", ops))));
        } catch (Exception failure) {
            throw new IllegalStateException(failure);
        }
    }
}
