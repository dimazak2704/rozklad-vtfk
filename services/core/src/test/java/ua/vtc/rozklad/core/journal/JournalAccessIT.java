package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.everyItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.is;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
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
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The access matrix of §11.2 over HTTP with real tokens through the production security chain: the owner from the
 * load and the scheduled teacher own the gradebook; a substitute sees and writes only its pairs, for 14 days after
 * each (then the role ends); the curator reads; ADMIN reads everything and writes with an audited reason; any other
 * teacher gets 403.
 */
@CoreIntegrationTest
class JournalAccessIT {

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

    private MockMvc mvc;
    private JournalFixture fixture;
    private UUID student;
    private JournalColumn ownerPair;
    private JournalColumn substitutePair;
    private JournalColumn oldSubstitutePair;

    @BeforeEach
    void gradebook() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        student = fixture.students(1, fixture.semester.getStartsOn()).getFirst();
        ownerPair = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
        substitutePair = fixture.lesson(THURSDAY, 2, 0, fixture.substitute, UUID.randomUUID());
        oldSubstitutePair = fixture.lesson(LocalDate.of(2026, 11, 2), 2, 0, fixture.substitute, UUID.randomUUID());
        // викладач за розкладом без навантаження: власник через свою пару
        fixture.lesson(LocalDate.of(2026, 11, 18), 1, 0, fixture.scheduled, null);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void everyRoleReadsWhatItMayAndNobodyElseReads() throws Exception {
        read(fixture.ownerJwt()).andExpect(status().isOk())
                .andExpect(jsonPath("$.gradebook.role").value("OWNER"))
                .andExpect(jsonPath("$.gradebook.teachers[*].shortName").value(org.hamcrest.Matchers
                        .containsInAnyOrder("Кренцін М.Д.", "Прокопчук О.В.")))
                .andExpect(jsonPath("$.columns", hasSize(4)))
                .andExpect(jsonPath("$.writeNeedsReason").value(false));
        read(fixture.scheduledJwt()).andExpect(status().isOk())
                .andExpect(jsonPath("$.gradebook.role").value("OWNER"));
        read(fixture.substituteJwt()).andExpect(status().isOk())
                .andExpect(jsonPath("$.gradebook.role").value("SUBSTITUTE"))
                // пара 02.11 старша за 14 днів: доступ заміни до неї закінчився (§11.2)
                .andExpect(jsonPath("$.columns", hasSize(1)))
                .andExpect(jsonPath("$.columns[0].id").value(substitutePair.getId().toString()))
                .andExpect(jsonPath("$.columns[0].writable").value(true))
                .andExpect(jsonPath("$.students", hasSize(1)));
        read(fixture.curatorJwt()).andExpect(status().isOk())
                .andExpect(jsonPath("$.gradebook.role").value("CURATOR"))
                .andExpect(jsonPath("$.columns[*].writable", everyItem(is(false))))
                .andExpect(jsonPath("$.columns[*].readOnlyReason",
                        everyItem(is("READ_ONLY_ROLE"))));
        read(TestJwts.admin()).andExpect(status().isOk())
                .andExpect(jsonPath("$.gradebook.role").value("ADMIN"))
                .andExpect(jsonPath("$.writeNeedsReason").value(true));
        read(fixture.strangerJwt()).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("JOURNAL_NOT_OWNER"))
                .andExpect(jsonPath("$.detail").value("Цей журнал вам недоступний."));
        mvc.perform(get("/api/me/journal/gradebooks/{id}", fixture.gradebookId))
                .andExpect(status().isUnauthorized());
        mvc.perform(get("/api/me/journal/gradebooks/{id}", UUID.randomUUID()).with(fixture.ownerJwt()))
                .andExpect(status().isNotFound());
    }

    @Test
    void eachRoleWritesOnlyWhereItMay() throws Exception {
        batch(fixture.ownerJwt(), null, op(ownerPair)).andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"));
        batch(fixture.substituteJwt(), null, op(substitutePair), op(ownerPair), op(oldSubstitutePair))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].entry.updatedBy").value("Непийвода М.В."))
                .andExpect(jsonPath("$.results[1].problem.code").value("COLUMN_NOT_FOUND"))
                .andExpect(jsonPath("$.results[2].problem.code").value("SUBSTITUTE_EXPIRED"));
        batch(fixture.curatorJwt(), null, op(ownerPair)).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("JOURNAL_NOT_OWNER"));
        batch(fixture.strangerJwt(), null, op(ownerPair)).andExpect(status().isForbidden());
        batch(TestJwts.admin(), null, op(ownerPair)).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("reason"))
                .andExpect(jsonPath("$.errors[0].message").value("Адміністратор вносить зміни лише з причиною."));
        batch(TestJwts.admin(), "Помилка викладача, службова записка №3", op(ownerPair, 11))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[0].status").value("APPLIED"))
                .andExpect(jsonPath("$.results[0].entry.updatedBy").value("Адміністратор"));

        assertThat(jdbc.queryForList("""
                        SELECT actor || ' / ' || coalesce(reason, '-') FROM journal_entry_audit
                        WHERE gradebook_id = ? ORDER BY at, actor""", String.class, fixture.gradebookId))
                .containsExactlyInAnyOrder("Кренцін М.Д. / -", "Непийвода М.В. / -",
                        "Адміністратор / Помилка викладача, службова записка №3");
    }

    /**
     * A substitute's access ends 14 days after its pair (§11.2): on 04.12 the last pair (19.11) is older, so the
     * gradebook, its history and its export answer 403 and the list no longer shows it; the owner reads on.
     */
    @Test
    void aSubstitutesAccessEndsFourteenDaysAfterItsLastPair() throws Exception {
        clock.stopAt(Instant.parse("2026-12-03T08:00:00Z"));
        read(fixture.substituteJwt()).andExpect(status().isOk())
                .andExpect(jsonPath("$.columns", hasSize(1)));

        clock.stopAt(Instant.parse("2026-12-04T08:00:00Z"));
        read(fixture.substituteJwt()).andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("JOURNAL_NOT_OWNER"));
        mvc.perform(get("/api/me/journal/gradebooks/{id}/history", fixture.gradebookId)
                        .with(fixture.substituteJwt()))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/me/journal/gradebooks/{id}/export.csv", fixture.gradebookId)
                        .with(fixture.substituteJwt()))
                .andExpect(status().isForbidden());
        batch(fixture.substituteJwt(), null, op(substitutePair)).andExpect(status().isForbidden());
        mine(fixture.substituteJwt()).andExpect(jsonPath("$", hasSize(0)));
        read(fixture.ownerJwt()).andExpect(status().isOk());
    }

    @Test
    void onlyTheOwnerAndAdminManageTheGradebook() throws Exception {
        String column = "{\"kind\":\"MODULE\",\"title\":\"Модуль 1\",\"date\":\"2026-11-20\"%s}";
        for (JwtRequestPostProcessor reader : List.of(fixture.substituteJwt(), fixture.curatorJwt(),
                fixture.strangerJwt())) {
            createColumn(reader, column.formatted("")).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("JOURNAL_NOT_OWNER"));
        }
        createColumn(fixture.ownerJwt(), column.formatted("")).andExpect(status().isCreated());
        createColumn(TestJwts.admin(), column.formatted("")).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("reason"));
        createColumn(TestJwts.admin(), column.formatted(",\"reason\":\"Прохання викладача\"")).andExpect(
                status().isCreated());
    }

    @Test
    void theListShowsTheCallersRole() throws Exception {
        mine(fixture.ownerJwt()).andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].role").value("OWNER"))
                .andExpect(jsonPath("$[0].group.code").value("4КІ1"))
                .andExpect(jsonPath("$[0].discipline.shortName").value("СТП"))
                .andExpect(jsonPath("$[0].studentCount").value(1))
                .andExpect(jsonPath("$[0].columnCount").value(4));
        mine(fixture.substituteJwt()).andExpect(jsonPath("$[0].role").value("SUBSTITUTE"))
                .andExpect(jsonPath("$[0].columnCount").value(1));
        mine(fixture.curatorJwt()).andExpect(jsonPath("$[0].role").value("CURATOR"));
        mine(fixture.strangerJwt()).andExpect(jsonPath("$", hasSize(0)));
        mvc.perform(get("/api/admin/journal/gradebooks").param("semesterId", fixture.semester.getId().toString())
                        .with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].role").value("ADMIN"));
        mvc.perform(get("/api/admin/journal/gradebooks").with(fixture.ownerJwt()))
                .andExpect(status().isForbidden());
    }

    private ResultActions read(JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get("/api/me/journal/gradebooks/{id}", fixture.gradebookId).with(jwt));
    }

    private ResultActions mine(JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get("/api/me/journal/gradebooks").param("semesterId", fixture.semester.getId().toString())
                .with(jwt)).andExpect(status().isOk());
    }

    private ResultActions createColumn(JwtRequestPostProcessor jwt, String body) throws Exception {
        return mvc.perform(post("/api/me/journal/gradebooks/{id}/columns", fixture.gradebookId).with(jwt)
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private String op(JournalColumn column) {
        return op(column, 10);
    }

    private String op(JournalColumn column, int grade) {
        return "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",\"grade\":%d}".formatted(
                UUID.randomUUID(), column.getId(), student, grade);
    }

    private ResultActions batch(JwtRequestPostProcessor jwt, String reason, String... ops) throws Exception {
        return mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", fixture.gradebookId).with(jwt)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"atomic\":false,\"source\":\"GRID\",%s\"ops\":[%s]}".formatted(
                        reason == null ? "" : "\"reason\":\"" + reason + "\",", String.join(",", ops))));
    }
}
