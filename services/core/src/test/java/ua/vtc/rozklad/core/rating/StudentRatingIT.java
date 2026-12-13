package ua.vtc.rozklad.core.rating;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasItem;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.awt.Color;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.request.MockMultipartHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.calendar.AcademicYear;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.curator.CuratorFixture;
import ua.vtc.rozklad.core.rating.internal.extra.ExtraProblems;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.shared.security.Roles;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * Extra points and the student forecast over HTTP with PostgreSQL (ROADMAP 3-2a, R-03, S-08): the versioned
 * catalogue; claims with a cleaned photo, the deadline and every refusal; the curator's queue, evidence and
 * decisions with If-Match (428, 409 stale, 409 decided, 404 for another curator, 403 for a student); the forecast
 * from the student's own gradebooks with coefficients and approved points, labelled «прогноз»; simulations with the
 * shortest path, validation and the rate limit; SQL budgets of the reads. Students have generated names only.
 */
@CoreIntegrationTest
class StudentRatingIT {

    private static final String TYPES = "/api/admin/rating/extra-types";
    private static final String CLAIMS = "/api/student/me/rating/claims";
    private static final String QUEUE = "/api/me/curator/claims";
    private static final String RATING = "/api/student/me/rating";
    private static final UUID ME_ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-0000000003a1");
    private static final UUID CLASSMATE_ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-0000000003a2");
    private static final UUID UNLINKED_ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-0000000003a3");
    private static final long FORECAST_BUDGET = 12;
    private static final long CLAIMS_BUDGET = 6;
    private static final long QUEUE_BUDGET = 8;
    private static final long TYPES_BUDGET = 2;
    private static final JsonMapper JSON = JsonMapper.builder().build();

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
    private CuratorFixture fixture;
    private UUID me;
    private UUID classmate;
    private UUID olympiad;
    private UUID volunteering;

    @BeforeEach
    void group() throws Exception {
        clock.stopAt(CuratorFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
        List<UUID> students = fixture.students(fixture.group, 2);
        me = students.get(0);
        classmate = students.get(1);
        jdbc.update("UPDATE student SET account_id = ? WHERE id = ?", ME_ACCOUNT, me);
        jdbc.update("UPDATE student SET account_id = ? WHERE id = ?", CLASSMATE_ACCOUNT, classmate);
        funding(me, "REGIONAL_ORDER");
        JsonNode catalogue = json(mvc.perform(put(TYPES).with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"version": 0, "claimWindowDays": 14, "types": [
                                  {"name": "Призер олімпіади", "points": 3, "evidenceRequired": true},
                                  {"name": "Волонтерство", "description": "Довідка від організації",
                                   "points": 1.5, "evidenceRequired": false}]}"""))
                .andExpect(status().isOk()).andReturn());
        olympiad = UUID.fromString(catalogue.at("/types/0/id").asString());
        volunteering = UUID.fromString(catalogue.at("/types/1/id").asString());
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        jdbc.execute("TRUNCATE rating_extra_evidence, rating_extra_claim, rating_extra_type, rating_coefficient");
        jdbc.update("UPDATE rating_extra_catalogue SET version = 0, claim_window_days = 14, updated_by = NULL");
        fixture.cleanUp();
    }

    // ---- catalogue ----

    @Test
    void theCatalogueIsReplacedWithItsVersionAndKeepsTypesItDrops() throws Exception {
        JsonNode read = json(within(TYPES_BUDGET, get(TYPES).with(TestJwts.admin())));
        assertThat(read.get("version").asLong()).isEqualTo(1);
        assertThat(read.get("updatedBy").asString()).isEqualTo("admin");
        assertThat(read.at("/types/1/points").decimalValue()).isEqualByComparingTo("1.5");

        mvc.perform(put(TYPES).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\": 0, \"claimWindowDays\": 14, \"types\": []}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value(ExtraProblems.TYPES_CHANGED));

        // волонтерство прибрано зі списку: стає неактивним, але лишається для старих заявок
        JsonNode changed = json(mvc.perform(put(TYPES).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"version": 1, "claimWindowDays": 30, "types": [
                                  {"id": "%s", "name": "Призер обласної олімпіади", "points": 4},
                                  {"name": "Спортивні змагання", "points": 2}]}""".formatted(olympiad)))
                .andExpect(status().isOk()).andReturn());
        assertThat(changed.get("version").asLong()).isEqualTo(2);
        assertThat(changed.get("claimWindowDays").asInt()).isEqualTo(30);
        assertThat(changed.at("/types/0/name").asString()).isEqualTo("Призер обласної олімпіади");
        assertThat(changed.at("/types/2/id").asString()).isEqualTo(volunteering.toString());
        assertThat(changed.at("/types/2/active").asBoolean()).isFalse();

        JsonNode student = json(mvc.perform(get(RATING + "/extra-types").with(meJwt()))
                .andExpect(status().isOk()).andReturn());
        assertThat(student.get("types")).hasSize(2);
        assertThat(student.toString()).doesNotContain(volunteering.toString());
    }

    @Test
    void anInvalidCatalogueIsRefusedFieldByField() throws Exception {
        mvc.perform(put(TYPES).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"version": 1, "claimWindowDays": 400, "types": [
                                  {"name": "Олімпіада", "points": 0},
                                  {"name": " олімпіада ", "points": 1.234},
                                  {"id": "%s", "name": "", "points": 101}]}""".formatted(UUID.randomUUID())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[*].field", hasItem("claimWindowDays")))
                .andExpect(jsonPath("$.errors[*].field", hasItem("types[0].points")))
                .andExpect(jsonPath("$.errors[*].field", hasItem("types[1].name")))
                .andExpect(jsonPath("$.errors[*].field", hasItem("types[1].points")))
                .andExpect(jsonPath("$.errors[*].field", hasItem("types[2].id")))
                .andExpect(jsonPath("$.errors[*].field", hasItem("types[2].name")));
        mvc.perform(get(TYPES).with(TestJwts.teacher())).andExpect(status().isForbidden());
    }

    // ---- claims ----

    @Test
    void aClaimWithAPhotoIsStoredCleanedAndOnlyItsStudentAndCuratorOpenTheFile() throws Exception {
        MvcResult created = mvc.perform(claim(olympiad, "Друге місце в обласній олімпіаді", "2026-11-10",
                        photo("IMG_2001.JPG")).with(meJwt()))
                .andExpect(status().isCreated())
                .andExpect(header().string(HttpHeaders.ETAG, "\"0\""))
                .andReturn();
        JsonNode claim = json(created);
        UUID id = UUID.fromString(claim.get("id").asString());
        assertThat(claim.get("status").asString()).isEqualTo("SUBMITTED");
        assertThat(claim.get("points").decimalValue()).isEqualByComparingTo("3");
        assertThat(claim.at("/type/name").asString()).isEqualTo("Призер олімпіади");
        assertThat(claim.at("/semester/id").asString()).isEqualTo(fixture.semester.getId().toString());
        assertThat(claim.at("/group/code").asString()).isEqualTo("4КІ1");
        assertThat(claim.at("/evidence/contentType").asString()).isEqualTo("image/jpeg");
        assertThat(claim.at("/evidence/fileName").asString()).isEqualTo("IMG_2001.jpg");
        byte[] stored = jdbc.queryForObject("SELECT content FROM rating_extra_evidence WHERE claim_id = ?",
                byte[].class, id);
        assertThat(new String(stored, StandardCharsets.ISO_8859_1)).doesNotContain("Exif", "GPS");

        JsonNode mine = json(within(CLAIMS_BUDGET, get(CLAIMS).with(meJwt())));
        assertThat(mine.get("items")).hasSize(1);
        assertThat(mine.at("/items/0/student").isNull()).isTrue();

        MvcResult file = mvc.perform(get(CLAIMS + "/" + id + "/evidence").with(meJwt()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, "image/jpeg"))
                .andExpect(header().string("X-Content-Type-Options", "nosniff"))
                .andReturn();
        assertThat(file.getResponse().getContentAsByteArray()).isEqualTo(stored);
        assertThat(file.getResponse().getHeader(HttpHeaders.CACHE_CONTROL)).contains("no-store");

        mvc.perform(get(CLAIMS + "/" + id + "/evidence").with(classmateJwt())).andExpect(status().isNotFound());
        mvc.perform(get(CLAIMS).with(classmateJwt())).andExpect(jsonPath("$.items").isEmpty());
        mvc.perform(get(QUEUE + "/" + id + "/evidence").with(fixture.curatorJwt())).andExpect(status().isOk());
        mvc.perform(get(QUEUE + "/" + id + "/evidence").with(TestJwts.admin())).andExpect(status().isOk());
        mvc.perform(get(QUEUE + "/" + id + "/evidence").with(fixture.otherCuratorJwt()))
                .andExpect(status().isNotFound());
        mvc.perform(get(QUEUE + "/" + id + "/evidence").with(fixture.strangerJwt())).andExpect(status().isNotFound());
    }

    @Test
    void aClaimIsRefusedForEveryBadField() throws Exception {
        mvc.perform(claim(null, " ", null, null).with(meJwt()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[*].field", hasItem("typeId")))
                .andExpect(jsonPath("$.errors[*].field", hasItem("title")))
                .andExpect(jsonPath("$.errors[*].field", hasItem("achievedOn")));
        mvc.perform(claim(olympiad, "Без доказу", "2026-11-10", null).with(meJwt()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("evidence"));
        mvc.perform(claim(volunteering, "Завтрашня подія", "2026-11-21", null).with(meJwt()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("achievedOn"));
        mvc.perform(claim(UUID.randomUUID(), "Невідомий вид", "2026-11-10", null).with(meJwt()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("typeId"));
        // літо між семестрами
        mvc.perform(claim(volunteering, "Табір", "2026-08-15", null).with(meJwt()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value(ExtraProblems.OUTSIDE_SEMESTER));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM rating_extra_claim", Integer.class)).isZero();
    }

    @Test
    void theEvidenceMustBeASmallRealPictureOrPdf() throws Exception {
        MockMultipartFile text = new MockMultipartFile("evidence", "photo.jpg", "image/jpeg",
                "<html>not a photo</html>".getBytes(StandardCharsets.UTF_8));
        mvc.perform(claim(olympiad, "Підробка", "2026-11-10", text).with(meJwt()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value(ExtraProblems.EVIDENCE_UNSUPPORTED));
        byte[] large = new byte[RatingExtraEvidence.MAX_BYTES + 1];
        System.arraycopy("%PDF-".getBytes(StandardCharsets.US_ASCII), 0, large, 0, 5);
        mvc.perform(claim(olympiad, "Завеликий", "2026-11-10",
                        new MockMultipartFile("evidence", "big.pdf", "application/pdf", large)).with(meJwt()))
                .andExpect(status().isPayloadTooLarge())
                .andExpect(jsonPath("$.code").value(ExtraProblems.EVIDENCE_TOO_LARGE));
        byte[] pdf = "%PDF-1.4\n%%EOF".getBytes(StandardCharsets.US_ASCII);
        mvc.perform(claim(olympiad, "Диплом", "2026-11-10",
                        new MockMultipartFile("evidence", "диплом.pdf", "application/octet-stream", pdf)).with(meJwt()))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.evidence.contentType").value("application/pdf"));
    }

    @Test
    void claimsForASemesterCloseAfterItsWindow() throws Exception {
        Semester spring = transaction.execute(status -> {
            AcademicYear year = new AcademicYear("2025/2026", LocalDate.of(2025, 9, 1), LocalDate.of(2026, 6, 30));
            entityManager.persist(year);
            Semester semester = new Semester(year.getId(), 2, "II семестр 2025/2026", LocalDate.of(2026, 1, 12),
                    LocalDate.of(2026, 6, 30));
            entityManager.persist(semester);
            return semester;
        });
        mvc.perform(claim(volunteering, "Весняна акція", "2026-05-20", null).with(meJwt()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value(ExtraProblems.DEADLINE_PASSED))
                .andExpect(jsonPath("$.lastDay").value("2026-07-14"));

        jdbc.update("UPDATE rating_extra_catalogue SET claim_window_days = 180");
        mvc.perform(claim(volunteering, "Весняна акція", "2026-05-20", null).with(meJwt()))
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.semester.id").value(spring.getId().toString()))
                .andExpect(jsonPath("$.group.code").value("4КІ1"))
                .andExpect(jsonPath("$.evidence").isEmpty());
    }

    @Test
    void aStudentHasAtMostTenClaimsOfASemesterWaitingAtOnce() throws Exception {
        UUID first = null;
        for (int i = 0; i < 10; i++) {
            UUID id = submit(volunteering, "Акція " + i, "2026-10-20");
            first = first == null ? id : first;
        }
        mvc.perform(claim(volunteering, "Одинадцята", "2026-10-20", null).with(meJwt()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value(ExtraProblems.TOO_MANY_OPEN))
                .andExpect(jsonPath("$.max").value(10));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM rating_extra_claim", Integer.class)).isEqualTo(10);

        // a decision frees a place
        approve(first);
        submit(volunteering, "Одинадцята", "2026-10-20");
    }

    @Test
    void aStudentOutsideEveryGroupOrWithoutALinkedStudentCannotClaim() throws Exception {
        fixture.leave(me, LocalDate.of(2026, 11, 1));
        mvc.perform(claim(volunteering, "Акція", "2026-10-20", null).with(meJwt()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value(ExtraProblems.NO_GROUP));
        mvc.perform(get(RATING).with(TestJwts.user(UNLINKED_ACCOUNT, "nobody", Roles.STUDENT)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCOUNT_NOT_LINKED_TO_STUDENT"));
    }

    // ---- curator ----

    @Test
    void theCuratorSeesOwnGroupsClaimsAndDecidesEachOnceWithIfMatch() throws Exception {
        UUID first = submit(volunteering, "Прибирання парку", "2026-10-03");
        UUID second = submit(volunteering, "Допомога бібліотеці", "2026-10-10");
        UUID foreign = otherGroupClaim();

        JsonNode queue = json(within(QUEUE_BUDGET, get(QUEUE).with(fixture.curatorJwt())));
        assertThat(queue.get("pending").asInt()).isEqualTo(2);
        assertThat(queue.get("items")).hasSize(2);
        assertThat(queue.at("/items/0/id").asString()).isEqualTo(second.toString());
        assertThat(queue.at("/items/0/student/id").asString()).isEqualTo(me.toString());
        assertThat(queue.at("/items/0/student/shortName").asString()).startsWith("Тестенко");
        assertThat(queue.toString()).doesNotContain(foreign.toString());
        mvc.perform(get(QUEUE).with(fixture.strangerJwt())).andExpect(jsonPath("$.items").isEmpty());
        mvc.perform(get(QUEUE).param("status", "SUBMITTED").with(TestJwts.admin()))
                .andExpect(jsonPath("$.items.length()").value(3));
        mvc.perform(get(QUEUE).param("status", "APPROVED").with(fixture.curatorJwt()))
                .andExpect(jsonPath("$.items").isEmpty());

        String approve = QUEUE + "/" + first + "/approve";
        mvc.perform(post(approve).with(fixture.curatorJwt()))
                .andExpect(status().isPreconditionRequired())
                .andExpect(jsonPath("$.code").value(ExtraProblems.IF_MATCH_REQUIRED));
        mvc.perform(post(approve).header(HttpHeaders.IF_MATCH, "\"7\"").with(fixture.curatorJwt()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value(ExtraProblems.CLAIM_CHANGED));
        mvc.perform(post(approve).header(HttpHeaders.IF_MATCH, "\"0\"").with(fixture.otherCuratorJwt()))
                .andExpect(status().isNotFound());
        // студент не погоджує власну заявку: /api/me/** не для ролі STUDENT
        mvc.perform(post(approve).header(HttpHeaders.IF_MATCH, "\"0\"").with(meJwt()))
                .andExpect(status().isForbidden());

        mvc.perform(post(approve).header(HttpHeaders.IF_MATCH, "\"0\"").with(fixture.curatorJwt())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"note\": \"Молодець\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ETAG, "\"1\""))
                .andExpect(jsonPath("$.status").value("APPROVED"))
                .andExpect(jsonPath("$.decisionNote").value("Молодець"))
                .andExpect(jsonPath("$.decidedBy").value("Кренцін М.Д."));
        mvc.perform(post(approve).header(HttpHeaders.IF_MATCH, "\"1\"").with(fixture.curatorJwt()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value(ExtraProblems.CLAIM_DECIDED));

        String reject = QUEUE + "/" + second + "/reject";
        mvc.perform(post(reject).header(HttpHeaders.IF_MATCH, "\"0\"").with(fixture.curatorJwt()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("note"));
        mvc.perform(post(reject).header(HttpHeaders.IF_MATCH, "\"0\"").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"note\": \"Немає підтвердження\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("REJECTED"))
                .andExpect(jsonPath("$.decidedBy").value("Адміністратор"));

        mvc.perform(get(CLAIMS).with(meJwt()))
                .andExpect(jsonPath("$.items[0].decisionNote").value("Немає підтвердження"))
                .andExpect(jsonPath("$.items[1].status").value("APPROVED"));
    }

    // ---- forecast ----

    @Test
    void theForecastScoresOwnGradebooksWithCoefficientsAndApprovedPointsOnly() throws Exception {
        grades();
        approve(submit(olympiadWithoutEvidence(), "Олімпіада", "2026-10-20"));
        submit(volunteering, "Ще не погоджено", "2026-11-02");

        JsonNode forecast = json(within(FORECAST_BUDGET, get(RATING).with(meJwt())));

        assertThat(forecast.get("label").asString()).isEqualTo("прогноз");
        assertThat(forecast.get("asOf").asString()).isEqualTo("2026-11-20");
        assertThat(forecast.at("/semester/id").asString()).isEqualTo(fixture.semester.getId().toString());
        assertThat(forecast.get("funding").asString()).isEqualTo("REGIONAL_ORDER");
        assertThat(forecast.get("fundingEligible").asBoolean()).isTrue();
        // СТП: 5 і 4 → 4,5 → 5 (×0,6); НДКС: 3 і 3 → 3 (×1); (3 + 3) / 1,6 = 3,75 → 67,5; +3 погоджених = 70,5
        assertThat(forecast.at("/score/average").decimalValue()).isEqualByComparingTo("3.75");
        assertThat(forecast.at("/score/academic").decimalValue()).isEqualByComparingTo("67.5");
        assertThat(forecast.at("/score/extraApplied").decimalValue()).isEqualByComparingTo("3");
        assertThat(forecast.at("/score/total").decimalValue()).isEqualByComparingTo("70.5");
        assertThat(forecast.at("/score/admitted").asBoolean()).isTrue();
        assertThat(forecast.at("/extras/pending").decimalValue()).isEqualByComparingTo("1.5");
        assertThat(forecast.at("/extras/pendingCount").asInt()).isEqualTo(1);
        JsonNode ndks = forecast.at("/disciplines/0");
        assertThat(ndks.at("/discipline/shortName").asString()).isEqualTo("НДКС");
        assertThat(ndks.get("source").asString()).isEqualTo("AVERAGE");
        assertThat(ndks.get("grade").asInt()).isEqualTo(3);
        assertThat(ndks.get("coefficient").decimalValue()).isEqualByComparingTo("1");
        JsonNode stp = forecast.at("/disciplines/1");
        assertThat(stp.get("grade").asInt()).isEqualTo(5);
        assertThat(stp.get("coefficient").decimalValue()).isEqualByComparingTo("0.6");
        assertThat(stp.get("weighted").decimalValue()).isEqualByComparingTo("3");
        assertThat(forecast.toString()).doesNotContain(classmate.toString(), "Прикладний");
    }

    @Test
    void aContractStudentIsTold() throws Exception {
        grades();
        funding(me, "CONTRACT", LocalDate.of(2026, 10, 1));

        mvc.perform(get(RATING).with(meJwt()))
                .andExpect(jsonPath("$.funding").value("CONTRACT"))
                .andExpect(jsonPath("$.fundingEligible").value(false))
                .andExpect(jsonPath("$.score.admitted").value(false))
                .andExpect(jsonPath("$.score.exclusions[0]").value("FUNDING"));
        mvc.perform(get(RATING).param("semesterId", UUID.randomUUID().toString()).with(meJwt()))
                .andExpect(status().isNotFound());
    }

    @Test
    void aSimulationTriesGradesAndFindsTheShortestPath() throws Exception {
        grades();
        JsonNode tried = json(mvc.perform(simulate("""
                        {"grades": [{"gradebookId": "%s", "grade": 5}], "extraPoints": 12}"""
                        .formatted(fixture.ndksBook))).andExpect(status().isOk()).andReturn());
        // (3 + 5) / 1,6 = 5 → 90; додаткові 12 обрізаються до 10 → 100
        assertThat(tried.at("/forecast/score/total").decimalValue()).isEqualByComparingTo("100");
        assertThat(tried.at("/forecast/score/extraRaw").decimalValue()).isEqualByComparingTo("12");
        assertThat(tried.at("/forecast/disciplines/0/source").asString()).isEqualTo("SIMULATED");
        assertThat(tried.get("path").isNull()).isTrue();

        JsonNode path = json(mvc.perform(simulate("{\"target\": 75}")).andExpect(status().isOk()).andReturn());
        // найважча НДКС (×1): 3 → 4 дає (3 + 4) / 1,6 × 18 = 78,75
        assertThat(path.at("/path/reachable").asBoolean()).isTrue();
        assertThat(path.at("/path/steps")).hasSize(1);
        assertThat(path.at("/path/steps/0/gradebookId").asString()).isEqualTo(fixture.ndksBook.toString());
        assertThat(path.at("/path/steps/0/fromGrade").asInt()).isEqualTo(3);
        assertThat(path.at("/path/steps/0/toGrade").asInt()).isEqualTo(4);
        assertThat(path.at("/path/total").decimalValue()).isEqualByComparingTo("78.75");

        UUID foreignBook = fixture.gradebook(fixture.otherGroup, fixture.stp);
        mvc.perform(simulate("""
                        {"grades": [{"gradebookId": "%s", "grade": 5}, {"gradebookId": "%s", "grade": 7}],
                         "extraPoints": -1, "target": 150}""".formatted(foreignBook, fixture.stpBook)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[*].field", hasItem("grades[0].gradebookId")))
                .andExpect(jsonPath("$.errors[*].field", hasItem("grades[1].grade")))
                .andExpect(jsonPath("$.errors[*].field", hasItem("extraPoints")))
                .andExpect(jsonPath("$.errors[*].field", hasItem("target")));
    }

    @Test
    void simulationsAreRateLimited() throws Exception {
        for (int i = 0; i < 60; i++) {
            mvc.perform(simulate("{}")).andExpect(status().isOk());
        }
        mvc.perform(simulate("{}"))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().exists(HttpHeaders.RETRY_AFTER))
                .andExpect(jsonPath("$.code").value(ExtraProblems.SIMULATION_LIMIT));
        mvc.perform(post(RATING + "/simulate").with(classmateJwt()).contentType(MediaType.APPLICATION_JSON)
                .content("{}")).andExpect(status().isOk());
    }

    // ---- helpers ----

    private void grades() {
        jdbc.update("""
                INSERT INTO rating_coefficient (id, semester_id, specialty_id, course, discipline_id, coefficient,
                                                created_at, updated_at, version)
                SELECT ?, ?, sg.specialty_id, sg.course, ?, 0.6, now(), now(), 0 FROM student_group sg WHERE sg.id = ?""",
                Ids.newId(), fixture.semester.getId(), fixture.stp.getId(), fixture.group.getId());
        fixture.cell(fixture.lesson(fixture.stpBook, LocalDate.of(2026, 10, 5), 1), me, 5, null);
        fixture.cell(fixture.lesson(fixture.stpBook, LocalDate.of(2026, 10, 12), 1), me, 4, null);
        fixture.cell(fixture.lesson(fixture.ndksBook, LocalDate.of(2026, 10, 6), 1), me, 3, null);
        fixture.cell(fixture.lesson(fixture.ndksBook, LocalDate.of(2026, 10, 13), 1), me, 3, null);
        // однокурсник: його оцінки на прогноз не впливають
        fixture.cell(fixture.lesson(fixture.ndksBook, LocalDate.of(2026, 10, 6), 1), classmate, 1, null);
    }

    private UUID olympiadWithoutEvidence() {
        jdbc.update("UPDATE rating_extra_type SET evidence_required = false WHERE id = ?", olympiad);
        return olympiad;
    }

    private void funding(UUID student, String funding) {
        funding(student, funding, fixture.semester.getStartsOn());
    }

    private void funding(UUID student, String funding, LocalDate from) {
        Timestamp now = Timestamp.from(CuratorFixture.NOW);
        jdbc.update("""
                INSERT INTO student_funding (id, student_id, funding, valid_from, created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, ?, 0)""", Ids.newId(), student, funding, from, now, now);
    }

    private UUID submit(UUID type, String title, String achievedOn) throws Exception {
        return UUID.fromString(json(mvc.perform(claim(type, title, achievedOn, null).with(meJwt()))
                .andExpect(status().isCreated()).andReturn()).get("id").asString());
    }

    private void approve(UUID claim) throws Exception {
        mvc.perform(post(QUEUE + "/" + claim + "/approve").header(HttpHeaders.IF_MATCH, "\"0\"")
                .with(fixture.curatorJwt())).andExpect(status().isOk());
    }

    private UUID otherGroupClaim() {
        UUID student = fixture.students(fixture.otherGroup, 1).getFirst();
        UUID id = Ids.newId();
        Timestamp now = Timestamp.from(CuratorFixture.NOW);
        jdbc.update("""
                INSERT INTO rating_extra_claim (id, student_id, group_id, semester_id, type_id, points, title,
                                                achieved_on, status, created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, 1.5, 'Чужа заявка', ?, 'SUBMITTED', ?, ?, 0)""", id, student,
                fixture.otherGroup.getId(), fixture.semester.getId(), volunteering, LocalDate.of(2026, 10, 1), now,
                now);
        return id;
    }

    private MockMultipartHttpServletRequestBuilder claim(UUID type, String title, String achievedOn, MockMultipartFile file) {
        var request = multipart(CLAIMS);
        if (file != null) {
            request.file(file);
        }
        if (type != null) {
            request.param("typeId", type.toString());
        }
        if (title != null) {
            request.param("title", title);
        }
        if (achievedOn != null) {
            request.param("achievedOn", achievedOn);
        }
        return request;
    }

    private MockHttpServletRequestBuilder simulate(String body) {
        return post(RATING + "/simulate").with(meJwt()).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private String within(long budget, MockHttpServletRequestBuilder request) {
        MvcResult[] result = new MvcResult[1];
        long statements = StatementCounter.count(() -> {
            try {
                result[0] = mvc.perform(request).andExpect(status().isOk()).andReturn();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(statements).as("statements").isLessThanOrEqualTo(budget);
        try {
            return result[0].getResponse().getContentAsString(StandardCharsets.UTF_8);
        } catch (java.io.UnsupportedEncodingException e) {
            throw new IllegalStateException(e);
        }
    }

    private static JsonNode json(MvcResult result) throws Exception {
        return JSON.readTree(result.getResponse().getContentAsString(StandardCharsets.UTF_8));
    }

    private static JsonNode json(String body) {
        return JSON.readTree(body);
    }

    private static JwtRequestPostProcessor meJwt() {
        return TestJwts.user(ME_ACCOUNT, "student-me", Roles.STUDENT);
    }

    private static JwtRequestPostProcessor classmateJwt() {
        return TestJwts.user(CLASSMATE_ACCOUNT, "student-classmate", Roles.STUDENT);
    }

    /** A JPEG phone photo with an EXIF segment holding a GPS-like text right after SOI. */
    private static MockMultipartFile photo(String name) throws IOException {
        BufferedImage image = new BufferedImage(60, 40, BufferedImage.TYPE_INT_RGB);
        Graphics2D g = image.createGraphics();
        g.setColor(Color.ORANGE);
        g.fillRect(0, 0, 60, 40);
        g.dispose();
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ImageIO.write(image, "jpeg", out);
        byte[] jpeg = out.toByteArray();
        byte[] body = "Exif\0\0MM\0*\0\0\0\u0008\0\0\0\0\0\0GPS 49.23N 28.46E"
                .getBytes(StandardCharsets.ISO_8859_1);
        int length = body.length + 2;
        byte[] segment = new byte[body.length + 4];
        segment[0] = (byte) 0xFF;
        segment[1] = (byte) 0xE1;
        segment[2] = (byte) (length >>> 8);
        segment[3] = (byte) length;
        System.arraycopy(body, 0, segment, 4, body.length);
        byte[] photo = Arrays.copyOf(jpeg, jpeg.length + segment.length);
        System.arraycopy(segment, 0, photo, 2, segment.length);
        System.arraycopy(jpeg, 2, photo, 2 + segment.length, jpeg.length - 2);
        return new MockMultipartFile("evidence", name, "image/jpeg", photo);
    }
}
