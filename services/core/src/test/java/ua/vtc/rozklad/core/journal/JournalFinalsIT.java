package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.orm.ObjectOptimisticLockingFailureException;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.context.event.ApplicationEvents;
import org.springframework.test.context.event.RecordApplicationEvents;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.journal.internal.GradebookService;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * Semester finals on PostgreSQL (lane 3-1a, J-03, J-04, J-13): the system columns a sync makes, the finals in the
 * gradebook read and its statement budget, the closing checklist (blocker, confirmation, dry run, stale version),
 * the lock while closed (409 {@code FINALS_LOCKED} on cells, columns and the formula), the admin's audited reopen
 * (If-Match, reason), debts opened by a close and liquidated by a retake, the formula's optimistic lock (gradebook
 * and college) and the batch's warnings. The gradebook is 4КІ1 × СТП on the 12-point scale with an exam in the load
 * and no КП, so the semester part is the average of the grades (the fallback).
 */
@CoreIntegrationTest
@RecordApplicationEvents
class JournalFinalsIT {

    /** The gradebook read's budget (GradebookReadIT): the finals add one statement. */
    private static final long READ_BUDGET = 12;
    private static final String BASE = "/api/me/journal/gradebooks/{id}";
    private static final String BATCH = BASE + "/entries/batch";
    private static final String FINALS = BASE + "/finals";
    private static final String CLOSE = BASE + "/close";
    private static final String FORMULA = BASE + "/final-formula";
    private static final String COLLEGE_FORMULA = "/api/admin/journal/final-formula";
    private static final String REOPEN = "/api/admin/journal/gradebooks/{id}/reopen";
    private static final String RETAKE = BASE + "/debts/{debtId}/retake";
    private static final LocalDate MODULE_DATE = LocalDate.of(2026, 10, 5);

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private EntityManagerFactory entityManagerFactory;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    @Autowired
    private GradebookService gradebookService;

    @Autowired
    private JournalDebts journalDebts;

    @Autowired
    private JournalFinals journalFinals;

    @Autowired
    private JsonMapper json;

    @Autowired
    private ApplicationEvents events;

    private MockMvc mvc;
    private JournalFixture fixture;
    private List<UUID> students;
    private UUID module;
    private UUID exam;
    private UUID semesterFinal;

    @BeforeEach
    void gradebook() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        jdbc.update("UPDATE load_item SET control_form = 'EXAM' WHERE group_id = ?", fixture.group.getId());
        students = fixture.students(3, fixture.semester.getStartsOn());
        gradebookService.resync(fixture.gradebookId);
        exam = column(ColumnKind.EXAM);
        semesterFinal = column(ColumnKind.SEMESTER_FINAL);
        module = ownColumn("Модуль 1", MODULE_DATE);
        grade(module, students.get(0), 10);
        grade(module, students.get(1), 2);
        grade(module, students.get(2), 6);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        jdbc.execute("TRUNCATE journal_debt, gradebook_close_log, final_formula");
        jdbc.update("""
                UPDATE journal_final_setting SET preset = 'KP_AVERAGE', kp_weights = '[]', exam_weight = 0.5,
                    rounding = 'HALF_UP', updated_by = NULL""");
        fixture.cleanUp();
    }

    @Test
    void theSyncMakesTheSystemColumnsAndTheReadCarriesTheFinals() throws Exception {
        assertThat(jdbc.queryForMap("""
                SELECT title, short_title, position, anchor_date, counts_in_average FROM journal_column WHERE id = ?""",
                semesterFinal)).containsAllEntriesOf(Map.of("title", "Підсумкова", "short_title", "Підс.",
                "position", 990, "anchor_date", java.sql.Date.valueOf(fixture.semester.getEndsOn()),
                "counts_in_average", false));
        long revision = fixture.revision();
        gradebookService.resync(fixture.gradebookId);
        assertThat(fixture.revision()).as("a second sync changes nothing").isEqualTo(revision);

        grade(exam, students.get(0), 9);
        read(fixture.ownerJwt())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.finalsState.control").value("EXAM"))
                .andExpect(jsonPath("$.finalsState.finalColumnId").value(semesterFinal.toString()))
                .andExpect(jsonPath("$.finalsState.examColumnId").value(exam.toString()))
                .andExpect(jsonPath("$.finalsState.closed").value(false))
                .andExpect(jsonPath("$.finalsState.formula.scope").value("COLLEGE"))
                .andExpect(jsonPath("$.finals", hasSize(3)))
                .andExpect(jsonPath(finalOf(0, "value")).value(contains(10)))
                .andExpect(jsonPath(finalOf(0, "status")).value(contains("COMPUTED")))
                .andExpect(jsonPath(finalOf(0, "fallback")).value(contains(true)))
                .andExpect(jsonPath(finalOf(0, "explanation"))
                        .value(contains("Середній бал 10 ×0,5 + Іспит 9 ×0,5 = 9,5 → 10")))
                .andExpect(jsonPath(finalOf(1, "status")).value(contains("INCOMPLETE")))
                .andExpect(jsonPath("$.columns[?(@.id == '%s')].kind".formatted(semesterFinal))
                        .value(contains("SEMESTER_FINAL")));

        mvc.perform(get(FINALS, fixture.gradebookId).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.students", hasSize(3)))
                .andExpect(jsonPath("$.state.control").value("EXAM"));
        mvc.perform(get(FINALS, fixture.gradebookId).with(fixture.strangerJwt()))
                .andExpect(status().isForbidden());
        assertThat(journalFinals.finalsOf(fixture.group.getId(), fixture.semester.getId()))
                .filteredOn(value -> value.studentId().equals(students.get(0)))
                .singleElement()
                .satisfies(value -> {
                    assertThat(value.value()).isEqualByComparingTo("10");
                    assertThat(value.control()).isEqualTo(JournalFinals.Control.EXAM);
                    assertThat(value.passed()).isTrue();
                });
    }

    @Test
    void theFinalColumnTakesAHandSetGradeOnlyWithAReasonAndOnlyTheNotCertifiedMark() throws Exception {
        String op = "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\"%s}";
        batch(fixture.ownerJwt(), op.formatted(UUID.randomUUID(), semesterFinal, students.get(1), ",\"grade\":8"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].problem.code").value("FINAL_OVERRIDE_REASON_REQUIRED"));
        batch(fixture.ownerJwt(), op.formatted(UUID.randomUUID(), semesterFinal, students.get(1),
                ",\"markCode\":\"н\""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].problem.code").value("FINAL_MARK_NOT_ALLOWED"));
        batch(fixture.ownerJwt(), op.formatted(UUID.randomUUID(), semesterFinal, students.get(1),
                ",\"grade\":8,\"overrideReason\":\"Захистив курсову\""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"));
        batch(fixture.ownerJwt(), op.formatted(UUID.randomUUID(), semesterFinal, students.get(2),
                ",\"markCode\":\"на\""))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"));

        read(fixture.ownerJwt())
                .andExpect(jsonPath(finalOf(1, "status")).value(contains("OVERRIDDEN")))
                .andExpect(jsonPath(finalOf(1, "value")).value(contains(8)))
                .andExpect(jsonPath(finalOf(1, "reason")).value(contains("Захистив курсову")))
                .andExpect(jsonPath(finalOf(2, "status")).value(contains("NOT_CERTIFIED")))
                .andExpect(jsonPath(finalOf(2, "display")).value(contains("на")));
    }

    @Test
    void closingChecksLocksAndOpensTheDebts() throws Exception {
        long version = version();
        close(fixture.ownerJwt(), "{\"version\":%d,\"dryRun\":true}".formatted(version))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.closed").value(false))
                .andExpect(jsonPath("$.checklist[0].code").value("FINALS_MISSING"))
                .andExpect(jsonPath("$.checklist[0].severity").value("BLOCKER"))
                .andExpect(jsonPath("$.checklist[0].count").value(3));
        close(fixture.ownerJwt(), "{\"version\":%d}".formatted(version))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("FINALS_CLOSE_BLOCKED"))
                .andExpect(jsonPath("$.checklist[0].code").value("FINALS_MISSING"));

        grade(exam, students.get(0), 9);
        grade(exam, students.get(1), 2);
        grade(exam, students.get(2), 6);
        close(fixture.ownerJwt(), "{\"version\":%d}".formatted(version))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("FINALS_CLOSE_NEEDS_CONFIRMATION"))
                .andExpect(jsonPath("$.checklist[*].code").value(contains("DEBTS")))
                .andExpect(jsonPath("$.checklist[0].studentIds").value(contains(students.get(1).toString())));
        close(fixture.ownerJwt(), "{\"version\":%d,\"confirmWarnings\":true}".formatted(version + 1))
                .andExpect(status().isConflict());
        assertThat(closedAt()).as("nothing was written").isNull();

        long revision = fixture.revision();
        close(fixture.ownerJwt(), "{\"version\":%d,\"confirmWarnings\":true}".formatted(version))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.closed").value(true))
                .andExpect(jsonPath("$.debtsOpened").value(1))
                .andExpect(jsonPath("$.closedBy").value("Кренцін М.Д."))
                .andExpect(jsonPath("$.version").value(version + 1));
        assertThat(closedAt()).isNotNull();
        assertThat(fixture.revision()).isGreaterThan(revision);
        assertThat(events.stream(JournalSemesterClosed.class))
                .containsExactly(new JournalSemesterClosed(fixture.gradebookId, fixture.semester.getId()));
        assertThat(events.stream(JournalStructureChanged.class))
                .anySatisfy(event -> assertThat(event.reason()).isEqualTo(JournalStructureChanged.Reason.FINALS));
        assertThat(jdbc.queryForMap("SELECT student_id, status, reason, grade_at_close FROM journal_debt "
                + "WHERE gradebook_id = ?", fixture.gradebookId)).containsAllEntriesOf(Map.of(
                "student_id", students.get(1), "status", "OPEN", "reason", "UNSATISFACTORY", "grade_at_close", 2));
        assertThat(jdbc.queryForMap("SELECT pinned, control_form FROM final_formula WHERE gradebook_id = ?",
                fixture.gradebookId)).containsAllEntriesOf(Map.of("pinned", "ROW", "control_form", "EXAM"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM gradebook_close_log WHERE gradebook_id = ? "
                + "AND action = 'CLOSE'", Long.class, fixture.gradebookId)).isEqualTo(1);
        assertThat(journalFinals.closedState(List.of(fixture.group.getId()), fixture.semester.getId()))
                .singleElement().satisfies(closure -> assertThat(closure.closed()).isTrue());

        // поки відомість закрита, нічого не змінити
        long entries = fixture.entries();
        batch(fixture.ownerJwt(), "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",\"grade\":11}"
                .formatted(UUID.randomUUID(), module, students.get(1)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("FINALS_LOCKED"))
                .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.startsWith("Відомість закрито")));
        assertThat(fixture.entries()).isEqualTo(entries);
        mvc.perform(post(BASE + "/columns", fixture.gradebookId).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"OTHER\",\"title\":\"Опитування\",\"date\":\"2026-11-19\"}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("FINALS_LOCKED"));
        putFormula(fixture.ownerJwt(), "{\"preset\":\"GRADES_AVERAGE\",\"rounding\":\"FLOOR\",\"version\":%d}"
                .formatted(version + 1))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("FINALS_LOCKED"));
        close(fixture.ownerJwt(), "{\"version\":%d,\"confirmWarnings\":true}".formatted(version + 1))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("GRADEBOOK_ALREADY_CLOSED"));
        read(fixture.ownerJwt())
                .andExpect(jsonPath("$.finalsState.closed").value(true))
                .andExpect(jsonPath("$.finalsState.openDebts").value(1))
                .andExpect(jsonPath("$.columns[?(@.id == '%s')].readOnlyReason".formatted(module))
                        .value(contains("FINALS_LOCKED")))
                .andExpect(jsonPath(finalOf(1, "debt.status")).value(contains("OPEN")));
    }

    @Test
    void onlyAnAdminReopensWithAReasonAndTheVersionAndTheNextCloseReconcilesTheDebts() throws Exception {
        closeWithDebt();
        long version = version();

        reopen(fixture.ownerJwt(), "\"" + version + "\"", "{\"reason\":\"Помилка в оцінці\"}")
                .andExpect(status().isForbidden());
        reopen(TestJwts.admin(), "\"" + version + "\"", "{}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("reason"));
        reopen(TestJwts.admin(), null, "{\"reason\":\"Помилка в оцінці\"}")
                .andExpect(status().isPreconditionRequired())
                .andExpect(jsonPath("$.code").value("IF_MATCH_REQUIRED"));
        reopen(TestJwts.admin(), "\"" + (version - 1) + "\"", "{\"reason\":\"Помилка в оцінці\"}")
                .andExpect(status().isConflict());
        assertThat(closedAt()).isNotNull();

        long audit = fixture.auditRows();
        reopen(TestJwts.admin(), "W/\"" + version + "\"", "{\"reason\":\"Помилка в оцінці\"}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.closed").value(false))
                .andExpect(jsonPath("$.version").value(version + 1));
        assertThat(closedAt()).isNull();
        assertThat(fixture.auditRows()).isEqualTo(audit + 1);
        assertThat(jdbc.queryForMap("""
                SELECT op, reason, column_id FROM journal_entry_audit WHERE gradebook_id = ?
                ORDER BY at DESC, id DESC LIMIT 1""", fixture.gradebookId)).containsAllEntriesOf(Map.of(
                "op", "CONFIG", "reason", "Помилка в оцінці", "column_id", semesterFinal));
        assertThat(jdbc.queryForObject("SELECT reason FROM gradebook_close_log WHERE gradebook_id = ? "
                + "AND action = 'REOPEN'", String.class, fixture.gradebookId)).isEqualTo("Помилка в оцінці");
        assertThat(jdbc.queryForObject("SELECT count(*) FROM final_formula WHERE gradebook_id = ?", Long.class,
                fixture.gradebookId)).as("the pinned copy is gone").isZero();
        reopen(TestJwts.admin(), "\"" + (version + 1) + "\"", "{\"reason\":\"Ще раз\"}")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("GRADEBOOK_NOT_CLOSED"));

        // виправлена оцінка іспиту: наступне закриття знімає борг
        batch(fixture.ownerJwt(), "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",\"grade\":10}"
                .formatted(UUID.randomUUID(), exam, students.get(1)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"));
        close(fixture.ownerJwt(), "{\"version\":%d,\"confirmWarnings\":true}".formatted(version + 1))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.debtsOpened").value(0))
                .andExpect(jsonPath("$.debtsWithdrawn").value(1));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_debt WHERE gradebook_id = ?", Long.class,
                fixture.gradebookId)).isZero();
    }

    @Test
    void aRetakeLiquidatesTheDebtAndTheDeadlineKeepsItsVersion() throws Exception {
        closeWithDebt();
        UUID debt = jdbc.queryForObject("SELECT id FROM journal_debt WHERE gradebook_id = ?", UUID.class,
                fixture.gradebookId);

        retake(fixture.ownerJwt(), debt, "{\"grade\":3,\"version\":0}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("OPEN"))
                .andExpect(jsonPath("$.attempts").value(1))
                .andExpect(jsonPath("$.lastAttemptGrade").value(3))
                .andExpect(jsonPath("$.version").value(1));
        retake(fixture.ownerJwt(), debt, "{\"grade\":9,\"version\":0}")
                .andExpect(status().isConflict());
        retake(fixture.ownerJwt(), debt, "{\"grade\":13,\"on\":\"2026-11-21\",\"version\":1}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[*].field").value(org.hamcrest.Matchers.containsInAnyOrder("grade",
                        "on")));
        retake(fixture.strangerJwt(), debt, "{\"grade\":9,\"version\":1}")
                .andExpect(status().isForbidden());
        retake(fixture.ownerJwt(), UUID.randomUUID(), "{\"grade\":9,\"version\":1}")
                .andExpect(status().isNotFound());

        long audit = fixture.auditRows();
        retake(fixture.ownerJwt(), debt, "{\"grade\":9,\"version\":1}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("LIQUIDATED"))
                .andExpect(jsonPath("$.liquidatedGrade").value(9))
                .andExpect(jsonPath("$.liquidatedOn").value(JournalFixture.TODAY.toString()));
        assertThat(fixture.auditRows()).isEqualTo(audit + 1);
        assertThat(jdbc.queryForObject("SELECT op FROM journal_entry_audit WHERE gradebook_id = ? "
                + "ORDER BY at DESC, id DESC LIMIT 1", String.class, fixture.gradebookId)).isEqualTo("RETAKE");
        retake(fixture.ownerJwt(), debt, "{\"grade\":10,\"version\":2}")
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("DEBT_LIQUIDATED"));
        read(fixture.ownerJwt())
                .andExpect(jsonPath(finalOf(1, "status")).value(contains("RETAKEN")))
                .andExpect(jsonPath(finalOf(1, "value")).value(contains(9)))
                .andExpect(jsonPath("$.finalsState.liquidatedDebts").value(1));

        assertThat(journalDebts.debtsOfGroup(fixture.group.getId())).singleElement()
                .satisfies(found -> assertThat(found.status()).isEqualTo(JournalDebts.Status.LIQUIDATED));
        assertThatThrownBy(() -> journalDebts.setDueDate(debt, LocalDate.of(2027, 1, 20), 0))
                .isInstanceOf(ObjectOptimisticLockingFailureException.class);
        assertThatThrownBy(() -> journalDebts.setDueDate(debt, LocalDate.of(2027, 1, 20), 2))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        problem -> assertThat(problem.getCode()).isEqualTo("DEBT_LIQUIDATED"));
    }

    @Test
    void theDeadlineOfAnOpenDebtIsSetWithItsVersion() throws Exception {
        closeWithDebt();
        UUID debt = jdbc.queryForObject("SELECT id FROM journal_debt WHERE gradebook_id = ?", UUID.class,
                fixture.gradebookId);

        assertThatThrownBy(() -> journalDebts.setDueDate(debt, LocalDate.of(2026, 11, 1), 0))
                .isInstanceOfSatisfying(BusinessRuleException.class,
                        problem -> assertThat(problem.getCode()).isEqualTo("DEBT_DUE_BEFORE_OPENING"));
        JournalDebts.Debt updated = journalDebts.setDueDate(debt, LocalDate.of(2027, 1, 20), 0);
        assertThat(updated.dueDate()).isEqualTo(LocalDate.of(2027, 1, 20));
        assertThat(updated.version()).isEqualTo(1);
        assertThatThrownBy(() -> journalDebts.setDueDate(debt, LocalDate.of(2027, 1, 25), 0))
                .isInstanceOf(ObjectOptimisticLockingFailureException.class);
        assertThat(journalDebts.debtsOfStudent(students.get(1))).singleElement()
                .satisfies(found -> {
                    assertThat(found.dueDate()).isEqualTo(LocalDate.of(2027, 1, 20));
                    assertThat(found.control()).isEqualTo(JournalFinals.Control.EXAM);
                    assertThat(found.scale()).isEqualTo(GradeScale.TWELVE);
                });
    }

    @Test
    void theFormulasAreVersionedAndAStaleOneIsAConflict() throws Exception {
        long version = jsonOf(mvc.perform(get(FORMULA, fixture.gradebookId).with(fixture.ownerJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scope").value("COLLEGE"))
                .andExpect(jsonPath("$.preset").value("KP_AVERAGE"))
                .andExpect(jsonPath("$.loadControl").value("EXAM"))).get("version").asLong();

        putFormula(fixture.ownerJwt(), "{\"preset\":\"GRADES_AVERAGE\",\"rounding\":\"FLOOR\",\"version\":%d}"
                .formatted(version + 5))
                .andExpect(status().isConflict());
        putFormula(fixture.ownerJwt(), "{\"preset\":\"KP_WEIGHTED\",\"rounding\":\"FLOOR\",\"version\":%d}"
                .formatted(version))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("kpWeights"));
        putFormula(fixture.curatorJwt(), "{\"preset\":\"GRADES_AVERAGE\",\"rounding\":\"FLOOR\",\"version\":%d}"
                .formatted(version))
                .andExpect(status().isForbidden());
        putFormula(fixture.ownerJwt(), "{\"preset\":\"GRADES_AVERAGE\",\"rounding\":\"FLOOR\",\"examWeight\":0.4,"
                + "\"version\":%d}".formatted(version))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scope").value("GRADEBOOK"))
                .andExpect(jsonPath("$.rounding").value("FLOOR"))
                .andExpect(jsonPath("$.version").value(version + 1));
        putFormula(fixture.ownerJwt(), "{\"preset\":\"GRADES_AVERAGE\",\"rounding\":\"HALF_UP\",\"version\":%d}"
                .formatted(version))
                .andExpect(status().isConflict());
        putFormula(fixture.ownerJwt(), "{\"inherit\":true,\"version\":%d}".formatted(version + 1))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.scope").value("COLLEGE"));

        long college = jsonOf(mvc.perform(get(COLLEGE_FORMULA).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.preset").value("KP_AVERAGE"))
                .andExpect(jsonPath("$.examWeight").value(0.5))
                .andExpect(jsonPath("$.rounding").value("HALF_UP"))).get("version").asLong();
        mvc.perform(put(COLLEGE_FORMULA).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"preset\":\"GRADES_AVERAGE\",\"rounding\":\"CEIL\",\"version\":%d}"
                                .formatted(college + 1)))
                .andExpect(status().isConflict());
        mvc.perform(put(COLLEGE_FORMULA).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"preset\":\"GRADES_AVERAGE\",\"rounding\":\"CEIL\",\"controlForm\":\"EXAM\","
                                + "\"version\":%d}".formatted(college)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("controlForm"));
        mvc.perform(put(COLLEGE_FORMULA).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"preset\":\"GRADES_AVERAGE\",\"rounding\":\"CEIL\",\"version\":%d}"
                                .formatted(college)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rounding").value("CEIL"))
                .andExpect(jsonPath("$.version").value(college + 1));
        mvc.perform(get(FORMULA, fixture.gradebookId).with(fixture.ownerJwt()))
                .andExpect(jsonPath("$.scope").value("COLLEGE"))
                .andExpect(jsonPath("$.rounding").value("CEIL"));
    }

    @Test
    void theBatchWarnsAboutARepeatedDigitACancelledPairAndAStudentOnLeave() throws Exception {
        UUID change = Ids.newId();
        Timestamp now = Timestamp.from(JournalFixture.NOW);
        jdbc.update("""
                INSERT INTO change (id, date, pair_from, pair_to, group_id, kind, status, created_at, updated_at)
                VALUES (?, ?, 1, 1, ?, 'CANCEL', 'APPLIED', ?, ?)""", change, java.sql.Date.valueOf(
                LocalDate.of(2026, 11, 16)), fixture.group.getId(), now, now);
        UUID cancelled = fixture.lesson(LocalDate.of(2026, 11, 16), 1, 0, fixture.owner, change).getId();
        jdbc.update("UPDATE student_membership SET valid_to = ?, end_reason = 'LEAVE' WHERE student_id = ?",
                java.sql.Date.valueOf(LocalDate.of(2026, 11, 10)), students.get(2));
        UUID tooBig = UUID.randomUUID();
        UUID onCancelled = UUID.randomUUID();
        UUID onLeave = UUID.randomUUID();
        String op = "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",\"grade\":%d}";

        batch(fixture.ownerJwt(), String.join(",",
                op.formatted(tooBig, module, students.get(0), 99),
                op.formatted(onCancelled, cancelled, students.get(1), 7),
                op.formatted(onLeave, module, students.get(2), 8)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].problem.code").value("GRADE_OUT_OF_SCALE"))
                .andExpect(jsonPath("$.results[1].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[2].status").value("APPLIED"))
                .andExpect(jsonPath("$.warnings", hasSize(3)))
                .andExpect(jsonPath("$.warnings[0].code").value("REPEATED_DIGIT"))
                .andExpect(jsonPath("$.warnings[0].opId").value(tooBig.toString()))
                .andExpect(jsonPath("$.warnings[0].suggestion").value(9))
                .andExpect(jsonPath("$.warnings[1].code").value("PAIR_CANCELLED"))
                .andExpect(jsonPath("$.warnings[1].columnId").value(cancelled.toString()))
                .andExpect(jsonPath("$.warnings[2].code").value("STUDENT_ON_LEAVE"))
                .andExpect(jsonPath("$.warnings[2].studentId").value(students.get(2).toString()));

        // атомарний пакет із відмовою: попередження теж у відповіді
        mvc.perform(post(BATCH, fixture.gradebookId).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":true,\"source\":\"GRID\",\"ops\":[%s]}".formatted(
                                op.formatted(UUID.randomUUID(), module, students.get(0), 55))))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("GRADEBOOK_BATCH_REJECTED"))
                .andExpect(jsonPath("$.warnings[*].code").value(hasItem("REPEATED_DIGIT")))
                .andExpect(jsonPath("$.warnings[0].suggestion").value(5));
    }

    @Test
    void theReadWithFinalsStaysWithinTheBudget() throws Exception {
        List<UUID> more = fixture.students(10, fixture.semester.getStartsOn());
        for (int i = 0; i < 10; i++) {
            UUID extra = ownColumn("Опитування " + (i + 1), LocalDate.of(2026, 9, 7).plusDays(i));
            for (UUID student : more) {
                grade(extra, student, 1 + (i + more.indexOf(student)) % 12);
            }
        }
        for (UUID student : more) {
            grade(exam, student, 7);
        }

        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean enabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        try {
            read(fixture.ownerJwt()).andExpect(status().isOk()).andExpect(jsonPath("$.finals", hasSize(13)));
            assertThat(statistics.getPrepareStatementCount()).isLessThanOrEqualTo(READ_BUDGET);
        } finally {
            statistics.setStatisticsEnabled(enabled);
        }
    }

    // ---- helpers ----

    private void closeWithDebt() throws Exception {
        grade(exam, students.get(0), 9);
        grade(exam, students.get(1), 2);
        grade(exam, students.get(2), 6);
        close(fixture.ownerJwt(), "{\"version\":%d,\"confirmWarnings\":true}".formatted(version()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.debtsOpened").value(1));
    }

    private long version() throws Exception {
        return jsonOf(mvc.perform(get(FINALS, fixture.gradebookId).with(fixture.ownerJwt()))
                .andExpect(status().isOk())).get("state").get("version").asLong();
    }

    private JsonNode jsonOf(ResultActions result) throws Exception {
        return json.readTree(result.andReturn().getResponse().getContentAsString());
    }

    private String finalOf(int student, String field) {
        return "$.finals[?(@.studentId == '%s')].%s".formatted(students.get(student), field);
    }

    private ResultActions read(JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get(BASE, fixture.gradebookId).with(jwt));
    }

    private ResultActions batch(JwtRequestPostProcessor jwt, String ops) throws Exception {
        return mvc.perform(post(BATCH, fixture.gradebookId).with(jwt).contentType(MediaType.APPLICATION_JSON)
                .content("{\"atomic\":false,\"source\":\"GRID\",\"ops\":[%s]}".formatted(ops)));
    }

    private ResultActions close(JwtRequestPostProcessor jwt, String body) throws Exception {
        return mvc.perform(post(CLOSE, fixture.gradebookId).with(jwt).contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private ResultActions reopen(JwtRequestPostProcessor jwt, String ifMatch, String body) throws Exception {
        var request = post(REOPEN, fixture.gradebookId).with(jwt).contentType(MediaType.APPLICATION_JSON)
                .content(body);
        return mvc.perform(ifMatch == null ? request : request.header(HttpHeaders.IF_MATCH, ifMatch));
    }

    private ResultActions retake(JwtRequestPostProcessor jwt, UUID debt, String body) throws Exception {
        return mvc.perform(post(RETAKE, fixture.gradebookId, debt).with(jwt).contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private ResultActions putFormula(JwtRequestPostProcessor jwt, String body) throws Exception {
        return mvc.perform(put(FORMULA, fixture.gradebookId).with(jwt).contentType(MediaType.APPLICATION_JSON)
                .content(body));
    }

    private Timestamp closedAt() {
        return jdbc.queryForObject("SELECT closed_at FROM gradebook WHERE id = ?", Timestamp.class,
                fixture.gradebookId);
    }

    private UUID column(ColumnKind kind) {
        return jdbc.queryForObject("SELECT id FROM journal_column WHERE gradebook_id = ? AND kind = ?", UUID.class,
                fixture.gradebookId, kind.name());
    }

    private UUID ownColumn(String title, LocalDate date) {
        return transaction.execute(status -> {
            JournalColumn column = JournalColumn.custom(fixture.gradebookId, ColumnKind.OTHER, 0, date, 101);
            column.describe(title, title.substring(0, Math.min(title.length(), 10)), date, 101, 0, null, true);
            entityManager.persist(column);
            return column.getId();
        });
    }

    private void grade(UUID column, UUID student, int grade) {
        Timestamp now = Timestamp.from(JournalFixture.NOW);
        jdbc.update("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, updated_by, created_at,
                                           updated_at, version)
                VALUES (?, ?, ?, ?, ?, 'Кренцін М.Д.', ?, ?, 0)""", Ids.newId(), fixture.gradebookId, column, student,
                grade, now, now);
    }
}
