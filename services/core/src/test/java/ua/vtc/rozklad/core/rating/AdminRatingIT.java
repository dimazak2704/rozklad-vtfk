package ua.vtc.rozklad.core.rating;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.util.LinkedMultiValueMap;
import org.springframework.util.MultiValueMap;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.core.calendar.AcademicYear;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.contingent.Funding;
import ua.vtc.rozklad.core.journal.Gradebook;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalGradeScales;
import ua.vtc.rozklad.core.rating.internal.RatingCoefficientService;
import ua.vtc.rozklad.core.rating.internal.RatingEngine;
import ua.vtc.rozklad.core.rating.internal.RatingEngine.GradebookResult;
import ua.vtc.rozklad.core.rating.internal.RatingEngine.StudentResults;
import ua.vtc.rozklad.core.rating.internal.RatingSchemeService;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * {@code /api/admin/rating/**} over HTTP with PostgreSQL (R-01): the stored default formula, a whole-formula PUT
 * with its version (409 when stale), the 90% academic invariant and other invalid values as 400 field errors; the
 * coefficients of a semester × specialty × course (the cohort's gradebook disciplines with 1.0, stored rows with
 * their own versions, the previous semester's values, 409 per row, removal back to 1.0, 400/404 for bad input);
 * {@link RatingQueries#coefficient} and the engine on stored data; SQL budgets of the reads.
 */
@CoreIntegrationTest
class AdminRatingIT {

    private static final String SCHEME = "/api/admin/rating/scheme";
    private static final String COEFFICIENTS = "/api/admin/rating/coefficients";

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private JsonMapper json;

    @Autowired
    private RatingQueries ratingQueries;

    @Autowired
    private RatingSchemeService schemes;

    @Autowired
    private RatingCoefficientService coefficientService;

    @Autowired
    private RatingEngine engine;

    @Autowired
    private JournalGradeScales scales;

    private MockMvc mvc;
    private ScheduleFixture schedule;
    private String defaultConfig;
    private Semester semester;
    private Semester previous;
    private StudentGroup first;
    private StudentGroup second;
    private Discipline programming;
    private Discipline language;
    private Discipline history;
    private UUID languageBook;

    @BeforeEach
    void cohort() {
        mvc = ApiTestSupport.mockMvc(context);
        defaultConfig = jdbc.queryForObject("SELECT config::text FROM rating_scheme", String.class);
        schedule = new ScheduleFixture(transaction, entityManager, jdbc);
        semester = schedule.semester();
        previous = transaction.execute(status -> {
            AcademicYear year = new AcademicYear("2025/2026", LocalDate.of(2025, 9, 1), LocalDate.of(2026, 6, 30));
            entityManager.persist(year);
            Semester spring = new Semester(year.getId(), 2, "II семестр 2025/2026", LocalDate.of(2026, 1, 12),
                    LocalDate.of(2026, 6, 30));
            entityManager.persist(spring);
            return spring;
        });
        first = schedule.group("9ТС1", 4);
        second = schedule.group("9ТС2", 4);
        StudentGroup otherCourse = schedule.group("8ТС1", 3);
        programming = schedule.discipline("ПРГ", "Програмування мікроконтролерів");
        language = schedule.discipline("УМ", "Українська мова");
        history = schedule.discipline("ІУ", "Історія України");
        Discipline unrelated = schedule.discipline("ФК", "Фізична культура");
        gradebook(first, programming);
        languageBook = gradebook(second, language);
        gradebook(otherCourse, unrelated);
        jdbc.update("UPDATE gradebook SET grade_scale = 'TWELVE' WHERE id = ?", languageBook);
    }

    @AfterEach
    void cleanUp() {
        jdbc.update("UPDATE rating_scheme SET config = CAST(? AS jsonb), version = 0, updated_by = NULL",
                defaultConfig);
        schedule.cleanUp();
    }

    // ---- formula ----

    @Test
    void theStoredDefaultIsTheSchemeDefaultWithTheJournalConversionTable() throws Exception {
        scheme().andExpect(status().isOk())
                .andExpect(jsonPath("$.scheme.academicMax").value(90))
                .andExpect(jsonPath("$.scheme.extraCap").value(10))
                .andExpect(jsonPath("$.scheme.totalCap").value(100))
                .andExpect(jsonPath("$.scheme.notCertified").value("ZERO"))
                .andExpect(jsonPath("$.scheme.credit").value("EXCLUDE"))
                .andExpect(jsonPath("$.scheme.admission.fundings", contains("REGIONAL_ORDER")))
                .andExpect(jsonPath("$.scheme.limits.rounding").value("FLOOR"))
                .andExpect(jsonPath("$.scheme.tieBreak", contains("ACADEMIC", "EXTRA_RAW")))
                .andExpect(jsonPath("$.conversion.twelve[0].from").value(1))
                .andExpect(jsonPath("$.conversion.twelve[0].value").value(2))
                .andExpect(jsonPath("$.conversion.twelve[3].from").value(10))
                .andExpect(jsonPath("$.fivePointMax").value(5))
                .andExpect(jsonPath("$.version").value(0));
        assertThat(ratingQueries.scheme()).usingRecursiveComparison()
                .withComparatorForType(BigDecimal::compareTo, BigDecimal.class).isEqualTo(RatingScheme.DEFAULT);
    }

    @Test
    void theFormulaIsReplacedWholeWithItsVersionAndAStaleOneIs409() throws Exception {
        String changed = schemeJson("\"academicMax\": 95, \"extraCap\": 5, \"notCertified\": \"EXCLUDE\"");
        putScheme(changed, 1).andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("RATING_SCHEME_CHANGED"))
                .andExpect(jsonPath("$.detail").value(
                        "Формулу рейтингу щойно змінив інший адміністратор. Оновіть сторінку та повторіть дію."));

        putScheme(changed, 0).andExpect(status().isOk())
                .andExpect(jsonPath("$.scheme.academicMax").value(95))
                .andExpect(jsonPath("$.scheme.extraCap").value(5))
                .andExpect(jsonPath("$.scheme.notCertified").value("EXCLUDE"))
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.updatedBy").value("admin"));
        putScheme(changed, 0).andExpect(status().isConflict());

        RatingScheme stored = ratingQueries.scheme();
        assertThat(stored.academicMax()).isEqualByComparingTo("95");
        assertThat(stored.notCertified()).isEqualTo(RatingScheme.NotCertifiedPolicy.EXCLUDE);
        scheme().andExpect(jsonPath("$.version").value(1));
    }

    @Test
    void aFormulaBreakingTheNinetyPercentRuleOrMissingValuesIs400AndNothingChanges() throws Exception {
        putScheme(schemeJson("\"academicMax\": 80, \"extraCap\": 20"), 0).andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("scheme.academicMax"))
                .andExpect(jsonPath("$.errors[0].message").value("Успішність має становити щонайменше 90% "
                        + "рейтингового бала, а зараз — 80%. Збільште бал успішності або зменште додаткові бали."));
        putScheme(schemeJson("\"limits\": {\"scholarshipPercent\": 40, \"specialPercent\": 50, "
                + "\"specialInsideScholarship\": true, \"rounding\": \"FLOOR\", \"base\": \"ELIGIBLE\"}, "
                + "\"tieBreak\": [\"ACADEMIC\", \"ACADEMIC\"], \"credit\": null"), 0)
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[*].field", hasItem("scheme.limits.specialPercent")))
                .andExpect(jsonPath("$.errors[*].field", hasItem("scheme.tieBreak")))
                .andExpect(jsonPath("$.errors[*].field", hasItem("scheme.credit")));
        mvc.perform(put(SCHEME).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"version\": 0}")).andExpect(status().isBadRequest());
        mvc.perform(put(SCHEME).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"scheme\": " + schemeJson("\"credit\": \"SOMETIMES\"") + ", \"version\": 0}"))
                .andExpect(status().isBadRequest());

        scheme().andExpect(jsonPath("$.version").value(0)).andExpect(jsonPath("$.scheme.academicMax").value(90));
    }

    @Test
    void onlyAdminReachesTheRatingSettings() throws Exception {
        mvc.perform(get(SCHEME)).andExpect(status().isUnauthorized());
        mvc.perform(get(SCHEME).with(TestJwts.teacher())).andExpect(status().isForbidden());
        mvc.perform(get(COEFFICIENTS).with(TestJwts.teacher()).param("semesterId", semester.getId().toString())
                .param("specialtyId", first.getSpecialtyId().toString()).param("course", "4"))
                .andExpect(status().isForbidden());
    }

    // ---- coefficients ----

    @Test
    void theCohortListsItsGradebookDisciplinesAtOnePointZero() throws Exception {
        coefficients().andExpect(status().isOk())
                .andExpect(jsonPath("$.semester.id").value(semester.getId().toString()))
                .andExpect(jsonPath("$.specialty.letters").value("ТС"))
                .andExpect(jsonPath("$.course").value(4))
                .andExpect(jsonPath("$.groups[*].code", contains("9ТС1", "9ТС2")))
                .andExpect(jsonPath("$.previous").value(nullValue()))
                .andExpect(jsonPath("$.defaultCoefficient").value(1))
                // by name: «Програмування…», «Українська мова»; the 3rd course's discipline is not here
                .andExpect(jsonPath("$.rows[*].discipline.name",
                        contains("Програмування мікроконтролерів", "Українська мова")))
                .andExpect(jsonPath("$.rows[0].coefficient").value(1))
                .andExpect(jsonPath("$.rows[0].stored").value(false))
                .andExpect(jsonPath("$.rows[0].version").value(nullValue()))
                .andExpect(jsonPath("$.rows[0].inGradebooks").value(true));
    }

    @Test
    void rowsAreCreatedChangedAndRemovedEachWithItsOwnVersion() throws Exception {
        putCoefficients(row(programming, "0.6", null), row(history, "0.4", null))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.rows[*].discipline.name",
                        contains("Історія України", "Програмування мікроконтролерів", "Українська мова")))
                .andExpect(jsonPath("$.rows[0].coefficient").value(0.4))
                .andExpect(jsonPath("$.rows[0].stored").value(true))
                .andExpect(jsonPath("$.rows[0].version").value(0))
                .andExpect(jsonPath("$.rows[0].inGradebooks").value(false))
                .andExpect(jsonPath("$.rows[0].updatedBy").value("admin"))
                .andExpect(jsonPath("$.rows[1].coefficient").value(0.6))
                .andExpect(jsonPath("$.rows[2].coefficient").value(1));

        // the same value again changes nothing; a new value bumps only that row
        putCoefficients(row(programming, "0.600", 0L), row(history, "0.45", 0L)).andExpect(status().isOk())
                .andExpect(jsonPath("$.rows[0].coefficient").value(0.45))
                .andExpect(jsonPath("$.rows[0].version").value(1))
                .andExpect(jsonPath("$.rows[1].version").value(0));

        // removal: the discipline weighs 1.0 again and the row without a gradebook leaves the list
        putCoefficients(row(history, null, 1L)).andExpect(status().isOk())
                .andExpect(jsonPath("$.rows[*].discipline.name",
                        contains("Програмування мікроконтролерів", "Українська мова")));

        RatingCoefficients stored = ratingQueries.coefficient(semester.getId(), first.getSpecialtyId(), 4);
        assertThat(stored.stored()).containsOnlyKeys(programming.getId());
        assertThat(stored.of(programming.getId())).isEqualByComparingTo("0.6");
        assertThat(stored.of(history.getId())).isEqualByComparingTo("1");
        assertThat(ratingQueries.coefficient(semester.getId(), first.getSpecialtyId(), 3).stored()).isEmpty();
        assertThat(ratingQueries.coefficient(UUID.randomUUID(), UUID.randomUUID(), 4).stored()).isEmpty();
    }

    @Test
    void aStaleRowIs409NamingTheDisciplineAndTheWholePutIsRolledBack() throws Exception {
        putCoefficients(row(programming, "0.6", null)).andExpect(status().isOk());

        // another admin created the row meanwhile: «null» is stale now
        putCoefficients(row(language, "0.4", null), row(programming, "0.7", null))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("RATING_COEFFICIENT_CHANGED"))
                .andExpect(jsonPath("$.disciplineId").value(programming.getId().toString()));
        // a row version that is gone or old
        putCoefficients(row(programming, "0.7", 5L)).andExpect(status().isConflict());
        putCoefficients(row(history, null, 0L)).andExpect(status().isConflict())
                .andExpect(jsonPath("$.disciplineId").value(history.getId().toString()));

        assertThat(ratingQueries.coefficient(semester.getId(), first.getSpecialtyId(), 4).stored())
                .containsOnlyKeys(programming.getId());
    }

    @Test
    void badValuesAre400AndUnknownCohortsAre404() throws Exception {
        putCoefficients(row(programming, "0", null), row(language, "10.5", null), row(history, "0.1234", null))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[*].field",
                        contains("rows[0].coefficient", "rows[1].coefficient", "rows[2].coefficient")))
                .andExpect(jsonPath("$.errors[0].message")
                        .value("Коефіцієнт — число більше 0 і не більше 10, до трьох знаків після коми."));
        putCoefficients(row(programming, "0.6", null), row(programming, "0.4", null))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("rows[1].disciplineId"));
        putCoefficients("{\"disciplineId\": \"" + UUID.randomUUID() + "\", \"coefficient\": 1, \"version\": null}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].message").value("Дисципліну не знайдено."));
        mvc.perform(put(COEFFICIENTS).with(TestJwts.admin()).params(cohortParams("4"))
                .contentType(MediaType.APPLICATION_JSON).content("{}")).andExpect(status().isBadRequest());

        mvc.perform(get(COEFFICIENTS).with(TestJwts.admin()).params(cohortParams("7")))
                .andExpect(status().isBadRequest()).andExpect(jsonPath("$.errors[0].field").value("course"));
        mvc.perform(get(COEFFICIENTS).with(TestJwts.admin()).param("semesterId", UUID.randomUUID().toString())
                .param("specialtyId", first.getSpecialtyId().toString()).param("course", "4"))
                .andExpect(status().isNotFound());
        mvc.perform(get(COEFFICIENTS).with(TestJwts.admin()).param("semesterId", semester.getId().toString())
                .param("specialtyId", UUID.randomUUID().toString()).param("course", "4"))
                .andExpect(status().isNotFound());
        mvc.perform(get(COEFFICIENTS).with(TestJwts.admin()).param("semesterId", semester.getId().toString()))
                .andExpect(status().isBadRequest());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM rating_coefficient", Long.class)).isZero();
    }

    @Test
    void thePreviousSemesterOfferedForCopyingIsTheLatestEarlierOneWithCoefficients() throws Exception {
        transaction.executeWithoutResult(status -> entityManager.persist(new RatingCoefficient(previous.getId(),
                first.getSpecialtyId(), 4, programming.getId(), new BigDecimal("0.55"), "admin")));

        coefficients().andExpect(jsonPath("$.previous.id").value(previous.getId().toString()))
                .andExpect(jsonPath("$.previous.name").value("II семестр 2025/2026"))
                .andExpect(jsonPath("$.rows[0].previousCoefficient").value(0.55))
                .andExpect(jsonPath("$.rows[1].previousCoefficient").value(nullValue()));

        // the earlier semester sees no «previous» in a later one
        mvc.perform(get(COEFFICIENTS).with(TestJwts.admin()).param("semesterId", previous.getId().toString())
                        .param("specialtyId", first.getSpecialtyId().toString()).param("course", "4"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.previous").value(nullValue()))
                .andExpect(jsonPath("$.rows[0].coefficient").value(0.55));
    }

    // ---- engine on stored data, budgets ----

    @Test
    void theEngineReadsTheGradebookScaleTheJournalTableAndTheStoredCoefficients() throws Exception {
        putCoefficients(row(programming, "0.6", null), row(language, "0.4", null)).andExpect(status().isOk());
        UUID programmingBook = jdbc.queryForObject("SELECT id FROM gradebook WHERE group_id = ? AND discipline_id = ?",
                UUID.class, first.getId(), programming.getId());
        assertThat(scales.scalesOf(List.of(languageBook))).containsEntry(languageBook, GradeScale.TWELVE);

        RatingResult result = engine.rank(semester.getId(), first.getSpecialtyId(), 4, List.of(
                new StudentResults(new UUID(0, 1), Funding.REGIONAL_ORDER, BigDecimal.ZERO, List.of(
                        new GradebookResult(programmingBook, programming.getId(),
                                RatingCandidate.Kind.GRADE, 5),
                        new GradebookResult(languageBook, language.getId(), RatingCandidate.Kind.GRADE, 8)))));

        RatingResult.Score score = result.rows().getFirst().score();
        // FIVE 5 × 0.6 + TWELVE 8 → 4 × 0.4 = 4.6 → 4.6 / 5 × 90 = 82.8
        assertThat(score.average()).isEqualByComparingTo("4.6");
        assertThat(score.total()).isEqualByComparingTo("82.8");
        assertThat(result.rows().getFirst().place()).isEqualTo(1);
    }

    @Test
    void readsStayWithinTheirStatementBudgets() throws Exception {
        putCoefficients(row(programming, "0.6", null)).andExpect(status().isOk());
        transaction.executeWithoutResult(status -> entityManager.persist(new RatingCoefficient(previous.getId(),
                first.getSpecialtyId(), 4, programming.getId(), new BigDecimal("0.55"), "admin")));
        UUID specialty = first.getSpecialtyId();

        // row + conversion table
        assertThat(StatementCounter.count(() -> schemes.get())).isLessThanOrEqualTo(2);
        assertThat(StatementCounter.count(() -> ratingQueries.scheme())).isEqualTo(1);
        assertThat(StatementCounter.count(() -> ratingQueries.coefficient(semester.getId(), specialty, 4)))
                .isEqualTo(1);
        // semester, specialty, groups with their subgroups (2), stored rows, one gradebook list per group (2), the
        // rows of other semesters, those semesters, discipline names
        assertThat(StatementCounter.count(() -> coefficientService.list(semester.getId(), specialty, 4)))
                .isLessThanOrEqualTo(10);
    }

    // ---- helpers ----

    private UUID gradebook(StudentGroup group, Discipline discipline) {
        return transaction.execute(status -> {
            Gradebook gradebook = new Gradebook(semester.getId(), group.getId(), discipline.getId());
            entityManager.persist(gradebook);
            return gradebook.getId();
        });
    }

    private ResultActions scheme() throws Exception {
        return mvc.perform(get(SCHEME).with(TestJwts.admin()));
    }

    private ResultActions putScheme(String scheme, long version) throws Exception {
        return mvc.perform(put(SCHEME).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                .content("{\"scheme\": " + scheme + ", \"version\": " + version + "}"));
    }

    /** The stored default formula with some top-level fields replaced. */
    private String schemeJson(String overrides) {
        var node = (ObjectNode) json.readTree(defaultConfig);
        node.setAll((ObjectNode) json.readTree("{" + overrides + "}"));
        return json.writeValueAsString(node);
    }

    private ResultActions coefficients() throws Exception {
        return mvc.perform(get(COEFFICIENTS).with(TestJwts.admin()).params(cohortParams("4")));
    }

    private ResultActions putCoefficients(String... rows) throws Exception {
        return mvc.perform(put(COEFFICIENTS).with(TestJwts.admin()).params(cohortParams("4"))
                .contentType(MediaType.APPLICATION_JSON).content("{\"rows\": [" + String.join(",", rows) + "]}"));
    }

    private MultiValueMap<String, String> cohortParams(String course) {
        var params = new LinkedMultiValueMap<String, String>();
        params.add("semesterId", semester.getId().toString());
        params.add("specialtyId", first.getSpecialtyId().toString());
        params.add("course", course);
        return params;
    }

    private static String row(Discipline discipline, String coefficient, Long version) {
        return "{\"disciplineId\": \"%s\", \"coefficient\": %s, \"version\": %s}"
                .formatted(discipline.getId(), coefficient, version);
    }
}
