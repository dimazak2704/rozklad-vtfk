package ua.vtc.rozklad.core.contingent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.notNullValue;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.OptionalInt;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * Contingent against PostgreSQL: the paste (dry run, apply, repeat, errors), the membership history, dated funding,
 * subgroup assignments with history, the read API for the journal and the catalog's subgroup guard. Names are
 * generated, never a real list.
 */
@CoreIntegrationTest
class ContingentApiIT {

    private static final LocalDate SEP_1 = LocalDate.of(2026, 9, 1);

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private ContingentQueries contingent;

    @Autowired
    private TestClock clock;

    private MockMvc mvc;
    private UUID semester;
    private UUID ki1;
    private UUID ki2;
    private UUID english;
    private UUID stp;

    @BeforeEach
    void catalog() throws Exception {
        clock.stopAt(Instant.parse("2026-11-20T08:00:00Z"));
        jdbc.execute("TRUNCATE student CASCADE");
        mvc = ApiTestSupport.mockMvc(context);
        semester = id(create("/api/admin/semesters",
                "{\"number\":1,\"startsOn\":\"2026-09-01\",\"endsOn\":\"2026-12-30\"}").andReturn());
        create("/api/admin/specialties", "{\"letters\":\"КІ\",\"name\":\"Комп’ютерна інженерія\"}");
        ki1 = id(create("/api/admin/groups", "{\"code\":\"4КІ1\"}").andReturn());
        ki2 = id(create("/api/admin/groups", "{\"code\":\"4КІ2\"}").andReturn());
        create("/api/admin/groups/" + ki1 + "/subgroups", "{\"number\":1}");
        create("/api/admin/groups/" + ki1 + "/subgroups", "{\"number\":2}");
        english = id(create("/api/admin/disciplines", "{\"name\":\"Іноземна мова\",\"shortName\":\"Ін.мова\"}")
                .andReturn());
        stp = id(create("/api/admin/disciplines", "{\"name\":\"Сучасні технології проєктування\",\"shortName\":\"СТП\"}")
                .andReturn());
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        jdbc.execute("TRUNCATE student CASCADE");
        ApiTestSupport.cleanDatabase(jdbc);
    }

    @Test
    void pasteDryRunApplyAndRepeat() throws Exception {
        String paste = """
                ПІБ\t№ залікової книжки\tE-mail\tФінансування\tПідгрупа
                Тестенко Марія Іванівна\tКІ-0101\tmaria@example.com\tбюджет\t1
                Прикладний Олег\t\t\tконтракт\t2
                Зразкова Ніна
                """;

        bulk(paste, true).andExpect(status().isOk())
                .andExpect(jsonPath("$.dryRun").value(true))
                .andExpect(jsonPath("$.canApply").value(true))
                .andExpect(jsonPath("$.group.code").value("4КІ1"))
                .andExpect(jsonPath("$.created").value(3))
                .andExpect(jsonPath("$.rows[0].line").value(2))
                .andExpect(jsonPath("$.rows[0].action").value("CREATE"))
                .andExpect(jsonPath("$.rows[0].studentId").value(nullValue()));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM student", Long.class)).isZero();

        bulk(paste, false).andExpect(status().isOk())
                .andExpect(jsonPath("$.dryRun").value(false))
                .andExpect(jsonPath("$.created").value(3))
                .andExpect(jsonPath("$.rows[0].studentId").value(notNullValue()));

        mvc.perform(get("/api/admin/groups/{id}/students", ki1).param("on", "2026-09-01").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(3)))
                .andExpect(jsonPath("$[0].student.lastName").value("Зразкова"))
                .andExpect(jsonPath("$[0].student.funding").value(nullValue()))
                .andExpect(jsonPath("$[1].student.lastName").value("Прикладний"))
                .andExpect(jsonPath("$[1].student.funding").value("CONTRACT"))
                .andExpect(jsonPath("$[2].student.shortName").value("Тестенко М. І."))
                .andExpect(jsonPath("$[2].student.status").value("STUDYING"))
                .andExpect(jsonPath("$[2].student.group.code").value("4КІ1"))
                .andExpect(jsonPath("$[2].membership.validFrom").value("2026-09-01"))
                .andExpect(jsonPath("$[2].membership.reason").value("ENROLL"));
        mvc.perform(get("/api/admin/groups/{id}/students", ki1).param("on", "2026-08-31").with(TestJwts.admin()))
                .andExpect(jsonPath("$", hasSize(0)));

        bulk(paste, false).andExpect(status().isOk())
                .andExpect(jsonPath("$.created").value(0))
                .andExpect(jsonPath("$.unchanged").value(3));

        // друга вставка доповнює дані: номер залікової, інша підгрупа
        bulk("Прикладний Олег\t0202\t\tконтракт\t1", false).andExpect(status().isOk())
                .andExpect(jsonPath("$.updated").value(1))
                .andExpect(jsonPath("$.rows[0].changes", hasItem("номер залікової книжки")))
                .andExpect(jsonPath("$.rows[0].changes", hasItem("підгрупа 1")));

        // журнал: склад підгруп на дату
        LocalDate day = LocalDate.of(2026, 10, 5);
        assertThat(contingent.studentsOn(ki1, day)).extracting(StudentRef::lastName)
                .containsExactly("Зразкова", "Прикладний", "Тестенко");
        assertThat(contingent.cohort(ki1, stp, 1, day)).extracting(StudentRef::lastName)
                .containsExactly("Прикладний", "Тестенко");
        assertThat(contingent.cohort(ki1, stp, 2, day)).isEmpty();
        assertThat(contingent.cohort(ki1, stp, 0, day)).hasSize(3);
    }

    @Test
    void pasteWithErrorsSavesNothing() throws Exception {
        String paste = "Тестенко Марія\t0101\nПрикладний\nЗразкова Ніна\t\t\t\t3";

        bulk(paste, true).andExpect(status().isOk())
                .andExpect(jsonPath("$.canApply").value(false))
                .andExpect(jsonPath("$.errors").value(2))
                .andExpect(jsonPath("$.rows[1].action").value("ERROR"))
                .andExpect(jsonPath("$.rows[1].errors[0].column").value("name"))
                .andExpect(jsonPath("$.rows[2].errors[0].message").value("У групі 4КІ1 немає підгрупи 3."));

        bulk(paste, false).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("STUDENT_PASTE_INVALID"))
                .andExpect(jsonPath("$.rows", hasSize(3)))
                .andExpect(jsonPath("$.rows[0].action").value("CREATE"));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM student", Long.class)).isZero();
    }

    @Test
    void pasteRefusesAStudentOfAnotherGroup() throws Exception {
        UUID student = studentId(createInGroup(ki2, "Тестенко", "Марія", "0101", "2026-09-01").andReturn());

        bulk("Тестенко Марія\t0101", false).andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.rows[0].errors[0].message", containsString("4КІ2")));
        assertThat(contingent.studentsOn(ki2, SEP_1)).extracting(StudentRef::id).containsExactly(student);
    }

    @Test
    void pasteReturnsAStudentAfterAnExpulsion() throws Exception {
        UUID student = studentId(createInGroup(ki1, "Тестенко", "Марія", "0101", "2026-09-01").andReturn());
        change(student, "EXPEL", null, "2026-10-01").andExpect(status().isOk());

        bulk("Тестенко Марія\t0101\t\tконтракт", false, "2026-11-02").andExpect(status().isOk())
                .andExpect(jsonPath("$.updated").value(1))
                .andExpect(jsonPath("$.rows[0].changes", hasItem("поновлено в групі")))
                .andExpect(jsonPath("$.rows[0].changes", hasItem("фінансування: контракт")));

        mvc.perform(get("/api/admin/students/{id}", student).param("on", "2026-11-10").with(TestJwts.admin()))
                .andExpect(jsonPath("$.student.status").value("STUDYING"))
                .andExpect(jsonPath("$.student.funding").value("CONTRACT"))
                .andExpect(jsonPath("$.memberships[0].validTo").value("2026-09-30"))
                .andExpect(jsonPath("$.memberships[0].endReason").value("EXPEL"))
                .andExpect(jsonPath("$.memberships[1].reason").value("RETURN"))
                .andExpect(jsonPath("$.memberships[1].orderRef").value("№ 1-к"));
        assertThat(contingent.statusOn(student, LocalDate.of(2026, 10, 15))).isEqualTo(StudentStatus.EXPELLED);
    }

    @Test
    void membershipHistoryDrivesStatusAndRosters() throws Exception {
        UUID student = studentId(createInGroup(ki1, "Тестенко", "Марія", null, "2026-09-01").andReturn());

        change(student, "TRANSFER", ki2, "2026-10-01").andExpect(status().isOk())
                .andExpect(jsonPath("$.memberships", hasSize(2)))
                .andExpect(jsonPath("$.memberships[0].validTo").value("2026-09-30"))
                .andExpect(jsonPath("$.memberships[0].endReason").value("TRANSFER"))
                .andExpect(jsonPath("$.memberships[1].group.code").value("4КІ2"))
                .andExpect(jsonPath("$.memberships[1].reason").value("TRANSFER"));
        change(student, "TRANSFER", ki2, "2026-10-15").andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("TRANSFER_SAME_GROUP"));
        change(student, "LEAVE", null, "2026-11-02").andExpect(status().isOk())
                .andExpect(jsonPath("$.student.status").value("ACADEMIC_LEAVE"))
                .andExpect(jsonPath("$.student.group").value(nullValue()));
        change(student, "EXPEL", null, "2026-11-10").andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("STUDENT_NOT_STUDYING"));
        change(student, "RETURN", ki1, "2026-12-01").andExpect(status().isOk())
                .andExpect(jsonPath("$.memberships[2].reason").value("RETURN"));
        change(student, "ENROLL", ki2, "2026-12-05").andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("STUDENT_ALREADY_STUDYING"))
                .andExpect(jsonPath("$.detail", containsString("4КІ1")));
        change(student, "TRANSFER", null, "2026-12-05").andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("groupId"));
        change(student, "EXPEL", null, "2026-12-15").andExpect(status().isOk());

        assertThat(contingent.statusOn(student, LocalDate.of(2026, 9, 15))).isEqualTo(StudentStatus.STUDYING);
        assertThat(contingent.statusOn(student, LocalDate.of(2026, 11, 20))).isEqualTo(StudentStatus.ACADEMIC_LEAVE);
        assertThat(contingent.statusOn(student, LocalDate.of(2026, 12, 20))).isEqualTo(StudentStatus.EXPELLED);
        assertThat(contingent.studentsOn(ki2, LocalDate.of(2026, 10, 15))).extracting(StudentRef::id)
                .containsExactly(student);
        assertThat(contingent.studentsOn(ki1, LocalDate.of(2026, 10, 15))).isEmpty();
        List<GroupMember> members = contingent.members(ki1, SEP_1, LocalDate.of(2026, 12, 30));
        assertThat(members).extracting(GroupMember::from).containsExactly(SEP_1, LocalDate.of(2026, 12, 1));
        assertThat(members).extracting(GroupMember::to)
                .containsExactly(LocalDate.of(2026, 9, 30), LocalDate.of(2026, 12, 14));
    }

    @Test
    void subgroupsKeepHistoryAndBlockTheCatalog() throws Exception {
        UUID first = studentId(createInGroup(ki1, "Тестенко", "Марія", null, "2026-09-01").andReturn());
        UUID second = studentId(createInGroup(ki1, "Прикладний", "Олег", null, "2026-09-01").andReturn());
        UUID other = studentId(createInGroup(ki2, "Зразкова", "Ніна", null, "2026-09-01").andReturn());

        assign("""
                {"items":[{"studentId":"%s","subgroupNumber":1},{"studentId":"%s","subgroupNumber":2},
                          {"studentId":"%s","disciplineId":"%s","subgroupNumber":2}]}
                """.formatted(first, second, first, english))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(3)))
                .andExpect(jsonPath("$[0].validFrom").value("2026-09-01"));
        assign("{\"from\":\"2026-11-02\",\"items\":[{\"studentId\":\"%s\",\"subgroupNumber\":2}]}".formatted(first))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(4)));
        // повтор тієї самої зміни нічого не додає
        assign("{\"from\":\"2026-11-02\",\"items\":[{\"studentId\":\"%s\",\"subgroupNumber\":2}]}".formatted(first))
                .andExpect(jsonPath("$", hasSize(4)));

        assertThat(contingent.subgroupOf(first, ki1, stp, LocalDate.of(2026, 10, 1))).isEqualTo(OptionalInt.of(1));
        assertThat(contingent.subgroupOf(first, ki1, stp, LocalDate.of(2026, 11, 10))).isEqualTo(OptionalInt.of(2));
        assertThat(contingent.subgroupOf(first, ki1, english, LocalDate.of(2026, 10, 1))).isEqualTo(OptionalInt.of(2));
        assertThat(contingent.subgroupOf(first, ki1, stp, LocalDate.of(2027, 3, 1))).isEmpty();
        assertThat(contingent.subgroupAssignments(semester, ki1)).hasSize(4);
        assertThat(contingent.cohort(ki1, stp, 1, LocalDate.of(2026, 10, 1))).extracting(StudentRef::id)
                .containsExactly(first);
        assertThat(contingent.cohort(ki1, stp, 2, LocalDate.of(2026, 11, 10))).extracting(StudentRef::id)
                .containsExactly(second, first);

        assign("""
                {"items":[{"studentId":"%s","subgroupNumber":1},{"studentId":"%s","subgroupNumber":3},
                          {"studentId":"%s","disciplineId":"%s"}]}
                """.formatted(other, second, second, UUID.randomUUID()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("items[0].studentId"))
                .andExpect(jsonPath("$.errors[0].message", containsString("не навчається в групі 4КІ1")))
                .andExpect(jsonPath("$.errors[1].field").value("items[1].subgroupNumber"))
                .andExpect(jsonPath("$.errors[2].field").value("items[2].disciplineId"));
        assign("{\"from\":\"2027-01-10\",\"items\":[{\"studentId\":\"%s\",\"subgroupNumber\":1}]}".formatted(first))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("from"));

        UUID subgroupOne = jdbc.queryForObject("SELECT id FROM subgroup WHERE group_id = ? AND number = 1", UUID.class,
                ki1);
        mvc.perform(delete("/api/admin/groups/{id}/subgroups/{sid}", ki1, subgroupOne).with(TestJwts.admin()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail", containsString("студенти в підгрупі")));
    }

    @Test
    void studentCrudFundingAndUniqueness() throws Exception {
        UUID student = studentId(create("/api/admin/students",
                "{\"lastName\":\"Тестенко\",\"firstName\":\"Марія\",\"email\":\"Maria@Example.com\"}")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.student.status").value("NOT_ENROLLED"))
                .andReturn());
        create("/api/admin/students", "{\"lastName\":\"Прикладний\",\"firstName\":\"Олег\",\"email\":\"maria@example.com\"}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("email"))
                .andExpect(jsonPath("$.errors[0].message").value("Цей e-mail уже має студент Тестенко М."));
        mvc.perform(put("/api/admin/students/{id}", student).with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"lastName\":\"Тестенко\",\"firstName\":\"Марія\",\"version\":7}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:stale-data"));

        postTo(student, "/funding", "{\"funding\":\"REGIONAL_ORDER\",\"validFrom\":\"2026-09-01\"}")
                .andExpect(status().isOk());
        postTo(student, "/funding", "{\"funding\":\"CONTRACT\",\"validFrom\":\"2026-11-01\"}")
                .andExpect(jsonPath("$.funding", hasSize(2)))
                .andExpect(jsonPath("$.student.funding").value("CONTRACT"));
        postTo(student, "/funding", "{\"funding\":\"OTHER\",\"validFrom\":\"2026-11-01\"}")
                .andExpect(jsonPath("$.funding", hasSize(2)))
                .andExpect(jsonPath("$.funding[1].funding").value("OTHER"));
        mvc.perform(get("/api/admin/students").param("q", "тест").param("on", "2026-10-01").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total").value(1))
                .andExpect(jsonPath("$.items[0].funding").value("REGIONAL_ORDER"));

        mvc.perform(delete("/api/admin/students/{id}", student).with(TestJwts.admin()))
                .andExpect(status().isNoContent());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM student_funding", Long.class)).isZero();
        mvc.perform(get("/api/admin/students/{id}", student).with(TestJwts.admin()))
                .andExpect(status().isNotFound());
    }

    private ResultActions bulk(String text, boolean dryRun) throws Exception {
        return bulk(text, dryRun, "2026-09-01");
    }

    private ResultActions bulk(String text, boolean dryRun, String enrolledOn) throws Exception {
        String body = """
                {"groupId":"%s","enrolledOn":"%s","orderRef":"№ 1-к","text":%s}
                """.formatted(ki1, enrolledOn, json(text));
        return mvc.perform(post("/api/admin/students/bulk").param("dryRun", String.valueOf(dryRun))
                .with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private ResultActions createInGroup(UUID group, String lastName, String firstName, String recordBook,
                                        String enrolledOn) throws Exception {
        String recordBookJson = recordBook == null ? "null" : "\"" + recordBook + "\"";
        return create("/api/admin/groups/" + group + "/students", """
                {"lastName":"%s","firstName":"%s","recordBookNo":%s,"enrolledOn":"%s"}
                """.formatted(lastName, firstName, recordBookJson, enrolledOn))
                .andExpect(status().isCreated());
    }

    private ResultActions change(UUID student, String action, UUID group, String date) throws Exception {
        String groupJson = group == null ? "null" : "\"" + group + "\"";
        return postTo(student, "/memberships", "{\"action\":\"%s\",\"groupId\":%s,\"date\":\"%s\"}"
                .formatted(action, groupJson, date));
    }

    private ResultActions assign(String json) throws Exception {
        return mvc.perform(put("/api/admin/groups/{id}/student-subgroups", ki1).param("semesterId", semester.toString())
                .with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private ResultActions postTo(UUID student, String path, String json) throws Exception {
        return mvc.perform(post("/api/admin/students/" + student + path).with(TestJwts.admin())
                .contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private ResultActions create(String path, String json) throws Exception {
        return mvc.perform(post(path).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON).content(json));
    }

    private static String json(String text) {
        return "\"" + text.replace("\\", "\\\\").replace("\"", "\\\"").replace("\n", "\\n").replace("\t", "\\t") + "\"";
    }

    private static UUID studentId(MvcResult result) throws Exception {
        return UUID.fromString(ApiTestSupport.read(result, "$.student.id"));
    }
}
