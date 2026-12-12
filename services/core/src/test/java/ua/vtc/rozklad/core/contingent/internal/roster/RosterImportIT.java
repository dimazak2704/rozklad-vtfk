package ua.vtc.rozklad.core.contingent.internal.roster;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.id;
import static ua.vtc.rozklad.core.catalog.ApiTestSupport.read;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockMultipartHttpServletRequestBuilder;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * The group-list import over HTTP against PostgreSQL (S-10) with the AI purpose switched off, so nothing leaves
 * core: rules on the synthetic messy lists, the admin's manual mapping, the version check, data changed between the
 * check and the save, other admins' imports, refused files and the template.
 */
@CoreIntegrationTest
class RosterImportIT {

    private static final String BASE = "/api/admin/students/import";
    private static final String SEP_1 = "2026-09-01";

    @Autowired
    private WebApplicationContext context;
    @Autowired
    private JdbcTemplate jdbc;
    @Autowired
    private TestClock clock;

    private MockMvc mvc;
    private UUID semester;
    private UUID ki1;
    private UUID ki2;

    @BeforeEach
    void catalog() throws Exception {
        clock.stopAt(Instant.parse("2026-11-20T08:00:00Z"));
        jdbc.execute("TRUNCATE student CASCADE");
        // ШІ вимкнено: жодного запиту до імпортера (а локальний стенд може слухати його порт)
        jdbc.update("UPDATE assist_purpose_setting SET enabled = false WHERE purpose = 'STUDENT_LIST_LAYOUT'");
        mvc = ApiTestSupport.mockMvc(context);
        semester = id(create("/api/admin/semesters",
                "{\"number\":1,\"startsOn\":\"2026-09-01\",\"endsOn\":\"2026-12-30\"}").andReturn());
        create("/api/admin/specialties", "{\"letters\":\"КІ\",\"name\":\"Комп’ютерна інженерія\"}");
        ki1 = id(create("/api/admin/groups", "{\"code\":\"4КІ1\"}").andReturn());
        ki2 = id(create("/api/admin/groups", "{\"code\":\"4КІ2\"}").andReturn());
        create("/api/admin/groups/" + ki1 + "/subgroups", "{\"number\":1}");
        create("/api/admin/groups/" + ki1 + "/subgroups", "{\"number\":2}");
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        jdbc.update("UPDATE assist_purpose_setting SET enabled = true WHERE purpose = 'STUDENT_LIST_LAYOUT'");
        jdbc.execute("TRUNCATE student CASCADE");
        ApiTestSupport.cleanDatabase(jdbc);
    }

    @Test
    void twoGroupsOnOneSheetAreCheckedAndSavedSeparately() throws Exception {
        MvcResult preview = upload("04-two-groups-one-sheet.xlsx", RosterFixtures.read("04-two-groups-one-sheet.xlsx"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(1))
                .andExpect(jsonPath("$.dryRun").value(true))
                .andExpect(jsonPath("$.mappingSource").value("RULES"))
                .andExpect(jsonPath("$.confidence").value(1.0))
                .andExpect(jsonPath("$.format").value("XLSX"))
                .andExpect(jsonPath("$.ai.mode").value("OFF"))
                .andExpect(jsonPath("$.ai.asked").value(false))
                .andExpect(jsonPath("$.mapping.headerRow").value(2))
                .andExpect(jsonPath("$.mapping.columns[1].role").value("FULL_NAME"))
                .andExpect(jsonPath("$.mapping.columns[1].header").value("ПІБ студента"))
                .andExpect(jsonPath("$.bulk", hasSize(2)))
                .andExpect(jsonPath("$.bulk[0].groupCode").value("4КІ1"))
                .andExpect(jsonPath("$.bulk[0].result.created").value(6))
                .andExpect(jsonPath("$.bulk[1].group.code").value("4КІ2"))
                .andExpect(jsonPath("$.canApply").value(true))
                .andReturn();
        assertThat(count()).isZero();

        // номер наказу дописано після перевірки: перевірка від нього не залежить
        apply(false, ("{\"suggestionId\":\"%s\",\"version\":1,\"enrolledOn\":\"%s\",\"semesterId\":\"%s\","
                + "\"orderRef\":\"№ 12-к\"}").formatted(read(preview, "$.suggestionId"), SEP_1, semester))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dryRun").value(false))
                .andExpect(jsonPath("$.bulk[0].result.dryRun").value(false))
                .andExpect(jsonPath("$.bulk[1].result.created").value(6));

        assertThat(count()).isEqualTo(12);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM student_membership WHERE group_id = ?", Long.class, ki2))
                .isEqualTo(6);
        // збережений імпорт зникає
        apply(false, "{\"suggestionId\":\"%s\",\"version\":1,\"enrolledOn\":\"%s\"}"
                .formatted(read(preview, "$.suggestionId"), SEP_1))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ROSTER_IMPORT_EXPIRED"));
    }

    @Test
    void withoutAiTheAdminMapsTheColumnTheRulesCouldNotAndSavesTheLatestCheck() throws Exception {
        MvcResult preview = mvc.perform(multipart(BASE + "/preview")
                        .file(new MockMultipartFile("file", "roster-messy.xlsx", null, RosterFixtures.e2eMessy()))
                        .param("enrolledOn", SEP_1).param("groupId", ki1.toString())
                        .param("semesterId", semester.toString()).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.mappingSource").value("RULES"))
                .andExpect(jsonPath("$.ai.mode").value("OFF"))
                .andExpect(jsonPath("$.missingRoles[0]").value("FIRST_NAME"))
                .andExpect(jsonPath("$.mapping.columns[2].header").value("Ім'я по батькові"))
                .andExpect(jsonPath("$.canApply").value(false))
                .andExpect(jsonPath("$.bulk", hasSize(0)))
                .andReturn();
        String id = read(preview, "$.suggestionId");
        String body = """
                {"suggestionId":"%s","version":%d,"enrolledOn":"%s","groupId":"%s","semesterId":"%s",
                 "overrides":[{"index":2,"role":"FIRST_NAME"}]}""";

        apply(true, body.formatted(id, 1, SEP_1, ki1, semester))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2))
                .andExpect(jsonPath("$.missingRoles", hasSize(0)))
                .andExpect(jsonPath("$.mapping.columns[2].role").value("FIRST_NAME"))
                .andExpect(jsonPath("$.bulk[0].groupCode").value("4КІ1"))
                .andExpect(jsonPath("$.bulk[0].result.created").value(8))
                .andExpect(jsonPath("$.canApply").value(true));

        // збереження перевіреного раніше — 409: інша перевірка вже новіша
        apply(false, body.formatted(id, 1, SEP_1, ki1, semester))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("ROSTER_IMPORT_CHANGED"));
        assertThat(count()).isZero();

        apply(false, body.formatted(id, 2, SEP_1, ki1, semester))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bulk[0].result.created").value(8));
        RosterFixtures.Person first = RosterFixtures.people(10, 8).getFirst();
        assertThat(jdbc.queryForObject("SELECT first_name || '|' || middle_name FROM student WHERE last_name = ?",
                String.class, first.last())).isEqualTo(first.first() + "|" + first.middle());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM student_subgroup", Long.class)).isEqualTo(8);
    }

    @Test
    void contradictingOrUnknownColumnsAreRefused() throws Exception {
        String id = read(upload("01.xlsx", RosterFixtures.read("01-clean-split.xlsx")).andExpect(status().isOk())
                .andReturn(), "$.suggestionId");

        apply(true, "{\"suggestionId\":\"%s\",\"version\":1,\"enrolledOn\":\"%s\",\"overrides\":[{\"index\":1,\"role\":\"FULL_NAME\"}]}"
                .formatted(id, SEP_1))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("ROSTER_MAPPING_INVALID"))
                .andExpect(jsonPath("$.errors[0].field").value("overrides"));
        apply(true, "{\"suggestionId\":\"%s\",\"version\":1,\"enrolledOn\":\"%s\",\"overrides\":[{\"index\":30,\"role\":\"NOTE\"}]}"
                .formatted(id, SEP_1))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("overrides[0].index"));
        apply(true, "{\"suggestionId\":\"%s\",\"version\":1}".formatted(id))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("enrolledOn"));
        // відмови не зсунули версію
        apply(true, "{\"suggestionId\":\"%s\",\"version\":1,\"enrolledOn\":\"%s\"}".formatted(id, SEP_1))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(2));
    }

    @Test
    void dataChangedAfterTheCheckStopsTheSave() throws Exception {
        String id = read(upload("08.csv", RosterFixtures.read("08-cp1251-semicolon.csv"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.format").value("CSV"))
                .andExpect(jsonPath("$.mapping.sheet").doesNotExist())
                .andExpect(jsonPath("$.bulk[0].result.created").value(8))
                .andReturn(), "$.suggestionId");
        RosterFixtures.Person first = RosterFixtures.people(9, 8).getFirst();
        create("/api/admin/groups/" + ki1 + "/students", """
                {"lastName":"%s","firstName":"%s","middleName":"%s","enrolledOn":"%s"}
                """.formatted(first.last(), first.first(), first.middle(), SEP_1));

        apply(false, "{\"suggestionId\":\"%s\",\"version\":1,\"enrolledOn\":\"%s\",\"semesterId\":\"%s\"}"
                .formatted(id, SEP_1, semester))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("ROSTER_IMPORT_CHANGED"));
        assertThat(count()).isEqualTo(1);
    }

    @Test
    void anImportBelongsToTheAdminWhoStartedIt() throws Exception {
        String id = read(upload("04.xlsx", RosterFixtures.read("04-two-groups-one-sheet.xlsx"))
                .andExpect(status().isOk()).andReturn(), "$.suggestionId");
        String body = "{\"suggestionId\":\"%s\",\"version\":1,\"enrolledOn\":\"%s\"}";

        mvc.perform(post(BASE + "/apply").param("dryRun", "true")
                        .with(TestJwts.user(UUID.randomUUID(), "other-admin", "ADMIN"))
                        .contentType(MediaType.APPLICATION_JSON).content(body.formatted(id, SEP_1)))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("ROSTER_IMPORT_EXPIRED"));
        apply(true, body.formatted(UUID.randomUUID(), SEP_1)).andExpect(status().isNotFound());
        apply(true, body.formatted(id, SEP_1).replace("\"version\":1", "\"version\":7"))
                .andExpect(status().isConflict());
    }

    @Test
    void anUnknownGroupCodeIsAProblemOfItsSectionOnly() throws Exception {
        byte[] file = RosterFixtures.xlsx(workbook -> {
            var sheet = workbook.createSheet("Аркуш1");
            RosterFixtures.put(sheet, 0, "ПІБ", "Група");
            int r = 1;
            for (RosterFixtures.Person person : RosterFixtures.people(21, 4)) {
                RosterFixtures.put(sheet, r, person.full(), r <= 2 ? "4КІ1" : "9ЗЗ9");
                r++;
            }
        });

        upload("groups.xlsx", file)
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.bulk", hasSize(2)))
                .andExpect(jsonPath("$.bulk[0].result.created").value(2))
                .andExpect(jsonPath("$.bulk[1].groupCode").value("9ЗЗ9"))
                .andExpect(jsonPath("$.bulk[1].group").doesNotExist())
                .andExpect(jsonPath("$.bulk[1].problem").value(containsString("Групи «9ЗЗ9» немає в довіднику")))
                .andExpect(jsonPath("$.canApply").value(false));
    }

    @Test
    void pastedRowsWorkLikeAFile() throws Exception {
        StringBuilder text = new StringBuilder("ПІБ\tE-mail\n");
        for (RosterFixtures.Person person : RosterFixtures.people(22, 3)) {
            text.append(person.full()).append('\t').append(person.email()).append('\n');
        }

        mvc.perform(multipart(BASE + "/preview").param("text", text.toString()).param("enrolledOn", SEP_1)
                        .param("groupId", ki2.toString()).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.format").value("TEXT"))
                .andExpect(jsonPath("$.bulk[0].groupCode").value("4КІ2"))
                .andExpect(jsonPath("$.bulk[0].result.created").value(3));
    }

    @Test
    void refusedFiles() throws Exception {
        upload("list.ods", zip("mimetype", "application/vnd.oasis.opendocument.spreadsheet"))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("ROSTER_FORMAT_UNSUPPORTED"))
                .andExpect(jsonPath("$.detail").value(containsString(".xlsx")));
        upload("bomb.xlsx", bomb())
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("ROSTER_FILE_UNREADABLE"));
        upload("empty.xlsx", new byte[0])
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("ROSTER_EMPTY"));
        mvc.perform(multipart(BASE + "/preview").param("enrolledOn", SEP_1).with(TestJwts.admin()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("file"));
        mvc.perform(multipart(BASE + "/preview").param("text", "ПІБ\nЛиподюк Олег").param("groupId",
                        UUID.randomUUID().toString()).with(TestJwts.admin()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[*].field").value(org.hamcrest.Matchers.containsInAnyOrder(
                        "enrolledOn", "groupId")));
    }

    @Test
    void theTemplateIsAListTheRulesReadWithFullConfidence() throws Exception {
        MvcResult result = mvc.perform(get(BASE + "/template.xlsx").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type",
                        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(header().string("Content-Disposition", containsString("attachment")))
                .andReturn();
        byte[] template = result.getResponse().getContentAsByteArray();
        RosterWorkbook workbook = new RosterWorkbookReader().read(template);

        assertThat(workbook.sheets().getFirst().rows().getFirst()).contains("Прізвище", "Ім'я", "По батькові");
        LayoutDetector.Detection detection = LayoutDetector.detect(workbook, GroupCodes.none());
        assertThat(detection.layout().columns()).containsValues(ColumnRole.LAST_NAME, ColumnRole.FIRST_NAME,
                ColumnRole.MIDDLE_NAME, ColumnRole.RECORD_BOOK, ColumnRole.EMAIL, ColumnRole.FUNDING,
                ColumnRole.SUBGROUP);
    }

    private ResultActions upload(String name, byte[] content) throws Exception {
        MockMultipartHttpServletRequestBuilder request = multipart(BASE + "/preview");
        return mvc.perform(request.file(new MockMultipartFile("file", name, null, content))
                .param("enrolledOn", SEP_1).param("semesterId", semester.toString()).with(TestJwts.admin()));
    }

    private ResultActions apply(boolean dryRun, String body) throws Exception {
        return mvc.perform(post(BASE + "/apply").param("dryRun", String.valueOf(dryRun)).with(TestJwts.admin())
                .contentType(MediaType.APPLICATION_JSON).content(body));
    }

    private ResultActions create(String path, String json) throws Exception {
        return mvc.perform(post(path).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON).content(json))
                .andExpect(status().isCreated());
    }

    private long count() {
        return jdbc.queryForObject("SELECT count(*) FROM student", Long.class);
    }

    private static byte[] zip(String name, String content) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry(name));
            zip.write(content.getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        return out.toByteArray();
    }

    private static byte[] bomb() throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry("xl/workbook.xml"));
            zip.write("<workbook/>".getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
            zip.putNextEntry(new ZipEntry("xl/worksheets/sheet1.xml"));
            byte[] zeros = new byte[1024 * 1024];
            for (int i = 0; i < 40; i++) {
                zip.write(zeros);
            }
            zip.closeEntry();
        }
        return out.toByteArray();
    }
}
