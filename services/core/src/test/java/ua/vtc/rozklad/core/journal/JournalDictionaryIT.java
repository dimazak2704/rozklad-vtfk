package ua.vtc.rozklad.core.journal;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;

import jakarta.persistence.EntityManager;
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
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.ReferenceData;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * Marks and labels of the journal on PostgreSQL: the builtin college marks, the college and teacher scopes, codes
 * and names unique case-insensitively among what a teacher sees (§11.6), version conflicts, builtin rules, ownership
 * and validation messages.
 */
@CoreIntegrationTest
class JournalDictionaryIT {

    private static final String ADMIN_MARKS = "/api/admin/journal/marks";
    private static final String MY_MARKS = "/api/me/journal/marks";
    private static final String ADMIN_LABELS = "/api/admin/journal/labels";
    private static final String MY_LABELS = "/api/me/journal/labels";
    private static final UUID ABSENT = UUID.fromString("b1000000-0000-4000-8000-000000000001");

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbc;

    private MockMvc mvc;
    private ScheduleFixture fixture;

    @BeforeEach
    void teachers() {
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new ScheduleFixture(transaction, entityManager, jdbc);
        // інші тести могли очистити довідник (TRUNCATE teacher CASCADE): вбудовані позначки — знову на місці
        ReferenceData.restore(jdbc);
        fixture.teacher("Кренцін М.Д.", "Кренцін", TestJwts.KRENTSIN_ID, null);
        fixture.teacher("Непийвода М.В.", "Непийвода", TestJwts.NEPYIVODA_ID, null);
    }

    @AfterEach
    void cleanUp() {
        fixture.cleanUp();
    }

    @Test
    void collegeHasTheBuiltinMarks() throws Exception {
        mvc.perform(get(ADMIN_MARKS).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(3)))
                .andExpect(jsonPath("$[0].id").value(ABSENT.toString()))
                .andExpect(jsonPath("$[0].code").value("н"))
                .andExpect(jsonPath("$[0].scope").value("COLLEGE"))
                .andExpect(jsonPath("$[0].absence").value(true))
                .andExpect(jsonPath("$[0].averageMode").value("IGNORE"))
                .andExpect(jsonPath("$[0].builtin").value(true))
                .andExpect(jsonPath("$[1].code").value("в"))
                .andExpect(jsonPath("$[1].absence").value(false))
                .andExpect(jsonPath("$[2].code").value("на"))
                .andExpect(jsonPath("$[2].averageMode").value("ZERO"));
        mvc.perform(get(MY_MARKS).with(krentsin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(3)));
    }

    @Test
    void teacherCodesNeverShadowCollegeCodes() throws Exception {
        // «Н» і «н» — та сама позначка
        mark(krentsin(), MY_MARKS, "{\"code\":\"Н\",\"meaning\":\"Немає\"}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("code"))
                .andExpect(jsonPath("$.errors[0].message")
                        .value("Код «н» уже має позначка коледжу «Відсутній на парі»."));

        UUID own = id(mark(krentsin(), MY_MARKS, "{\"code\":\"зк\",\"meaning\":\"Зараховано з курсової\"}")
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", containsString(MY_MARKS + "/")))
                .andExpect(jsonPath("$.scope").value("TEACHER"))
                .andExpect(jsonPath("$.position").value(10))
                .andReturn());
        mark(krentsin(), MY_MARKS, "{\"code\":\"ЗК\",\"meaning\":\"Ще раз\"}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].message")
                        .value("Код «зк» уже має ваша позначка «Зараховано з курсової»."));
        // інший викладач не бачить чужих позначок: той самий код можна
        mark(nepyivoda(), MY_MARKS, "{\"code\":\"Зк\",\"meaning\":\"Зараховано\"}")
                .andExpect(status().isCreated());

        mark(TestJwts.admin(), ADMIN_MARKS, "{\"code\":\"ЗК\",\"meaning\":\"Зараховано\"}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].message")
                        .value("Код «ЗК» уже використовують власні позначки 2 викладачів: оберіть інший код."));

        mvc.perform(get(MY_MARKS).with(krentsin()))
                .andExpect(jsonPath("$", hasSize(4)))
                .andExpect(jsonPath("$[3].id").value(own.toString()));
        mvc.perform(get(ADMIN_MARKS).with(TestJwts.admin())).andExpect(jsonPath("$", hasSize(3)));
    }

    @Test
    void marksKeepTheirOwnersAndVersions() throws Exception {
        UUID own = id(mark(krentsin(), MY_MARKS, "{\"code\":\"зр\",\"meaning\":\"Зараховано\","
                + "\"averageMode\":\"VALUE\",\"numericValue\":6}").andExpect(status().isCreated()).andReturn());

        mark(krentsin(), put(MY_MARKS + "/" + own), "{\"code\":\"зр\",\"meaning\":\"Зараховано (6)\","
                + "\"averageMode\":\"VALUE\",\"numericValue\":6,\"version\":0}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.meaning").value("Зараховано (6)"))
                .andExpect(jsonPath("$.numericValue").value(6))
                .andExpect(jsonPath("$.version").value(1));
        mark(krentsin(), put(MY_MARKS + "/" + own), "{\"code\":\"зр\",\"meaning\":\"Інше\",\"averageMode\":\"VALUE\","
                + "\"numericValue\":6,\"version\":0}")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:stale-data"));
        mvc.perform(delete(MY_MARKS + "/" + own).param("version", "0").with(krentsin()))
                .andExpect(status().isConflict());

        mark(nepyivoda(), put(MY_MARKS + "/" + own), "{\"code\":\"зр\",\"meaning\":\"Чуже\"}")
                .andExpect(status().isNotFound());
        mark(krentsin(), put(MY_MARKS + "/" + ABSENT), "{\"code\":\"н\",\"meaning\":\"Інакше\"}")
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("JOURNAL_NOT_OWNER"))
                .andExpect(jsonPath("$.detail").value("Позначки коледжу змінює адміністратор."));
        mark(TestJwts.admin(), put(ADMIN_MARKS + "/" + own), "{\"code\":\"зр\",\"meaning\":\"Адмін\"}")
                .andExpect(status().isNotFound());

        mvc.perform(delete(MY_MARKS + "/" + own).with(krentsin())).andExpect(status().isNoContent());
        mvc.perform(get(MY_MARKS).with(krentsin())).andExpect(jsonPath("$", hasSize(3)));
    }

    @Test
    void builtinMarksKeepTheirCodeAndCanOnlyBeSwitchedOff() throws Exception {
        mark(TestJwts.admin(), put(ADMIN_MARKS + "/" + ABSENT), "{\"code\":\"нб\",\"meaning\":\"Відсутній\","
                + "\"absence\":true}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].message").value("Код вбудованої позначки не змінюється."));
        mvc.perform(delete(ADMIN_MARKS + "/" + ABSENT).with(TestJwts.admin()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value("Вбудовану позначку не видаляють: її можна вимкнути."));

        mark(TestJwts.admin(), put(ADMIN_MARKS + "/" + ABSENT), "{\"code\":\"н\",\"meaning\":\"Відсутній на парі\","
                + "\"absence\":true,\"absenceHours\":2,\"colorToken\":\"danger\",\"active\":false}")
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.active").value(false))
                .andExpect(jsonPath("$.absenceHours").value(2))
                .andExpect(jsonPath("$.colorToken").value("danger"))
                .andExpect(jsonPath("$.builtin").value(true));
    }

    @Test
    void invalidMarksAre400WithUkrainianMessages() throws Exception {
        mark(TestJwts.admin(), ADMIN_MARKS, "{\"code\":\"з к\",\"meaning\":\" \",\"colorToken\":\"#ff0000\"}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("code"))
                .andExpect(jsonPath("$.errors[0].message").value("Код — від 1 до 8 символів без пробілів."))
                .andExpect(jsonPath("$.errors[1].field").value("colorToken"))
                .andExpect(jsonPath("$.errors[2].field").value("meaning"));
        mark(TestJwts.admin(), ADMIN_MARKS, "{\"code\":\"зр\",\"meaning\":\"Зараховано\",\"averageMode\":\"VALUE\","
                + "\"absenceHours\":2}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("absenceHours"))
                .andExpect(jsonPath("$.errors[0].message").value("Години вказують лише для позначки пропуску."))
                .andExpect(jsonPath("$.errors[1].field").value("numericValue"))
                .andExpect(jsonPath("$.errors[1].message")
                        .value("Для режиму «своє значення» вкажіть число від 0 до 12."));
        mark(TestJwts.admin(), ADMIN_MARKS, "{\"code\":\"зр\",\"meaning\":\"Зараховано\",\"numericValue\":13}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("numericValue"));
        mark(TestJwts.admin(), ADMIN_MARKS, "{\"code\":\"зр\",\"meaning\":\"Зараховано\",\"numericValue\":5}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].message").value("Число вказують лише для режиму «своє значення»."));
    }

    @Test
    void labelsFollowTheSameRules() throws Exception {
        UUID college = id(mark(TestJwts.admin(), ADMIN_LABELS, "{\"target\":\"STUDENT\",\"name\":\"Пільговик\","
                + "\"meaning\":\"Має пільги на навчання\",\"colorToken\":\"accent\"}")
                .andExpect(status().isCreated())
                .andExpect(jsonPath("$.scope").value("COLLEGE"))
                .andReturn());
        mark(krentsin(), MY_LABELS, "{\"target\":\"CELL\",\"name\":\"пільговик\",\"meaning\":\"Інше\"}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("name"))
                .andExpect(jsonPath("$.errors[0].message").value("Назву «Пільговик» уже має мітка коледжу."));
        mark(krentsin(), MY_LABELS, "{\"target\":\"CELL\",\"name\":\"Перездача\",\"meaning\":\" \"}")
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("meaning"));
        UUID own = id(mark(krentsin(), MY_LABELS, "{\"target\":\"CELL\",\"name\":\"Перездача\","
                + "\"meaning\":\"Оцінку отримано на перездачі\"}")
                .andExpect(status().isCreated()).andReturn());

        mvc.perform(get(MY_LABELS).with(krentsin()))
                .andExpect(jsonPath("$", hasSize(2)))
                .andExpect(jsonPath("$[0].id").value(college.toString()))
                .andExpect(jsonPath("$[1].id").value(own.toString()));
        mvc.perform(get(MY_LABELS).with(nepyivoda())).andExpect(jsonPath("$", hasSize(1)));
        mark(krentsin(), put(MY_LABELS + "/" + college), "{\"target\":\"STUDENT\",\"name\":\"Пільговик\","
                + "\"meaning\":\"Інше\"}")
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value("Мітки коледжу змінює адміністратор."));
        mark(krentsin(), put(MY_LABELS + "/" + own), "{\"target\":\"CELL\",\"name\":\"Перездача\","
                + "\"meaning\":\"Інше\",\"version\":5}")
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:stale-data"));
        mvc.perform(delete(ADMIN_LABELS + "/" + college).param("version", "0").with(TestJwts.admin()))
                .andExpect(status().isNoContent());
    }

    @Test
    void teacherScopeNeedsALinkedTeacherAndAdminScopeNeedsAdmin() throws Exception {
        mvc.perform(get(MY_MARKS).with(TestJwts.user(UUID.randomUUID(), "stranger", "TEACHER")))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.detail").value(containsString("не прив'язано до викладача")));
        mvc.perform(get(ADMIN_MARKS).with(krentsin())).andExpect(status().isForbidden());
        mvc.perform(get(MY_LABELS)).andExpect(status().isUnauthorized());
    }

    private static JwtRequestPostProcessor krentsin() {
        return TestJwts.teacher();
    }

    private static JwtRequestPostProcessor nepyivoda() {
        return TestJwts.user(TestJwts.NEPYIVODA_ID, "nepyivoda", "TEACHER");
    }

    private ResultActions mark(JwtRequestPostProcessor user, String path, String body) throws Exception {
        return mark(user, post(path), body);
    }

    private ResultActions mark(JwtRequestPostProcessor user,
                               MockHttpServletRequestBuilder request,
                               String body) throws Exception {
        return mvc.perform(request.with(user).contentType(MediaType.APPLICATION_JSON).content(body));
    }
}
