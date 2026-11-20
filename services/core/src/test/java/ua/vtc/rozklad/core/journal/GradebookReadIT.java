package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.hamcrest.Matchers.startsWith;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;

import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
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
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.contingent.MembershipEndReason;
import ua.vtc.rozklad.core.contingent.StudentMembership;
import ua.vtc.rozklad.core.journal.JournalColumn.LessonLink;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * The gradebook read on PostgreSQL: a fixed number of statements for 25 students × 80 columns (§11.2), the ETag and
 * 304 (§11.4) with the ETag changing after a cell, a dictionary or a membership change; own columns, student labels,
 * the owner's subgroups and the CSV export (§11.11).
 */
@CoreIntegrationTest
class GradebookReadIT {

    /** Header with access, bells, columns, cells, members, statuses, marks, labels, student labels, teachers. */
    private static final long READ_BUDGET = 12;
    private static final LocalDate THURSDAY = LocalDate.of(2026, 11, 19);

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
    void aBigGradebookReadsWithinTheStatementBudget() throws Exception {
        List<UUID> students = fixture.students(25, fixture.semester.getStartsOn());
        List<UUID> columns = transaction.execute(status -> {
            List<UUID> ids = new ArrayList<>();
            LocalDate day = fixture.semester.getStartsOn();
            while (ids.size() < 80) {
                if (day.getDayOfWeek().getValue() <= 5) {
                    for (int pair = 1; pair <= 2 && ids.size() < 80; pair++) {
                        JournalColumn column = JournalColumn.lesson(fixture.gradebookId, day, pair, 0,
                                new LessonLink(null, LessonOrigin.TEMPLATE, LessonKind.PRACTICE,
                                        fixture.owner.getId(), false, null));
                        entityManager.persist(column);
                        ids.add(column.getId());
                    }
                }
                day = day.plusDays(1);
            }
            return ids;
        });
        Timestamp now = Timestamp.from(JournalFixture.NOW);
        List<Object[]> cells = new ArrayList<>();
        for (int c = 0; c < columns.size(); c++) {
            for (int s = (c % 2); s < students.size(); s += 2) {
                cells.add(new Object[] {Ids.newId(), fixture.gradebookId, columns.get(c), students.get(s),
                        1 + (c + s) % 12, "Кренцін М.Д.", now, now});
            }
        }
        jdbc.batchUpdate("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, updated_by, created_at,
                                           updated_at, version)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0)""", cells);

        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean enabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        try {
            read().andExpect(status().isOk())
                    .andExpect(jsonPath("$.students", hasSize(25)))
                    .andExpect(jsonPath("$.columns", hasSize(80)))
                    .andExpect(jsonPath("$.entries", hasSize(cells.size())))
                    .andExpect(jsonPath("$.gradebook.studentCount").value(25))
                    .andExpect(jsonPath("$.columns[0].startsAt").value("08:30"))
                    .andExpect(jsonPath("$.columns[0].lesson.teacher.shortName").value("Кренцін М.Д."));
            assertThat(statistics.getPrepareStatementCount()).isLessThanOrEqualTo(READ_BUDGET);
        } finally {
            statistics.setStatisticsEnabled(enabled);
        }
    }

    @Test
    void theEtagAnswers304UntilACellADictionaryOrAMembershipChanges() throws Exception {
        List<UUID> students = fixture.students(2, fixture.semester.getStartsOn());
        JournalColumn thursday = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
        String etag = etag(read().andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache, private"))
                .andExpect(header().string(HttpHeaders.VARY, containsString("Authorization")))
                .andExpect(header().string(HttpHeaders.ETAG, startsWith("\"r0-")))
                .andReturn());
        notModified(etag);
        assertThat(etag(read(TestJwts.admin()).andReturn())).as("another role, another body").isNotEqualTo(etag);

        mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", fixture.gradebookId)
                .with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"atomic\":true,\"source\":\"GRID\",\"ops\":[{\"opId\":\"%s\",\"columnId\":\"%s\","
                        .formatted(UUID.randomUUID(), thursday.getId())
                        + "\"studentId\":\"%s\",\"grade\":6}]}".formatted(students.getFirst())))
                .andExpect(status().isOk());
        etag = changed(etag, "\"r1-");

        mvc.perform(post("/api/me/journal/marks").with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"code\":\"зк\",\"meaning\":\"Зараховано\"}"))
                .andExpect(status().isCreated());
        etag = changed(etag, "\"r1-");

        transaction.executeWithoutResult(status -> entityManager.createQuery(
                        "select m from StudentMembership m where m.studentId = :id", StudentMembership.class)
                .setParameter("id", students.get(1)).getSingleResult()
                .close(THURSDAY, MembershipEndReason.EXPEL, "Наказ №7-к"));
        etag = changed(etag, "\"r1-");

        fixture.students(1, JournalFixture.TODAY);
        changed(etag, "\"r1-");
        read().andExpect(jsonPath("$.students", hasSize(3)))
                .andExpect(jsonPath("$.students[?(@.student.id=='%s')].status".formatted(students.get(1)))
                        .value(contains("EXPELLED")))
                .andExpect(jsonPath("$.students[?(@.student.id=='%s')].memberTo".formatted(students.get(1)))
                        .value(contains("2026-11-19")));
    }

    @Test
    void ownColumnsAreCreatedChangedAndDeletedWithTheirEntries() throws Exception {
        UUID student = fixture.students(1, fixture.semester.getStartsOn()).getFirst();
        JournalColumn pair = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
        String path = "/api/me/journal/gradebooks/{id}/columns";
        MvcResult created = mvc.perform(post(path, fixture.gradebookId).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"MODULE\",\"title\":\" Модуль 1 \",\"shortTitle\":\"М1\","
                                + "\"date\":\"2026-11-27\"}"))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.kind").value("MODULE"))
                .andExpect(jsonPath("$.title").value("Модуль 1"))
                .andExpect(jsonPath("$.date").value("2026-11-27"))
                .andExpect(jsonPath("$.position").value(101))
                .andExpect(jsonPath("$.countsInAverage").value(true))
                .andReturn();
        UUID column = id(created);

        mvc.perform(post(path, fixture.gradebookId).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"CONTROL_PERIOD\",\"title\":\"КП1\",\"date\":\"2026-11-27\"}"))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("COLUMN_KIND_NOT_SUPPORTED"));
        mvc.perform(post(path, fixture.gradebookId).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"LAB\",\"title\":\"ЛР1\",\"date\":\"2027-02-01\",\"subgroupNumber\":3}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("date"))
                .andExpect(jsonPath("$.errors[1].field").value("subgroupNumber"))
                .andExpect(jsonPath("$.errors[1].message").value("У групі 4КІ1 немає підгрупи 3."));
        mvc.perform(put(path + "/{column}", fixture.gradebookId, column).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"MODULE\",\"title\":\"Модуль 1\",\"date\":\"2026-11-27\",\"version\":5}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:stale-data"));
        mvc.perform(put(path + "/{column}", fixture.gradebookId, column).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"kind\":\"MODULE\",\"title\":\"Модуль 1 (теорія)\",\"date\":\"2026-11-27\","
                                + "\"countsInAverage\":false,\"version\":0}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.title").value("Модуль 1 (теорія)"))
                .andExpect(jsonPath("$.countsInAverage").value(false))
                .andExpect(jsonPath("$.version").value(1));

        // власний стовпець пишуть будь-коли, навіть на майбутню дату
        mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", fixture.gradebookId)
                        .with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":true,\"source\":\"GRID\",\"ops\":[{\"opId\":\"%s\",\"columnId\":\"%s\","
                                .formatted(UUID.randomUUID(), column) + "\"studentId\":\"%s\",\"grade\":12}]}"
                                .formatted(student)))
                .andExpect(status().isOk());
        mvc.perform(delete(path + "/{column}", fixture.gradebookId, column).with(fixture.ownerJwt()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("COLUMN_HAS_ENTRIES"))
                .andExpect(jsonPath("$.entries").value(1));
        mvc.perform(delete(path + "/{column}", fixture.gradebookId, pair.getId()).with(fixture.ownerJwt()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("COLUMN_NOT_CUSTOM"));
        mvc.perform(delete(path + "/{column}", fixture.gradebookId, column).param("withEntries", "true")
                        .param("version", "1").with(fixture.ownerJwt()))
                .andExpect(status().isNoContent());

        assertThat(fixture.entries()).isZero();
        assertThat(jdbc.queryForList("""
                SELECT op || ':' || coalesce(before -> 'entries' -> 0 ->> 'grade', '-') FROM journal_entry_audit
                WHERE gradebook_id = ? AND column_id = ? ORDER BY at, op""", String.class, fixture.gradebookId, column))
                .containsExactlyInAnyOrder("CONFIG:-", "CONFIG:-", "CREATE:-", "DELETE_COLUMN:12");
    }

    @Test
    void studentLabelsAreSetByTheOwnerAndNeverByTheCurator() throws Exception {
        UUID student = fixture.students(1, fixture.semester.getStartsOn()).getFirst();
        UUID label = id(mvc.perform(post("/api/admin/journal/labels").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"target\":\"STUDENT\",\"name\":\"Індивідуальний план\","
                                + "\"meaning\":\"Навчається за індивідуальним графіком\"}"))
                .andExpect(status().isCreated()).andReturn());
        String path = "/api/me/journal/gradebooks/{id}/student-labels";
        String body = "{\"studentId\":\"%s\",\"labelId\":\"%s\"%s}";

        UUID own = id(mvc.perform(post(path, fixture.gradebookId).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON).content(body.formatted(student, label, "")))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.gradebookId").value(fixture.gradebookId.toString()))
                .andExpect(jsonPath("$.validFrom").value("2026-09-01"))
                .andReturn());
        mvc.perform(post(path, fixture.gradebookId).with(fixture.curatorJwt())
                        .contentType(MediaType.APPLICATION_JSON).content(body.formatted(student, label, "")))
                .andExpect(status().isForbidden());
        // куратор лише переглядає журнал (§11.2), навіть мітку для всієї групи не ставить
        mvc.perform(post(path, fixture.gradebookId).with(fixture.curatorJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body.formatted(student, label, ",\"wholeGroup\":true")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value("Куратор переглядає журнал, але не вносить змін."));
        mvc.perform(post(path, fixture.gradebookId).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body.formatted(student, label, ",\"wholeGroup\":true,\"validTo\":\"2026-12-30\"")))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.gradebookId").value(nullValue()));
        mvc.perform(post(path, fixture.gradebookId).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(body.formatted(UUID.randomUUID(), UUID.randomUUID(), "")))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("labelId"))
                .andExpect(jsonPath("$.errors[1].field").value("studentId"));

        read().andExpect(jsonPath("$.studentLabels", hasSize(2)));
        mvc.perform(delete(path + "/{label}", fixture.gradebookId, own).param("version", "0")
                        .with(fixture.ownerJwt()))
                .andExpect(status().isNoContent());
        read().andExpect(jsonPath("$.studentLabels", hasSize(1)));
        assertThat(jdbc.queryForObject("""
                SELECT count(*) FROM journal_entry_audit WHERE gradebook_id = ? AND op = 'CONFIG' AND student_id = ?""",
                Long.class, fixture.gradebookId, student)).isEqualTo(3);
    }

    /**
     * Another teacher's mark in a cell and their personal student label set for the whole group: ADMIN and the
     * curator read both (flagged {@code foreign}, never offered for input), and the CSV keeps the mark's code.
     */
    @Test
    void adminAndCuratorReadMarksAndLabelsOfAnotherTeacher() throws Exception {
        UUID student = fixture.students(1, fixture.semester.getStartsOn()).getFirst();
        JournalColumn thursday = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
        UUID mark = id(mvc.perform(post("/api/me/journal/marks").with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"code\":\"зк\",\"meaning\":\"Зараховано\"}"))
                .andExpect(status().isCreated()).andReturn());
        UUID label = id(mvc.perform(post("/api/me/journal/labels").with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"target\":\"STUDENT\",\"name\":\"Консультація\",\"meaning\":\"Ходить на консультації\"}"))
                .andExpect(status().isCreated()).andReturn());
        mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", fixture.gradebookId)
                        .with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":true,\"source\":\"GRID\",\"ops\":[{\"opId\":\"%s\",\"columnId\":\"%s\","
                                .formatted(UUID.randomUUID(), thursday.getId())
                                + "\"studentId\":\"%s\",\"grade\":5,\"markCode\":\"зк\"}]}".formatted(student)))
                .andExpect(status().isOk());
        mvc.perform(post("/api/me/journal/gradebooks/{id}/student-labels", fixture.gradebookId)
                        .with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"studentId\":\"%s\",\"labelId\":\"%s\",\"wholeGroup\":true}".formatted(student, label)))
                .andExpect(status().isCreated());

        read().andExpect(jsonPath("$.marks[?(@.id=='%s')].foreign".formatted(mark)).value(contains(false)));
        for (JwtRequestPostProcessor reader : List.of(TestJwts.admin(), fixture.curatorJwt())) {
            read(reader).andExpect(status().isOk())
                    .andExpect(jsonPath("$.marks[?(@.id=='%s')].code".formatted(mark)).value(contains("зк")))
                    .andExpect(jsonPath("$.marks[?(@.id=='%s')].foreign".formatted(mark)).value(contains(true)))
                    .andExpect(jsonPath("$.marks[?(@.code=='н')].foreign").value(contains(false)))
                    .andExpect(jsonPath("$.labels[?(@.id=='%s')].foreign".formatted(label)).value(contains(true)));
        }
        byte[] csv = mvc.perform(get("/api/me/journal/gradebooks/{id}/export.csv", fixture.gradebookId)
                        .with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsByteArray();
        assertThat(new String(csv, 3, csv.length - 3, StandardCharsets.UTF_8)).endsWith(";5 зк\r\n");

        // перейменування чужої позначки змінює те, що бачить адміністратор, отже і його ETag
        String etag = etag(read(TestJwts.admin()).andReturn());
        jdbc.update("UPDATE journal_mark SET code = 'зр', version = version + 1 WHERE id = ?", mark);
        assertThat(etag(read(TestJwts.admin()).andReturn())).isNotEqualTo(etag);
    }

    @Test
    void theEtagChangesWhenATeacherJoinsTheLoad() throws Exception {
        String etag = etag(read().andExpect(status().isOk()).andReturn());

        jdbc.update("""
                INSERT INTO load_item_teacher (id, load_item_id, subgroup_number, teacher_id)
                SELECT ?, li.id, 1, ? FROM load_item li WHERE li.discipline_id = ?""", Ids.newId(),
                fixture.stranger.getId(), fixture.stp.getId());

        mvc.perform(get("/api/me/journal/gradebooks/{id}", fixture.gradebookId).with(fixture.ownerJwt())
                        .header(HttpHeaders.IF_NONE_MATCH, etag))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.gradebook.teachers", hasSize(2)));
    }

    @Test
    void theOwnerSplitsASplitDisciplineOnly() throws Exception {
        List<UUID> students = fixture.students(2, fixture.semester.getStartsOn());
        String path = "/api/me/journal/gradebooks/{id}/subgroups";
        String body = "{\"items\":[{\"studentId\":\"%s\",\"subgroupNumber\":1},{\"studentId\":\"%s\","
                .formatted(students.get(0), students.get(1)) + "\"subgroupNumber\":2}]}";
        mvc.perform(put(path, fixture.gradebookId).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("GRADEBOOK_NOT_SPLIT"));

        fixture.lesson(THURSDAY, 3, 1, fixture.owner, null);
        mvc.perform(put(path, fixture.gradebookId).with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isForbidden());
        mvc.perform(put(path, fixture.gradebookId).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].discipline.shortName").value("СТП"))
                .andExpect(jsonPath("$[0].validFrom").value("2026-09-01"));
        // студент лише з типовою підгрупою (без рядка дисципліни) теж у списку
        UUID third = fixture.students(1, fixture.semester.getStartsOn()).getFirst();
        fixture.subgroup(third, 2);
        mvc.perform(get(path, fixture.gradebookId).with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(3)))
                .andExpect(jsonPath("$[?(@.studentId=='%s')].discipline".formatted(third)).value(
                        contains(nullValue())))
                .andExpect(jsonPath("$[?(@.studentId=='%s')].subgroupNumber".formatted(third)).value(
                        contains(2)));
        read().andExpect(jsonPath("$.gradebook.split").value(true))
                .andExpect(jsonPath("$.gradebook.subgroups[0]").value(1))
                .andExpect(jsonPath("$.students[0].subgroups[0].validFrom").value("2026-09-01"))
                .andExpect(jsonPath("$.students[0].subgroups[0].validTo").value("2026-12-30"));
    }

    @Test
    void theCsvExportIsUtf8WithABomAndUkrainianHeaders() throws Exception {
        UUID student = fixture.students(1, fixture.semester.getStartsOn()).getFirst();
        JournalColumn thursday = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
        mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", fixture.gradebookId)
                .with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"atomic\":true,\"source\":\"GRID\",\"ops\":[{\"opId\":\"%s\",\"columnId\":\"%s\","
                        .formatted(UUID.randomUUID(), thursday.getId())
                        + "\"studentId\":\"%s\",\"grade\":5,\"markCode\":\"в\"}]}".formatted(student)))
                .andExpect(status().isOk());

        byte[] csv = mvc.perform(get("/api/me/journal/gradebooks/{id}/export.csv", fixture.gradebookId)
                        .with(fixture.curatorJwt()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, startsWith("text/csv")))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, startsWith("attachment;")))
                .andReturn().getResponse().getContentAsByteArray();

        assertThat(csv).startsWith((byte) 0xEF, (byte) 0xBB, (byte) 0xBF);
        assertThat(new String(csv, 3, csv.length - 3, StandardCharsets.UTF_8))
                .isEqualTo("№;Студент;19.11 п.1\r\n1;Тестенко1 Олег;5 в\r\n");
    }

    private ResultActions read() throws Exception {
        return read(fixture.ownerJwt());
    }

    private ResultActions read(JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get("/api/me/journal/gradebooks/{id}", fixture.gradebookId).with(jwt));
    }

    private void notModified(String etag) throws Exception {
        mvc.perform(get("/api/me/journal/gradebooks/{id}", fixture.gradebookId).with(fixture.ownerJwt())
                        .header(HttpHeaders.IF_NONE_MATCH, etag))
                .andExpect(status().isNotModified())
                .andExpect(header().string(HttpHeaders.ETAG, etag));
    }

    /** The old ETag no longer matches: 200 with a new one, which then answers 304. */
    private String changed(String old, String prefix) throws Exception {
        MvcResult result = mvc.perform(get("/api/me/journal/gradebooks/{id}", fixture.gradebookId)
                        .with(fixture.ownerJwt()).header(HttpHeaders.IF_NONE_MATCH, old))
                .andExpect(status().isOk())
                .andReturn();
        String etag = etag(result);
        assertThat(etag).startsWith(prefix).isNotEqualTo(old);
        notModified(etag);
        return etag;
    }

    private static String etag(MvcResult result) {
        return result.getResponse().getHeader(HttpHeaders.ETAG);
    }
}
