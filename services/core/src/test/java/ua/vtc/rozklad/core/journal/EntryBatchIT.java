package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.journal.internal.ColumnSync;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.Lesson;

/**
 * Cell batches on PostgreSQL (design §5, §11.4, §11.8, §11.9): every applied op leaves one audit row, an atomic
 * batch with a bad op saves nothing, a repeated {@code opId} is DUPLICATE and writes nothing, a stale
 * {@code baseVersion} is CONFLICT with the current cell, and each rule rejects its op with its code. A column whose
 * pair is gone keeps its cells (orphaned) now that cells exist.
 */
@CoreIntegrationTest
class EntryBatchIT {

    private static final UUID ABSENT = UUID.fromString("b1000000-0000-4000-8000-000000000001");
    private static final UUID LATE = UUID.fromString("b1000000-0000-4000-8000-000000000002");
    private static final LocalDate THURSDAY = LocalDate.of(2026, 11, 19);
    private static final LocalDate WEDNESDAY = LocalDate.of(2026, 11, 18);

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
    private JournalColumn thursday;

    @BeforeEach
    void gradebook() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        students = fixture.students(3, fixture.semester.getStartsOn());
        thursday = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void everyAppliedOpIsAuditedAndTheRevisionGrowsOnce() throws Exception {
        long revision = fixture.revision();

        batch(fixture.ownerJwt(), false, "GRID", op(thursday, 0, "\"grade\":5"),
                op(thursday, 1, "\"markCode\":\"Н\""), op(thursday, 2, "\"grade\":7,\"markCode\":\"в\""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.revision").value(revision + 1))
                .andExpect(jsonPath("$.results", hasSize(3)))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].entry.grade").value(5))
                .andExpect(jsonPath("$.results[0].entry.version").value(0))
                .andExpect(jsonPath("$.results[0].entry.updatedBy").value("Кренцін М.Д."))
                .andExpect(jsonPath("$.results[1].entry.markId").value(ABSENT.toString()))
                .andExpect(jsonPath("$.results[1].entry.grade").value(nullValue()))
                .andExpect(jsonPath("$.results[2].entry.grade").value(7))
                .andExpect(jsonPath("$.results[2].entry.markId").value(LATE.toString()));

        assertThat(fixture.entries()).isEqualTo(3);
        assertThat(fixture.auditRows()).isEqualTo(3);
        assertThat(fixture.revision()).isEqualTo(revision + 1);
        assertThat(jdbc.queryForList("""
                SELECT op || ':' || source || ':' || (after ->> 'markCode') FROM journal_entry_audit
                WHERE gradebook_id = ? AND student_id = ?""", String.class, fixture.gradebookId, students.get(1)))
                .containsExactly("CREATE:GRID:н");
    }

    @Test
    void aBatchStoresOneContractEventForNotificationAndARejectedOneNone() throws Exception {
        batch(fixture.ownerJwt(), true, "PASTE", op(thursday, 0, "\"grade\":5"), op(thursday, 1, "\"grade\":13"))
                .andExpect(status().isUnprocessableContent());
        assertThat(contractEvents()).isEmpty();

        batch(fixture.ownerJwt(), false, "GRID", op(thursday, 0, "\"grade\":5"), op(thursday, 1, "\"markCode\":\"Н\""))
                .andExpect(status().isOk());

        // одна подія на пакет, лише ідентифікатори (DEC-09): без значень оцінок
        assertThat(contractEvents()).singleElement().satisfies(event -> assertThat(event)
                .contains(students.get(0).toString(), students.get(1).toString(), thursday.getId().toString())
                .doesNotContain("\"grade\""));
    }

    private List<String> contractEvents() {
        return jdbc.queryForList("""
                SELECT serialized_event FROM event_publication
                WHERE event_type = 'ua.vtc.rozklad.contracts.events.JournalEntriesChanged'
                  AND serialized_event LIKE ?""", String.class, "%" + fixture.gradebookId + "%");
    }

    @Test
    void anAtomicBatchWithOneBadOpSavesNothing() throws Exception {
        long revision = fixture.revision();

        batch(fixture.ownerJwt(), true, "PASTE", op(thursday, 0, "\"grade\":5"), op(thursday, 1, "\"grade\":13"))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("GRADEBOOK_BATCH_REJECTED"))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[1].status").value("REJECTED"))
                .andExpect(jsonPath("$.results[1].problem.code").value("GRADE_OUT_OF_SCALE"))
                .andExpect(jsonPath("$.results[1].problem.detail").value("Оцінка — ціле число від 1 до 12."));

        assertThat(fixture.entries()).isZero();
        assertThat(fixture.auditRows()).isZero();
        assertThat(fixture.revision()).isEqualTo(revision);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_client_op", Long.class)).isZero();
    }

    @Test
    void aRepeatedOpIdIsDuplicateAndWritesNothing() throws Exception {
        String once = "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",\"grade\":9}"
                .formatted(UUID.randomUUID(), thursday.getId(), students.get(0));
        batch(fixture.ownerJwt(), false, "OFFLINE_SYNC", once, once)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[1].status").value("DUPLICATE"))
                .andExpect(jsonPath("$.results[1].entry.grade").value(9));
        long revision = fixture.revision();

        // офлайн-черга надіслала ту саму дію ще раз (відповідь загубилася)
        batch(fixture.ownerJwt(), false, "OFFLINE_SYNC", once)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.revision").value(revision))
                .andExpect(jsonPath("$.results[0].status").value("DUPLICATE"))
                .andExpect(jsonPath("$.results[0].entry.grade").value(9));

        assertThat(fixture.auditRows()).isEqualTo(1);
        assertThat(fixture.revision()).isEqualTo(revision);
        // той самий opId від іншого облікового запису — інша дія
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_client_op WHERE account_id = ?", Long.class,
                fixture.owner.getAccountId())).isEqualTo(1);
    }

    @Test
    void aStaleBaseVersionIsAConflictWithTheCurrentCell() throws Exception {
        batch(fixture.ownerJwt(), false, "GRID", op(thursday, 0, "\"grade\":5,\"baseVersion\":null"))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"));
        batch(fixture.ownerJwt(), false, "GRID", op(thursday, 0, "\"comment\":\"Доповідь\",\"baseVersion\":0"))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].entry.grade").value(5))
                .andExpect(jsonPath("$.results[0].entry.comment").value("Доповідь"))
                .andExpect(jsonPath("$.results[0].entry.version").value(1));

        batch(fixture.ownerJwt(), false, "PHONE", op(thursday, 0, "\"grade\":4,\"baseVersion\":0"),
                op(thursday, 1, "\"grade\":4,\"baseVersion\":3"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].status").value("CONFLICT"))
                .andExpect(jsonPath("$.results[0].problem.code").value("ENTRY_CHANGED"))
                .andExpect(jsonPath("$.results[0].current.grade").value(5))
                .andExpect(jsonPath("$.results[0].current.version").value(1))
                .andExpect(jsonPath("$.results[1].status").value("CONFLICT"))
                .andExpect(jsonPath("$.results[1].current").value(nullValue()));

        assertThat(jdbc.queryForObject("SELECT grade FROM journal_entry WHERE student_id = ?", Integer.class,
                students.get(0))).isEqualTo(5);
        assertThat(fixture.auditRows()).isEqualTo(2);
    }

    @Test
    void eachRuleRejectsItsOp() throws Exception {
        JournalColumn future = fixture.lesson(LocalDate.of(2026, 11, 23), 1, 0, fixture.owner, null);
        JournalColumn laterToday = fixture.lesson(JournalFixture.TODAY, 3, 0, fixture.owner, null);
        JournalColumn startedToday = fixture.lesson(JournalFixture.TODAY, 1, 0, fixture.owner, null);
        JournalColumn firstSubgroup = fixture.lesson(WEDNESDAY, 2, 1, fixture.owner, null);
        fixture.subgroup(students.get(0), 1);
        fixture.subgroup(students.get(1), 2);
        UUID newcomer = fixture.students(1, JournalFixture.TODAY).getFirst();

        batch(fixture.ownerJwt(), false, "GRID",
                op(future, 0, "\"grade\":5"),
                op(laterToday, 0, "\"grade\":5"),
                op(startedToday, 0, "\"grade\":5"),
                op(thursday, 0, "\"markCode\":\"зк\""),
                op(firstSubgroup, 0, "\"grade\":8"),
                op(firstSubgroup, 1, "\"grade\":8"),
                "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",\"grade\":5}"
                        .formatted(UUID.randomUUID(), thursday.getId(), newcomer),
                "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",\"grade\":5}"
                        .formatted(UUID.randomUUID(), UUID.randomUUID(), students.get(0)),
                op(thursday, 2, "\"overrideReason\":\"Так вирішено\""),
                op(thursday, 2, "\"labelId\":\"%s\"".formatted(UUID.randomUUID())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].problem.code").value("PAIR_NOT_STARTED"))
                .andExpect(jsonPath("$.results[1].problem.code").value("PAIR_NOT_STARTED"))
                .andExpect(jsonPath("$.results[2].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[3].problem.code").value("MARK_UNKNOWN"))
                .andExpect(jsonPath("$.results[3].problem.detail").value("Позначки «зк» немає в довіднику."))
                .andExpect(jsonPath("$.results[4].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[5].problem.code").value("STUDENT_NOT_IN_GRADEBOOK"))
                .andExpect(jsonPath("$.results[5].problem.detail")
                        .value("Студент не в 1 підгрупі на дату цього стовпця."))
                .andExpect(jsonPath("$.results[6].problem.code").value("STUDENT_NOT_IN_GRADEBOOK"))
                .andExpect(jsonPath("$.results[7].problem.code").value("COLUMN_NOT_FOUND"))
                .andExpect(jsonPath("$.results[8].problem.code").value("OVERRIDE_NOT_ALLOWED"))
                .andExpect(jsonPath("$.results[9].problem.code").value("LABEL_UNKNOWN"));

        assertThat(fixture.entries()).isEqualTo(2);
        assertThat(fixture.auditRows()).isEqualTo(2);
    }

    @Test
    void clearingDeletesTheCellAndTheHistoryRestoresIt() throws Exception {
        batch(fixture.ownerJwt(), false, "GRID", op(thursday, 0, "\"grade\":5"));
        batch(fixture.ownerJwt(), false, "GRID", op(thursday, 0, "\"clear\":true"))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].entry").value(nullValue()));
        assertThat(fixture.entries()).isZero();

        String history = ApiTestSupport.body(mvc.perform(get("/api/me/journal/gradebooks/{id}/history",
                        fixture.gradebookId).param("columnId", thursday.getId().toString())
                        .param("studentId", students.get(0).toString()).with(fixture.ownerJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(2))
                .andExpect(jsonPath("$.items[0].op").value("DELETE"))
                .andExpect(jsonPath("$.items[0].before.grade").value(5))
                .andExpect(jsonPath("$.items[0].after").value(nullValue()))
                .andExpect(jsonPath("$.items[0].actor").value("Кренцін М.Д."))
                .andExpect(jsonPath("$.items[1].op").value("CREATE"))
                .andReturn());
        String deletion = com.jayway.jsonpath.JsonPath.read(history, "$.items[0].id");

        mvc.perform(post("/api/me/journal/gradebooks/{id}/history/{audit}/restore", fixture.gradebookId, deletion)
                        .with(fixture.ownerJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("APPLIED"))
                .andExpect(jsonPath("$.entry.grade").value(5));
        assertThat(fixture.entries()).isEqualTo(1);
        assertThat(fixture.auditRows()).isEqualTo(3);
    }

    /**
     * A cell may hold a mark the writer does not see: another owner's personal mark (two owners of one gradebook,
     * §11.2) or any teacher's mark for ADMIN. Changing the grade or the comment keeps the mark, the audit keeps its
     * code, and sending the same code back (an unchanged re-entry) keeps it too.
     */
    @Test
    void aCoOwnerAndAdminEditACellHoldingAnotherTeachersMark() throws Exception {
        fixture.lesson(WEDNESDAY, 1, 0, fixture.scheduled, null);
        mvc.perform(post("/api/me/journal/marks").with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"зк\",\"meaning\":\"Зараховано\"}"))
                .andExpect(status().isCreated());
        batch(fixture.ownerJwt(), false, "GRID", op(thursday, 0, "\"grade\":5,\"markCode\":\"зк\""))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"));

        batch(fixture.scheduledJwt(), false, "GRID", op(thursday, 0, "\"grade\":7"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].entry.grade").value(7))
                .andExpect(jsonPath("$.results[0].entry.updatedBy").value("Прокопчук О.В."));
        batch(fixture.scheduledJwt(), false, "GRID", op(thursday, 0, "\"grade\":8,\"markCode\":\"ЗК\""))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].entry.grade").value(8));
        batch(fixture.scheduledJwt(), false, "GRID", op(thursday, 1, "\"markCode\":\"зк\""))
                .andExpect(jsonPath("$.results[0].problem.code").value("MARK_UNKNOWN"));
        mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", fixture.gradebookId)
                        .with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":false,\"source\":\"GRID\",\"reason\":\"Службова записка\",\"ops\":[%s]}"
                                .formatted(op(thursday, 0, "\"comment\":\"Перевірено\""))))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].entry.comment").value("Перевірено"));

        assertThat(jdbc.queryForObject("""
                SELECT m.code FROM journal_entry e JOIN journal_mark m ON m.id = e.mark_id
                WHERE e.student_id = ?""", String.class, students.get(0))).isEqualTo("зк");
        assertThat(jdbc.queryForList("""
                SELECT actor || ':' || (before ->> 'markCode') || ':' || (after ->> 'markCode')
                FROM journal_entry_audit WHERE gradebook_id = ? AND student_id = ? AND op = 'UPDATE'
                ORDER BY at, id""", String.class, fixture.gradebookId, students.get(0)))
                .containsExactlyInAnyOrder("Прокопчук О.В.:зк:зк", "Прокопчук О.В.:зк:зк", "Адміністратор:зк:зк");
    }

    /** Only cells make a column «has data» (§11.3): a gone pair keeps a column with cells, drops an empty one. */
    @Test
    void aGonePairKeepsItsColumnWhenItHoldsCells() throws Exception {
        Lesson graded = fixture.schedule.lesson(fixture.semester, WEDNESDAY, 3, fixture.group, 0, fixture.stp,
                fixture.owner, null);
        Lesson empty = fixture.schedule.lesson(fixture.semester, WEDNESDAY, 4, fixture.group, 0, fixture.stp,
                fixture.owner, null);
        columnSync.sync(fixture.semester.getId(), fixture.group.getId(), WEDNESDAY, WEDNESDAY, Set.of());
        UUID gradedColumn = columnAt(3);
        batch(fixture.ownerJwt(), false, "GRID", "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",\"grade\":10}"
                .formatted(UUID.randomUUID(), gradedColumn, students.get(0)))
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"));

        jdbc.update("DELETE FROM lesson WHERE id IN (?, ?)", graded.getId(), empty.getId());
        columnSync.sync(fixture.semester.getId(), fixture.group.getId(), WEDNESDAY, WEDNESDAY, Set.of());

        assertThat(jdbc.queryForObject("SELECT state FROM journal_column WHERE id = ?", String.class, gradedColumn))
                .isEqualTo("ORPHANED");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_column WHERE slot_date = ? AND slot_pair = 4",
                Long.class, WEDNESDAY)).isZero();
        batch(fixture.ownerJwt(), false, "GRID", "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",\"grade\":11}"
                .formatted(UUID.randomUUID(), gradedColumn, students.get(1)))
                .andExpect(jsonPath("$.results[0].problem.code").value("COLUMN_ORPHANED"));
    }

    private UUID columnAt(int pair) {
        return jdbc.queryForObject("SELECT id FROM journal_column WHERE slot_date = ? AND slot_pair = ?", UUID.class,
                WEDNESDAY, pair);
    }

    private String op(JournalColumn column, int student, String fields) {
        return "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",%s}".formatted(UUID.randomUUID(),
                column.getId(), students.get(student), fields);
    }

    private ResultActions batch(JwtRequestPostProcessor jwt, boolean atomic, String source, String... ops)
            throws Exception {
        return mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", fixture.gradebookId).with(jwt)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"atomic\":%s,\"source\":\"%s\",\"ops\":[%s]}".formatted(atomic, source,
                        String.join(",", ops))));
    }
}
