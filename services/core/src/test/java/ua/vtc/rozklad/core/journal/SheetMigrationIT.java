package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.apache.poi.ss.usermodel.Row;
import org.apache.poi.ss.usermodel.Sheet;
import org.apache.poi.ss.usermodel.Workbook;
import org.apache.poi.xssf.usermodel.XSSFWorkbook;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * Migration of a Google Sheets journal into a gradebook on PostgreSQL (A-01): preview → apply writes one batch with
 * source IMPORT (audited), the import is listed and undone as one operation; a stale revision is 409, an undo after
 * someone changed a cell is 409, a second undo is 409; only the owner or an admin (with a reason) may migrate; an
 * expired preview is 404; with the AI off an unknown column stays UNRESOLVED and the rest still applies. The sheet is
 * synthetic (the fixture's generated students), the AI purpose is off: no request leaves the test.
 */
@CoreIntegrationTest
class SheetMigrationIT {

    private static final LocalDate MONDAY = LocalDate.of(2026, 11, 16);
    private static final LocalDate WEDNESDAY = LocalDate.of(2026, 11, 18);
    private static final LocalDate THURSDAY = LocalDate.of(2026, 11, 19);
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
    private JournalFixture fixture;
    private List<UUID> students;
    private JournalColumn monday;
    private JournalColumn wednesday;
    private JournalColumn thursday;

    @BeforeEach
    void gradebook() {
        clock.stopAt(JournalFixture.NOW);
        // ШІ вимкнено: жодного запиту до імпортера
        jdbc.update("UPDATE assist_purpose_setting SET enabled = false WHERE purpose = 'SHEETS_COLUMN_ALIGN'");
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        students = fixture.students(3, fixture.semester.getStartsOn());
        // у таблицях прізвища без цифр, які фікстура додає до вигаданих прізвищ
        for (UUID student : students) {
            jdbc.update("UPDATE student SET last_name = regexp_replace(last_name, '[0-9]+$', '') WHERE id = ?",
                    student);
        }
        monday = fixture.lesson(MONDAY, 1, 0, fixture.owner, null);
        wednesday = fixture.lesson(WEDNESDAY, 2, 0, fixture.owner, null);
        thursday = fixture.lesson(THURSDAY, 1, 0, fixture.owner, null);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        jdbc.update("UPDATE assist_purpose_setting SET enabled = true WHERE purpose = 'SHEETS_COLUMN_ALIGN'");
        jdbc.update("DELETE FROM journal_sheet_import");
        fixture.cleanUp();
    }

    @Test
    void previewApplyListAndUndoAsOneOperation() throws Exception {
        long revision = fixture.revision();
        JsonNode preview = preview(fixture.ownerJwt(), sheet())
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.gradebookRevision").value(revision))
                .andExpect(jsonPath("$.sheet").value("СТП"))
                .andExpect(jsonPath("$.ai.mode").value("OFF"))
                .andExpect(jsonPath("$.ai.asked").value(0))
                .andExpect(jsonPath("$.columns[?(@.header == '16.11')].status").value("RULES"))
                .andExpect(jsonPath("$.columns[?(@.header == '17.11')].status").value("TIMETABLE"))
                .andExpect(jsonPath("$.columns[?(@.header == 'Тема 5')].status").value("UNRESOLVED"))
                .andExpect(jsonPath("$.columns[?(@.header == 'Сер.')].status").value("SKIPPED"))
                .andExpect(jsonPath("$.students[0].match").value("EXACT"))
                .andExpect(jsonPath("$.students[1].match").value("NORMALISED"))
                .andExpect(jsonPath("$.students[2].match").value("FUZZY"))
                .andExpect(jsonPath("$.students[2].needsConfirmation").value(true))
                .andExpect(jsonPath("$.summary.writes").value(3))
                .andReturn().getResponse().getContentAsString().transform(JSON::readTree);
        assertThat(fixture.entries()).as("the preview writes nothing").isZero();

        // вчитель підтверджує нечіткий збіг третього рядка
        String body = apply(preview, "\"students\":[{\"row\":%d,\"studentId\":\"%s\"}]"
                .formatted(preview.at("/students/2/row").asInt(), students.get(2)), null);
        JsonNode result = JSON.readTree(mvc.perform(post(url("/apply")).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.applied").value(6))
                .andExpect(jsonPath("$.revision").value(revision + 1))
                .andReturn().getResponse().getContentAsString());

        assertThat(fixture.entries()).isEqualTo(6);
        assertThat(fixture.revision()).isEqualTo(revision + 1);
        assertThat(jdbc.queryForList("SELECT DISTINCT source FROM journal_entry_audit WHERE gradebook_id = ?",
                String.class, fixture.gradebookId)).containsExactly("IMPORT");
        assertThat(jdbc.queryForObject("SELECT grade FROM journal_entry WHERE column_id = ? AND student_id = ?",
                Integer.class, monday.getId(), students.get(0))).isEqualTo(10);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_entry WHERE column_id = ? AND mark_id IS NOT NULL",
                Integer.class, wednesday.getId())).isEqualTo(1);

        String importId = result.get("importId").asString();
        mvc.perform(get(url("/imports")).with(fixture.ownerJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$", hasSize(1)))
                .andExpect(jsonPath("$[0].cells").value(6))
                .andExpect(jsonPath("$[0].undoable").value(true));

        mvc.perform(post(url("/imports/" + importId + "/undo")).with(fixture.ownerJwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.restored").value(6))
                .andExpect(jsonPath("$.revision").value(revision + 2));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_entry WHERE gradebook_id = ? AND (grade IS NOT "
                + "NULL OR mark_id IS NOT NULL)", Long.class, fixture.gradebookId)).isZero();

        mvc.perform(post(url("/imports/" + importId + "/undo")).with(fixture.ownerJwt()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SHEETS_IMPORT_ALREADY_UNDONE"));
        mvc.perform(get(url("/imports")).with(fixture.ownerJwt()))
                .andExpect(jsonPath("$[0].undoable").value(false));
    }

    @Test
    void aStaleRevisionIsAConflictAndWritesNothing() throws Exception {
        JsonNode preview = previewJson(fixture.ownerJwt());
        jdbc.update("UPDATE gradebook SET revision = revision + 1 WHERE id = ?", fixture.gradebookId);

        mvc.perform(post(url("/apply")).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content(apply(preview, null, null)))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SHEETS_REVISION_CHANGED"))
                .andExpect(jsonPath("$.currentRevision").value(fixture.revision()));
        assertThat(fixture.entries()).isZero();
    }

    @Test
    void anUndoAfterSomeoneChangedACellIsAConflict() throws Exception {
        JsonNode preview = previewJson(fixture.ownerJwt());
        String importId = JSON.readTree(mvc.perform(post(url("/apply")).with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON).content(apply(preview, null, null)))
                .andExpect(status().isOk()).andReturn().getResponse().getContentAsString())
                .get("importId").asString();
        jdbc.update("UPDATE journal_entry SET grade = 3, version = version + 1 WHERE column_id = ? AND student_id = ?",
                monday.getId(), students.get(0));

        mvc.perform(post(url("/imports/" + importId + "/undo")).with(fixture.ownerJwt()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SHEETS_UNDO_CONFLICT"))
                .andExpect(jsonPath("$.changedCells").value(1));
        assertThat(jdbc.queryForObject("SELECT grade FROM journal_entry WHERE column_id = ? AND student_id = ?",
                Integer.class, monday.getId(), students.get(0))).isEqualTo(3);
    }

    @Test
    void onlyTheOwnerOrAnAdminWithAReasonMigrates() throws Exception {
        preview(fixture.curatorJwt(), sheet()).andExpect(status().isForbidden());
        preview(fixture.strangerJwt(), sheet()).andExpect(status().isForbidden());
        mvc.perform(get(url("/imports")).with(fixture.strangerJwt())).andExpect(status().isForbidden());

        JsonNode preview = previewJson(TestJwts.admin());
        mvc.perform(post(url("/apply")).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content(apply(preview, null, null)))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("reason"));
        mvc.perform(post(url("/apply")).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content(apply(preview, null, "Перенесення журналу на прохання викладача")))
                .andExpect(status().isOk());
        assertThat(fixture.entries()).isPositive();
    }

    @Test
    void aPreviewOfAnotherAccountOrAnExpiredOneIsNotFound() throws Exception {
        JsonNode preview = previewJson(fixture.ownerJwt());

        mvc.perform(post(url("/apply")).with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content(apply(preview, null, "причина")))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.code").value("SHEETS_PREVIEW_EXPIRED"));
        clock.stopAt(JournalFixture.NOW.plusSeconds(31 * 60));
        mvc.perform(post(url("/apply")).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content(apply(preview, null, null)))
                .andExpect(status().isNotFound());
    }

    @Test
    void overridesAreCheckedAndADryRunReturnsTheNewPlan() throws Exception {
        JsonNode preview = previewJson(fixture.ownerJwt());
        int unresolved = preview.at("/columns").valueStream()
                .filter(c -> c.get("header").asString().equals("Тема 5")).findFirst().orElseThrow()
                .get("index").asInt();
        int monday16 = preview.at("/columns").valueStream()
                .filter(c -> c.get("header").asString().equals("16.11")).findFirst().orElseThrow()
                .get("index").asInt();

        // два стовпці таблиці на одну пару — помилка
        mvc.perform(post(url("/apply")).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content(apply(preview, "\"columns\":[{\"index\":%d,\"targetColumnId\":\"%s\"}]"
                                .formatted(unresolved, monday.getId()), null)))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("SHEETS_OVERRIDE_INVALID"));
        mvc.perform(post(url("/apply")).with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content(apply(preview, "\"students\":[{\"row\":2,\"studentId\":\"%s\"}]"
                                .formatted(UUID.randomUUID()), null)))
                .andExpect(status().isUnprocessableContent());

        mvc.perform(post(url("/apply")).param("dryRun", "true").with(fixture.ownerJwt())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(apply(preview, ("\"columns\":[{\"index\":%d,\"targetColumnId\":null},"
                                + "{\"index\":%d,\"targetColumnId\":\"%s\"}]")
                                .formatted(monday16, unresolved, monday.getId()), null)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.columns[?(@.header == 'Тема 5')].status").value("MANUAL"))
                .andExpect(jsonPath("$.columns[?(@.header == '16.11')].status").value("SKIPPED"));
        assertThat(fixture.entries()).isZero();
    }

    @Test
    void refusesFilesItCannotRead() throws Exception {
        preview(fixture.ownerJwt(), zip("mimetype", "application/vnd.oasis.opendocument.spreadsheet"))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("SHEETS_FORMAT_UNSUPPORTED"));
        preview(fixture.ownerJwt(), new byte[0])
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("SHEETS_EMPTY"));
        preview(fixture.ownerJwt(), "ПІБ;Телефон\nТестенко Олег;1\n".getBytes(StandardCharsets.UTF_8))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("SHEETS_LAYOUT_NOT_FOUND"));
    }

    /**
     * Three rows of the fixture's students (an exact name, an upper-case one, one with a typo), columns 16.11 (pair
     * of Monday), 17.11 (Tuesday: the Wednesday pair moved), 19.11, «Тема 5» (unknown) and «Сер.».
     */
    private byte[] sheet() throws IOException {
        try (Workbook workbook = new XSSFWorkbook(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            Sheet sheet = workbook.createSheet("СТП");
            row(sheet, 0, "Журнал 4КІ1");
            row(sheet, 1, "№", "ПІБ", "16.11", "17.11", "19.11", "Тема 5", "Сер.");
            row(sheet, 2, "1", "Тестенко Олег", "10", "", "11", "9", "10,5");
            row(sheet, 3, "2", "ПРИКЛАДНИЙ марія", "", "н", "", "", "");
            row(sheet, 4, "3", "Зразкова Ігр", "7", "8", "12", "", "9");
            workbook.write(out);
            return out.toByteArray();
        }
    }

    private static void row(Sheet sheet, int index, String... values) {
        Row row = sheet.createRow(index);
        for (int i = 0; i < values.length; i++) {
            if (!values[i].isEmpty()) {
                row.createCell(i).setCellValue(values[i]);
            }
        }
    }

    private JsonNode previewJson(JwtRequestPostProcessor jwt) throws Exception {
        MvcResult result = preview(jwt, sheet()).andExpect(status().isOk()).andReturn();
        return JSON.readTree(result.getResponse().getContentAsString());
    }

    private ResultActions preview(JwtRequestPostProcessor jwt, byte[] content) throws Exception {
        return mvc.perform(multipart(url("/preview"))
                .file(new MockMultipartFile("file", "journal.xlsx", "application/octet-stream", content))
                .with(jwt));
    }

    private static String apply(JsonNode preview, String students, String reason) {
        String overrides = students == null ? "" : ",\"overrides\":{" + students + "}";
        String why = reason == null ? "" : ",\"reason\":\"" + reason + "\"";
        return "{\"suggestionId\":\"%s\",\"gradebookRevision\":%d%s%s}".formatted(
                preview.get("suggestionId").asString(), preview.get("gradebookRevision").asLong(), overrides, why);
    }

    private String url(String tail) {
        return "/api/me/journal/gradebooks/" + fixture.gradebookId + "/migration" + tail;
    }

    private static byte[] zip(String name, String content) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        try (ZipOutputStream zip = new ZipOutputStream(out)) {
            zip.putNextEntry(new ZipEntry(name));
            zip.write(content.getBytes(StandardCharsets.UTF_8));
            zip.closeEntry();
        }
        return out.toByteArray();
    }
}
