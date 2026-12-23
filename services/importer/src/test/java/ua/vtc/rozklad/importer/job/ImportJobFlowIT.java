package ua.vtc.rozklad.importer.job;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.context.annotation.Import;
import org.springframework.core.task.SyncTaskExecutor;
import org.springframework.core.task.TaskExecutor;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.mock.web.MockMultipartFile;
import org.springframework.test.context.bean.override.convention.TestBean;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.importer.ai.AiExtractionPort;
import ua.vtc.rozklad.importer.ai.AiPurpose;
import ua.vtc.rozklad.importer.ai.AiUsageRecord;
import ua.vtc.rozklad.importer.ai.AiUsageRepository;
import ua.vtc.rozklad.importer.ai.FakeAiAdapter;
import ua.vtc.rozklad.importer.apply.CoreImportClient;
import ua.vtc.rozklad.importer.apply.CoreImportException;
import ua.vtc.rozklad.importer.apply.CoreImportPayloads;
import ua.vtc.rozklad.importer.catalog.CatalogPort;
import ua.vtc.rozklad.importer.catalog.CatalogSnapshot;
import ua.vtc.rozklad.importer.catalog.CatalogUnavailableException;
import ua.vtc.rozklad.importer.config.Ids;
import ua.vtc.rozklad.importer.support.SeedFiles;
import ua.vtc.rozklad.importer.support.TestCalendars;
import ua.vtc.rozklad.importer.support.TestCatalogs;
import ua.vtc.rozklad.importer.support.TestTokens;
import ua.vtc.rozklad.importer.support.TestcontainersConfiguration;

/**
 * The whole job lifecycle on real PostgreSQL: upload → parse (synchronous executor) → review →
 * mappings → apply through a stubbed core, with idempotent re-apply and resumption after a failed
 * step; AI jobs with the fake adapter, usage accounting and the daily budget.
 */
@SpringBootTest(properties = {"app.ai.provider=fake", "app.ai.daily-budget-usd=1.00", "app.import.max-file-size=5MB"})
@AutoConfigureMockMvc
@Import(TestcontainersConfiguration.class)
class ImportJobFlowIT {

    @TestBean(name = ImportExecutorConfig.EXECUTOR)
    TaskExecutor importJobExecutor;

    static TaskExecutor importJobExecutor() {
        return new SyncTaskExecutor();
    }

    @MockitoBean
    CatalogPort catalog;

    @MockitoBean
    CoreImportClient core;

    @Autowired
    MockMvc mockMvc;

    @Autowired
    JsonMapper jsonMapper;

    @Autowired
    AiExtractionPort aiPort;

    @Autowired
    AiUsageRepository aiUsage;

    @Autowired
    ImportJobRepository jobs;

    @Autowired
    ImportJobProcessor processor;

    @Autowired
    TransactionTemplate transaction;

    @Autowired
    JdbcClient jdbc;

    @BeforeEach
    void setUp() {
        reset(catalog, core);
        // записи обліку ШІ лише вставляються (Persistable.isNew), тож deleteAll() їх не видаляв
        aiUsage.deleteAllInBatch();
        ((FakeAiAdapter) aiPort).reset();
        when(catalog.snapshot()).thenReturn(TestCatalogs.college());
    }

    @Test
    void timetableIsReviewedMappedAndAppliedOnce() throws Exception {
        JsonNode uploaded = upload("schedule-2025-26.xlsx", "TIMETABLE_XLSX", TestCatalogs.SEMESTER, null);
        assertThat(uploaded.get("status").asString()).isEqualTo("UPLOADED");
        UUID id = UUID.fromString(uploaded.get("id").asString());

        JsonNode parsed = job(id);
        assertThat(parsed.get("status").asString()).isEqualTo("NEEDS_REVIEW");
        assertThat(parsed.at("/summary/conflicts").asInt()).isEqualTo(1);
        assertThat(parsed.at("/summary/recognized").asInt()).isGreaterThanOrEqualTo(10);
        JsonNode firstRow = parsed.at("/report/0");
        assertThat(firstRow.get("raw").asString()).isEqualTo("Стець");
        assertThat(firstRow.at("/suggestions/0/id").asString()).isEqualTo(TestCatalogs.STETSIO.toString());
        assertThat(parsed.at("/draft/lessons").size()).isGreaterThan(1000);
        assertThat(parsed.get("canApply").asBoolean()).isFalse();

        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("IMPORT_NEEDS_REVIEW"));

        String mapping = """
                {"mappings":[{"type":"TEACHER","raw":"Стець","createNew":{},"addAlias":false},
                             {"type":"DISCIPLINE","raw":"НДЕКС","targetId":"%s","addAlias":true}]}
                """.formatted(TestCatalogs.NDEKSM);
        mockMvc.perform(put("/api/import/jobs/{id}/mappings", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON).content(mapping))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("READY"))
                .andExpect(jsonPath("$.summary.conflicts").value(0))
                .andExpect(jsonPath("$.mappings.length()").value(2));

        when(core.importCatalog(any(), anyString())).thenReturn(jsonMapper.readTree("{\"created\":120,\"updated\":0}"));
        when(core.importTimetable(any(), anyString()))
                .thenReturn(jsonMapper.readTree("{\"versionId\":\"00000000-0000-4000-8000-00000000aaaa\"}"));
        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.status").value("APPLYING"));

        JsonNode applied = job(id);
        assertThat(applied.get("status").asString()).isEqualTo("APPLIED");
        assertThat(applied.at("/result/timetable/versionId").asString()).isEqualTo("00000000-0000-4000-8000-00000000aaaa");

        ArgumentCaptor<CoreImportPayloads.CatalogRequest> catalogRequest =
                ArgumentCaptor.forClass(CoreImportPayloads.CatalogRequest.class);
        verify(core).importCatalog(catalogRequest.capture(), eq("import-job:" + id + ":catalog"));
        assertThat(catalogRequest.getValue().teachers()).extracting(CoreImportPayloads.Teacher::shortName)
                .contains("Стець", "Гарболінська", "Вихристюк Ю.А.")
                .doesNotContain("Кренцін", "Кренцін М.Д.", "Харченко О.А.", "Непийвода");
        assertThat(catalogRequest.getValue().groups()).extracting(CoreImportPayloads.Group::code)
                .contains("1КІ1", "1ТК1").doesNotContain("4КІ1").hasSize(55);
        // 4КІ2 є в каталозі, але без підгруп, за якими файл її ділить: лише вони й надсилаються
        assertThat(catalogRequest.getValue().groups()).filteredOn(group -> group.code().equals("4КІ2"))
                .containsExactly(CoreImportPayloads.Group.missingSubgroups("4КІ2", List.of(1, 2)));
        assertThat(catalogRequest.getValue().rooms()).extracting(CoreImportPayloads.Room::name)
                .doesNotContain("308", "с.з.").contains("с.п.");
        assertThat(catalogRequest.getValue().aliases()).extracting(CoreImportPayloads.Alias::alias)
                .contains("НДЕКС", "Граболінська", "Герасменко");

        ArgumentCaptor<CoreImportPayloads.TimetableRequest> timetable =
                ArgumentCaptor.forClass(CoreImportPayloads.TimetableRequest.class);
        verify(core).importTimetable(timetable.capture(), eq("import-job:" + id + ":timetable"));
        assertThat(timetable.getValue().semesterId()).isEqualTo(TestCatalogs.SEMESTER);
        assertThat(timetable.getValue().lessons()).hasSize(applied.at("/draft/lessons").size());
        assertThat(timetable.getValue().lessons())
                .filteredOn(lesson -> lesson.groupCode().equals("4КІ1") && "СТП".equals(lesson.disciplineShortName()))
                .isNotEmpty()
                .allMatch(lesson -> "Кренцін М.Д.".equals(lesson.teacherShortName()));

        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.status").value("APPLIED"));
        verify(core, times(1)).importCatalog(any(), anyString());
        verify(core, times(1)).importTimetable(any(), anyString());
    }

    /**
     * Stand, schedule-2025-26.xlsx: spellings merged while parsing («Граболінська», «Герасменко») came back as
     * TEACHER/DISCIPLINE rows without {@code matched}; the web offered them as «Створимо нового…» and the server
     * refused the whole PUT …/mappings with 400. Remarks are now {@code mappable: false}, and every other entity
     * row without a match is a draft entity the server accepts a decision for.
     */
    @Test
    void parseRemarksAreNotMappableAndEveryOtherOpenRowTakesADecision() throws Exception {
        UUID id = UUID.fromString(upload("schedule-2025-26.xlsx", "TIMETABLE_XLSX", TestCatalogs.SEMESTER, null)
                .get("id").asString());
        JsonNode parsed = job(id);

        List<JsonNode> remarks = new ArrayList<>();
        List<String> mappings = new ArrayList<>();
        for (JsonNode row : parsed.get("report")) {
            String type = row.get("type").asString();
            if (!List.of("TEACHER", "DISCIPLINE", "GROUP", "ROOM").contains(type) || row.has("matched")) {
                continue;
            }
            if (row.has("mappable")) {
                assertThat(row.get("mappable").asBoolean()).isFalse();
                remarks.add(row);
                continue;
            }
            String raw = jsonMapper.writeValueAsString(row.get("raw").asString());
            mappings.add(row.path("suggestions").isEmpty()
                    ? "{\"type\":\"%s\",\"raw\":%s,\"createNew\":{},\"addAlias\":false}".formatted(type, raw)
                    : "{\"type\":\"%s\",\"raw\":%s,\"targetId\":\"%s\",\"addAlias\":false}".formatted(type, raw,
                            row.at("/suggestions/0/id").asString()));
        }
        assertThat(remarks).extracting(row -> row.get("raw").asString())
                .as("in-file merges are remarks, not new records").isNotEmpty();
        assertThat(parsed.at("/summary/conflicts").asInt()).as("remarks never block").isEqualTo(1);

        // по 200: сервер приймає не більше 500 за раз, а рішення зливаються з попередніми
        for (int from = 0; from < mappings.size(); from += 200) {
            List<String> chunk = mappings.subList(from, Math.min(mappings.size(), from + 200));
            mockMvc.perform(put("/api/import/jobs/{id}/mappings", id).with(TestTokens.admin())
                            .contentType(MediaType.APPLICATION_JSON)
                            .content("{\"mappings\":[" + String.join(",", chunk) + "]}"))
                    .andExpect(status().isOk());
        }
        assertThat(job(id).get("status").asString()).isEqualTo("READY");
    }

    @Test
    void failedApplyStepIsResumedWithoutRepeatingDoneSteps() throws Exception {
        when(catalog.snapshot()).thenReturn(ua.vtc.rozklad.importer.catalog.CatalogSnapshot.empty());
        UUID id = UUID.fromString(upload("schedule-2025-26.xlsx", "TIMETABLE_XLSX", null, null).get("id").asString());
        assertThat(job(id).get("status").asString()).isEqualTo("READY");

        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("SEMESTER_REQUIRED"));

        when(core.importCatalog(any(), anyString())).thenReturn(jsonMapper.readTree("{\"created\":300}"));
        when(core.importTimetable(any(), anyString()))
                .thenThrow(new CoreImportException(503, "Core недоступний: не вдалося виконати імпорт.", null))
                .thenReturn(jsonMapper.readTree("{\"versionId\":\"00000000-0000-4000-8000-00000000bbbb\"}"));
        String body = "{\"semesterId\":\"" + TestCatalogs.SEMESTER + "\"}";
        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isAccepted());
        JsonNode failed = job(id);
        assertThat(failed.get("status").asString()).isEqualTo("FAILED");
        assertThat(failed.get("error").asString()).contains("Core недоступний");
        assertThat(failed.at("/result/catalog/created").asInt()).isEqualTo(300);
        assertThat(failed.get("canApply").asBoolean()).isTrue();

        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isAccepted());
        assertThat(job(id).get("status").asString()).isEqualTo("APPLIED");
        verify(core, times(1)).importCatalog(any(), anyString());
        verify(core, times(2)).importTimetable(any(), anyString());
    }

    /**
     * Core rejects the second step after the catalog step was stored; the admin fixes a mapping
     * (an existing teacher becomes a new one). The stored catalog step was built from the old
     * mappings, so it must be sent again with the new teacher instead of being skipped.
     */
    @Test
    void changedMappingsAfterACoreRejectionRepeatTheCatalogStep() throws Exception {
        UUID id = UUID.fromString(upload("schedule-2025-26.xlsx", "TIMETABLE_XLSX", TestCatalogs.SEMESTER, null)
                .get("id").asString());
        String toExisting = """
                {"mappings":[{"type":"TEACHER","raw":"Стець","targetId":"%s","addAlias":false},
                             {"type":"DISCIPLINE","raw":"НДЕКС","targetId":"%s","addAlias":true}]}
                """.formatted(TestCatalogs.STETSIO, TestCatalogs.NDEKSM);
        mockMvc.perform(put("/api/import/jobs/{id}/mappings", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON).content(toExisting))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("READY"));

        when(core.importCatalog(any(), anyString())).thenReturn(jsonMapper.readTree("{\"created\":120}"));
        when(core.importTimetable(any(), anyString()))
                .thenThrow(new CoreImportException(422, "Сервер розкладу не прийняв розклад: викладача не знайдено.",
                        null))
                .thenReturn(jsonMapper.readTree("{\"versionId\":\"00000000-0000-4000-8000-00000000cccc\"}"));
        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isAccepted());
        JsonNode rejected = job(id);
        assertThat(rejected.get("status").asString()).isEqualTo("NEEDS_REVIEW");
        assertThat(rejected.at("/result/catalog/created").asInt()).isEqualTo(120);

        String toNew = """
                {"mappings":[{"type":"TEACHER","raw":"Стець","createNew":{},"addAlias":false},
                             {"type":"DISCIPLINE","raw":"НДЕКС","targetId":"%s","addAlias":true}]}
                """.formatted(TestCatalogs.NDEKSM);
        mockMvc.perform(put("/api/import/jobs/{id}/mappings", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON).content(toNew))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("READY"));
        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isAccepted());

        assertThat(job(id).get("status").asString()).isEqualTo("APPLIED");
        ArgumentCaptor<CoreImportPayloads.CatalogRequest> catalogRequests =
                ArgumentCaptor.forClass(CoreImportPayloads.CatalogRequest.class);
        verify(core, times(2)).importCatalog(catalogRequests.capture(), eq("import-job:" + id + ":catalog"));
        assertThat(catalogRequests.getAllValues().getFirst().teachers()).extracting(CoreImportPayloads.Teacher::shortName)
                .doesNotContain("Стець");
        assertThat(catalogRequests.getAllValues().getLast().teachers()).extracting(CoreImportPayloads.Teacher::shortName)
                .contains("Стець");
        verify(core, times(2)).importTimetable(any(), anyString());
    }

    /**
     * A restart lands between storing the last step (core already created the timetable version)
     * and marking the job applied. Review edits would change what that step sends under the same
     * Idempotency-Key, which core refuses with 409 forever: they are refused, and apply only
     * finishes the job (without the catalog, which is not needed any more).
     */
    @Test
    void jobWhoseLastStepCoreAcceptedIsFinishedNotEditedAfterARestart() throws Exception {
        UUID id = UUID.fromString(upload("schedule-2025-26.xlsx", "TIMETABLE_XLSX", TestCatalogs.SEMESTER, null)
                .get("id").asString());
        String mapping = """
                {"mappings":[{"type":"TEACHER","raw":"Стець","createNew":{},"addAlias":false},
                             {"type":"DISCIPLINE","raw":"НДЕКС","targetId":"%s","addAlias":true}]}
                """.formatted(TestCatalogs.NDEKSM);
        mockMvc.perform(put("/api/import/jobs/{id}/mappings", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON).content(mapping))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("READY"));
        JsonNode steps = jsonMapper.readTree("""
                {"catalog":{"created":120},"timetable":{"versionId":"00000000-0000-4000-8000-00000000dddd"}}""");
        transaction.executeWithoutResult(status -> {
            ImportJob job = jobs.findById(id).orElseThrow();
            job.startApplying(TestCatalogs.SEMESTER, Instant.now());
            job.checkpoint(steps, Instant.now());
        });
        processor.recoverAfterRestart();
        JsonNode interrupted = job(id);
        assertThat(interrupted.get("status").asString()).isEqualTo("FAILED");
        assertThat(interrupted.get("canApply").asBoolean()).isTrue();

        mockMvc.perform(put("/api/import/jobs/{id}/options", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":%d,\"options\":{\"versionName\":\"Інша назва\"}}"
                                .formatted(interrupted.get("version").asLong())))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.containsString(
                        "Застосуйте імпорт ще раз, щоб завершити його")));
        mockMvc.perform(put("/api/import/jobs/{id}/mappings", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON).content(mapping))
                .andExpect(status().isConflict());

        when(catalog.snapshot()).thenThrow(new CatalogUnavailableException("Не вдалося отримати каталог з core.", null));
        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isAccepted());
        JsonNode applied = job(id);
        assertThat(applied.get("status").asString()).isEqualTo("APPLIED");
        assertThat(applied.at("/result/timetable/versionId").asString()).isEqualTo("00000000-0000-4000-8000-00000000dddd");
        assertThat(applied.at("/options/versionName").isMissingNode()).isTrue();
        verify(core, never()).importCatalog(any(), anyString());
        verify(core, never()).importTimetable(any(), anyString());
    }

    /**
     * The database failed when the worker stored the outcome: the job stays APPLYING with nobody working on it, and
     * another apply only answered APPLYING. It comes back without a restart; an upload nobody parsed is parsed.
     */
    @Test
    void jobsNoWorkerHoldsAreRecoveredWithoutARestart() throws Exception {
        when(catalog.snapshot()).thenReturn(ua.vtc.rozklad.importer.catalog.CatalogSnapshot.empty());
        when(core.importTimetable(any(), anyString()))
                .thenReturn(jsonMapper.readTree("{\"versionId\":\"00000000-0000-4000-8000-00000000ffff\"}"));
        UUID applying = UUID.fromString(upload("schedule-2025-26.xlsx", "TIMETABLE_XLSX", TestCatalogs.SEMESTER, null)
                .get("id").asString());
        UUID uploaded = UUID.fromString(upload("schedule-2025-26.xlsx", "TIMETABLE_XLSX", TestCatalogs.SEMESTER, null)
                .get("id").asString());
        transaction.executeWithoutResult(status ->
                jobs.findById(applying).orElseThrow().startApplying(null, Instant.now()));
        jdbc.sql("UPDATE import_job SET status = 'UPLOADED', updated_at = now() WHERE id = ?").param(uploaded).update();

        processor.recoverLost();
        assertThat(job(applying).get("status").asString()).as("just queued").isEqualTo("APPLYING");
        assertThat(job(uploaded).get("status").asString()).as("just uploaded").isEqualTo("UPLOADED");

        age(applying);
        age(uploaded);
        processor.recoverLost();

        JsonNode lost = job(applying);
        assertThat(lost.get("status").asString()).isEqualTo("FAILED");
        assertThat(lost.get("error").asString()).contains("Застосуйте імпорт ще раз");
        assertThat(job(uploaded).get("status").asString()).isEqualTo("READY");
        mockMvc.perform(post("/api/import/jobs/{id}/apply", applying).with(TestTokens.admin()))
                .andExpect(status().isAccepted());
        assertThat(job(applying).get("status").asString()).isEqualTo("APPLIED");
    }

    @Test
    void aSlowJobThatAWorkerHoldsIsNotTakenForLost() throws Exception {
        when(catalog.snapshot()).thenReturn(ua.vtc.rozklad.importer.catalog.CatalogSnapshot.empty());
        UUID id = UUID.fromString(upload("schedule-2025-26.xlsx", "TIMETABLE_XLSX", TestCatalogs.SEMESTER, null)
                .get("id").asString());
        when(core.importTimetable(any(), anyString())).thenAnswer(call -> {
            age(id);
            processor.recoverLost();
            assertThat(job(id).get("status").asString()).isEqualTo("APPLYING");
            return jsonMapper.readTree("{\"versionId\":\"00000000-0000-4000-8000-00000000abcd\"}");
        });

        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isAccepted());

        assertThat(job(id).get("status").asString()).isEqualTo("APPLIED");
    }

    /** The job was last touched ten minutes ago. */
    private void age(UUID id) {
        jdbc.sql("UPDATE import_job SET updated_at = now() - interval '10 minutes' WHERE id = ?").param(id).update();
    }

    @Test
    void catalogOutageBlocksReviewUntilMatchingIsRepeated() throws Exception {
        when(catalog.snapshot()).thenThrow(new CatalogUnavailableException("Не вдалося отримати каталог з core.", null));
        UUID id = UUID.fromString(upload("schedule-2025-26.xlsx", "TIMETABLE_XLSX", TestCatalogs.SEMESTER, null)
                .get("id").asString());
        JsonNode parsed = job(id);
        assertThat(parsed.get("status").asString()).isEqualTo("NEEDS_REVIEW");
        assertThat(parsed.at("/report/0/type").asString()).isEqualTo("CATALOG");

        mockMvc.perform(put("/api/import/jobs/{id}/mappings", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"mappings\":[]}"))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:service-unavailable"));

        reset(catalog);
        when(catalog.snapshot()).thenReturn(TestCatalogs.college());
        mockMvc.perform(put("/api/import/jobs/{id}/mappings", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"mappings\":[]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.summary.conflicts").value(1));
    }

    @Test
    void orderPhotoIsRecognizedByAiWithUsageAccounting() throws Exception {
        ((FakeAiAdapter) aiPort).reply(AiPurpose.ORDER_DOCUMENT, """
                {"number":35,"kind":"ORDER","parentNumber":null,"date":"2026-10-19","weekdayLabel":"ПОНЕДІЛОК",
                 "parityLabel":"ЗНАМЕННИК","rows":[
                   {"section":"CHANGES","groupCode":"4КІ1","pairLabel":"2","rowType":"REPLACEMENT","fromDiscipline":"СТП",
                    "fromTeacher":"Кренцін","reasonText":"Зв.зам.","toDiscipline":"НДКС","toTeacher":"Непийвода","roomText":"6"},
                   {"section":"CHANGES","groupCode":"1ТК1","pairLabel":"1","rowType":"CANCELLATION","fromDiscipline":"Ін. мова",
                    "fromTeacher":"Крисак Л. (п.)","reasonText":"Відп.","toDiscipline":null,"toTeacher":null,"roomText":null}],
                 "notes":["Групи 4КІ з 01.09.26р. по 31.10.26 навчаються – дистанційно."],
                 "signatoryPosition":"Заступник директора з НР","signatoryName":"Микола ПОЛІЩУК","warnings":[]}
                """, 2400, 900);
        UUID id = UUID.fromString(upload("orders/order-035-2026-10-19.jpg", "ORDER_DOCUMENT", null, null)
                .get("id").asString());

        JsonNode parsed = job(id);
        // рядки, прочитані ШІ, без звірки людиною застосувати не можна
        assertThat(parsed.get("status").asString()).isEqualTo("NEEDS_REVIEW");
        assertThat(parsed.get("canApply").asBoolean()).isFalse();
        assertThat(parsed.at("/draft/number").asInt()).isEqualTo(35);
        assertThat(parsed.at("/draft/date").asString()).isEqualTo("2026-10-19");
        assertThat(parsed.at("/draft/rows/1/rowType").asString()).isEqualTo("CANCELLATION");
        assertThat(parsed.at("/ai/inputTokens").asLong()).isEqualTo(2400);
        assertThat(parsed.at("/ai/costUsd").decimalValue()).isPositive();
        assertThat(((FakeAiAdapter) aiPort).requests()).singleElement()
                .satisfies(request -> assertThat(request.documents()).singleElement()
                        .satisfies(document -> assertThat(document.mediaType()).isEqualTo("image/jpeg")));

        mockMvc.perform(get("/api/import/ai/usage").with(TestTokens.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.today.calls").value(1))
                .andExpect(jsonPath("$.today.inputTokens").value(2400))
                .andExpect(jsonPath("$.dailyBudgetUsd").value(1.0))
                .andExpect(jsonPath("$.model.vision").value("claude-sonnet-5-5"));

        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("IMPORT_NEEDS_REVIEW"));

        // адміністратор виправляє другий рядок (кабінет «С.з.» ШІ не прочитав) і зберігає звірені рядки
        String reviewed = """
                {"version":%d,"number":35,"kind":"ORDER","date":"2026-10-19","weekdayLabel":"ПОНЕДІЛОК",
                 "parityLabel":"ЗНАМЕННИК","rows":[
                   {"section":"CHANGES","groupCode":"4КІ1","pairLabel":"2","rowType":"REPLACEMENT","fromDiscipline":"СТП",
                    "fromTeacher":"Кренцін","reasonText":"Зв.зам.","toDiscipline":"НДКС","toTeacher":"Непийвода","roomText":"6"},
                   {"section":"CHANGES","groupCode":"1ТК1","pairLabel":"1","fromDiscipline":"Ін. мова",
                    "fromTeacher":"Крисак Л. (п.)","reasonText":"Відп.","toDiscipline":"Пари не буде","roomText":null},
                   {"section":"CHANGES","groupCode":"3КІ1","pairLabel":"1-3","fromDiscipline":"ФК","fromTeacher":"Бурбела",
                    "reasonText":"Вичит."}],
                 "notes":["Групи 4КІ з 01.09.26р. по 31.10.26 навчаються – дистанційно."],
                 "signatoryPosition":"Заступник директора з НР","signatoryName":"Микола ПОЛІЩУК"}
                """.formatted(parsed.get("version").asLong());
        mockMvc.perform(put("/api/import/jobs/{id}/draft", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON).content(reviewed))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("READY"))
                .andExpect(jsonPath("$.draft.reviewed").value(true))
                .andExpect(jsonPath("$.draft.rows[1].rowType").value("CANCELLATION"))
                .andExpect(jsonPath("$.draft.rows[2].rowType").value("FINISHED"));
        mockMvc.perform(put("/api/import/jobs/{id}/draft", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON).content(reviewed))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:stale-data"));

        when(core.importChanges(any(), anyString())).thenReturn(jsonMapper.readTree("{\"items\":3}"));
        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin())).andExpect(status().isAccepted());
        assertThat(job(id).get("status").asString()).isEqualTo("APPLIED");
        ArgumentCaptor<CoreImportPayloads.ChangesRequest> changes = ArgumentCaptor.forClass(CoreImportPayloads.ChangesRequest.class);
        verify(core).importChanges(changes.capture(), anyString());
        assertThat(changes.getValue().date()).isEqualTo(LocalDate.of(2026, 10, 19));
        assertThat(changes.getValue().items()).hasSize(3);
        assertThat(changes.getValue().replace()).isTrue();
    }

    /** A header-less reading cannot become READY, and a core rejection at apply goes back to review. */
    @Test
    void orderHeaderIsRequiredAndACoreRejectionReturnsTheJobToReview() throws Exception {
        ((FakeAiAdapter) aiPort).reply(AiPurpose.ORDER_DOCUMENT, """
                {"number":null,"kind":"ORDER","parentNumber":null,"date":null,"weekdayLabel":null,"parityLabel":null,
                 "rows":[{"section":"CHANGES","groupCode":"4КІ1","pairLabel":"2","rowType":"REPLACEMENT",
                   "fromDiscipline":"СТП","fromTeacher":"Кренцін","reasonText":"Зв.зам.","toDiscipline":"НДКС",
                   "toTeacher":"Непийвода","roomText":"6"}],
                 "notes":[],"signatoryPosition":null,"signatoryName":null,"warnings":[]}
                """, 2000, 500);
        UUID id = UUID.fromString(upload("orders/order-035-2026-10-19.jpg", "ORDER_DOCUMENT", null, null)
                .get("id").asString());
        String rows = """
                "rows":[{"section":"CHANGES","groupCode":"4КІ1","pairLabel":"2","rowType":"REPLACEMENT",
                  "fromDiscipline":"СТП","fromTeacher":"Кренцін","reasonText":"Зв.зам.","toDiscipline":"НДКС",
                  "toTeacher":"Непийвода","roomText":"6"}]""";

        mockMvc.perform(put("/api/import/jobs/{id}/draft", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":%d,\"number\":null,\"date\":\"1999-01-01\",%s}"
                                .formatted(job(id).get("version").asLong(), rows)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("NEEDS_REVIEW"))
                .andExpect(jsonPath("$.canApply").value(false))
                .andExpect(jsonPath("$.report[?(@.severity == 'ERROR')].message").value(org.hamcrest.Matchers
                        .hasItems("Вкажіть номер розпорядження: його не розпізнано.",
                                "Дата має бути в межах 2000–2100 років.")));

        // дата з одруком: core відхиляє номер, завдання повертається на перевірку, а не в FAILED
        mockMvc.perform(put("/api/import/jobs/{id}/draft", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":%d,\"number\":35,\"date\":\"2026-10-20\",%s}"
                                .formatted(job(id).get("version").asLong(), rows)))
                .andExpect(jsonPath("$.status").value("READY"));
        when(core.importChanges(any(), anyString())).thenThrow(new CoreImportException(409,
                "Core відхилив імпорт (/api/admin/import/changes, HTTP 409): Розпорядження №35 уже є в семестрі.", null));
        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin())).andExpect(status().isAccepted());
        JsonNode rejected = job(id);
        assertThat(rejected.get("status").asString()).isEqualTo("NEEDS_REVIEW");
        assertThat(rejected.get("error").asString()).contains("№35 уже є в семестрі");
        // r5-ai-imports-68: нічого в звіті не блокує — після виправлення в core можна застосувати ще раз
        assertThat(rejected.get("canApply").asBoolean()).isTrue();

        reset(core);
        when(core.importChanges(any(), anyString())).thenReturn(jsonMapper.readTree("{\"items\":1}"));
        mockMvc.perform(put("/api/import/jobs/{id}/draft", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":%d,\"number\":35,\"date\":\"2026-10-19\",%s}"
                                .formatted(rejected.get("version").asLong(), rows)))
                .andExpect(jsonPath("$.status").value("READY"));
        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin())).andExpect(status().isAccepted());
        assertThat(job(id).get("status").asString()).isEqualTo("APPLIED");
        ArgumentCaptor<CoreImportPayloads.ChangesRequest> changes = ArgumentCaptor.forClass(CoreImportPayloads.ChangesRequest.class);
        verify(core).importChanges(changes.capture(), anyString());
        assertThat(changes.getValue().date()).isEqualTo(LocalDate.of(2026, 10, 19));
        assertThat(((FakeAiAdapter) aiPort).requests()).as("one paid reading").hasSize(1);
    }

    @Test
    void exhaustedDailyBudgetRejectsAiUploadsWith429() throws Exception {
        LocalDate today = LocalDate.now(ZoneId.of("Europe/Kyiv"));
        aiUsage.save(new AiUsageRecord(Ids.newId(), Instant.now(), today, AiPurpose.ORDER_DOCUMENT, "claude-sonnet-5-5",
                100_000, 50_000, new BigDecimal("1.200000"), AiUsageRecord.Outcome.SUCCESS, null));

        mockMvc.perform(multipart("/api/import/jobs")
                        .file(file("orders/order-096-2026-05-22.jpg"))
                        .param("kind", "ORDER_DOCUMENT")
                        .with(TestTokens.admin()))
                .andExpect(status().isTooManyRequests())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:ai-budget-exceeded"))
                .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.containsString("бюджет")));
        assertThat(((FakeAiAdapter) aiPort).requests()).isEmpty();
    }

    @Test
    void uploadValidation() throws Exception {
        mockMvc.perform(multipart("/api/import/jobs")
                        .file(new MockMultipartFile("file", "note.txt", "text/plain", "просто текст".getBytes()))
                        .param("kind", "TIMETABLE_XLSX").with(TestTokens.admin()))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(jsonPath("$.title").value("Непідтримуваний файл"));
        mockMvc.perform(multipart("/api/import/jobs")
                        .file(file("programs/program-business-communications-fragment.docx"))
                        .param("kind", "TIMETABLE_XLSX").with(TestTokens.admin()))
                .andExpect(status().isUnsupportedMediaType())
                .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.containsString("XLSX")));
        mockMvc.perform(multipart("/api/import/jobs")
                        .file(file("schedule-2025-26.xlsx"))
                        .param("kind", "TIMETABLE_XLSX").param("options", "{\"sheetName\":\"x\"}").with(TestTokens.admin()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("options.sheetName"));
        mockMvc.perform(multipart("/api/import/jobs")
                        .file(file("orders/order-035-2026-10-19.jpg"))
                        .param("kind", "CURRICULUM").with(TestTokens.admin()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("options.semesterNumber"));
        byte[] tooLarge = new byte[5 * 1024 * 1024 + 1];
        System.arraycopy("%PDF-1.4".getBytes(), 0, tooLarge, 0, 8);
        mockMvc.perform(multipart("/api/import/jobs")
                        .file(new MockMultipartFile("file", "big.pdf", "application/pdf", tooLarge))
                        .param("kind", "DISCIPLINE_PROGRAM").with(TestTokens.admin()))
                .andExpect(status().isContentTooLarge());
        mockMvc.perform(multipart("/api/import/jobs").file(file("schedule-2025-26.xlsx"))
                        .param("kind", "TIMETABLE_XLSX").with(TestTokens.teacher()))
                .andExpect(status().isForbidden());
        verify(core, never()).importCatalog(any(), anyString());
    }

    @Test
    void listsJobsNewestFirstWithoutDrafts() throws Exception {
        UUID first = UUID.fromString(upload("programs/program-economics-it-projects.docx", "DISCIPLINE_PROGRAM",
                TestCatalogs.SEMESTER, "{\"groupCodes\":[\"4КІ1\"]}").get("id").asString());
        JsonNode program = job(first);
        assertThat(program.get("status").asString()).isEqualTo("READY");
        assertThat(program.at("/draft/hours/total").asInt()).isEqualTo(150);

        String page = mockMvc.perform(get("/api/import/jobs").param("kind", "DISCIPLINE_PROGRAM").with(TestTokens.admin()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        JsonNode list = jsonMapper.readTree(page);
        assertThat(list.get("items").get(0).get("id").asString()).isEqualTo(first.toString());
        assertThat(list.get("items").get(0).has("draft")).isFalse();
        assertThat(list.get("items").get(0).get("report").size()).isZero();
        assertThat(list.get("total").asLong()).isGreaterThanOrEqualTo(1);

        mockMvc.perform(get("/api/import/jobs/{id}", UUID.randomUUID()).with(TestTokens.admin()))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value("Завдання імпорту не знайдено."));
    }

    /**
     * r3-ai-imports-02: what apply needs (weekly hours, existing groups) is a blocking report row, not a
     * FAILED apply; the parameters are corrected on the job instead of uploading again.
     */
    @Test
    void programMissingWeeklyHoursOrAnUnknownGroupWaitsForReviewAndIsFixedByOptions() throws Exception {
        UUID id = UUID.fromString(upload("programs/working-program-ndeksm.doc", "DISCIPLINE_PROGRAM",
                TestCatalogs.SEMESTER, "{\"groupCodes\":[\"4КІ9\"]}").get("id").asString());
        JsonNode parsed = job(id);
        assertThat(parsed.get("status").asString()).isEqualTo("NEEDS_REVIEW");
        assertThat(parsed.get("canApply").asBoolean()).isFalse();
        assertThat(errorMessages(parsed))
                .contains("У програмі не вказано годин на тиждень — задайте «Годин на тиждень» у параметрах імпорту.")
                .anyMatch(message -> message.startsWith("Немає в каталозі. Цей імпорт не створює нових груп."));
        assertThat(messages(parsed)).noneMatch(message -> message.contains("буде створено (група)"));
        assertThat(parsed.get("report")).filteredOn(row -> row.has("creatable")).as("only the group cannot be created")
                .singleElement().satisfies(row -> {
                    assertThat(row.get("type").asString()).isEqualTo("GROUP");
                    assertThat(row.get("creatable").asBoolean()).isFalse();
                });
        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("IMPORT_NEEDS_REVIEW"))
                .andExpect(jsonPath("$.detail").value(org.hamcrest.Matchers.startsWith("Імпорт потребує перевірки: ")));
        // групу цей імпорт не створює — і за рішенням адміністратора теж
        mockMvc.perform(put("/api/import/jobs/{id}/mappings", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mappings\":[{\"type\":\"GROUP\",\"raw\":\"4КІ9\",\"createNew\":{},\"addAlias\":false}]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("mappings[0].createNew"));
        // параметр, що визначає розбір, не змінюють
        mockMvc.perform(put("/api/import/jobs/{id}/options", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":%d,\"options\":{\"groupCodes\":[\"4КІ1\"],\"sheet\":\"Аркуш\"}}"
                                .formatted(parsed.get("version").asLong())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("options.sheet"));
        mockMvc.perform(put("/api/import/jobs/{id}/options", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":%d,\"options\":{\"groupCodes\":[\"4КІ1\"],\"hoursPerWeek\":0}}"
                                .formatted(parsed.get("version").asLong())))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("options.hoursPerWeek"));

        String fixed = mockMvc.perform(put("/api/import/jobs/{id}/options", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":%d,\"options\":{\"groupCodes\":[\"4КІ1\"],\"hoursPerWeek\":2}}"
                                .formatted(parsed.get("version").asLong())))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.options.hoursPerWeek").value(2))
                .andExpect(jsonPath("$.options.groupCodes[0]").value("4КІ1"))
                .andReturn().getResponse().getContentAsString();
        JsonNode corrected = jsonMapper.readTree(fixed);
        assertThat(errorMessages(corrected)).noneMatch(message -> message.contains("годин на тиждень")
                || message.contains("нових груп"));
        // застаріла версія — 409
        mockMvc.perform(put("/api/import/jobs/{id}/options", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":%d,\"options\":{\"groupCodes\":[\"4КІ1\"]}}"
                                .formatted(parsed.get("version").asLong())))
                .andExpect(status().isConflict());
    }

    /**
     * The screen says «написання запамʼятали»: a program mapped to an existing discipline with {@code addAlias}
     * sends the spelling to core although nothing new is created, so the same file needs no decision next time.
     */
    @Test
    void programMappedToAnExistingDisciplineRemembersItsSpelling() throws Exception {
        String raw = "Економіка та управління ІТ-проєктами";
        UUID euit = UUID.randomUUID();
        when(catalog.snapshot()).thenReturn(withDiscipline(euit, List.of()));
        when(core.importCatalog(any(), anyString())).thenReturn(jsonMapper.readTree("{\"created\":1}"));
        when(core.importLoad(any(), anyString())).thenReturn(jsonMapper.readTree("{\"created\":1}"));
        UUID id = economicsProgram();
        assertThat(disciplineRow(job(id)).has("matched")).isFalse();
        mockMvc.perform(put("/api/import/jobs/{id}/mappings", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mappings\":[{\"type\":\"DISCIPLINE\",\"raw\":\"%s\",\"targetId\":\"%s\",\"addAlias\":true}]}"
                                .formatted(raw, euit)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("READY"));
        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isAccepted());
        assertThat(job(id).get("status").asString()).isEqualTo("APPLIED");

        ArgumentCaptor<CoreImportPayloads.CatalogRequest> request =
                ArgumentCaptor.forClass(CoreImportPayloads.CatalogRequest.class);
        verify(core).importCatalog(request.capture(), eq("import-job:" + id + ":catalog"));
        assertThat(request.getValue().disciplines()).isEmpty();
        assertThat(request.getValue().aliases())
                .containsExactly(new CoreImportPayloads.Alias("DISCIPLINE", raw, "ЕУІТ"));

        when(catalog.snapshot()).thenReturn(withDiscipline(euit,
                request.getValue().aliases().stream().map(CoreImportPayloads.Alias::alias).toList()));
        UUID again = economicsProgram();
        JsonNode recognized = job(again);
        assertThat(recognized.get("status").asString()).isEqualTo("READY");
        assertThat(disciplineRow(recognized).at("/matched/id").asString()).isEqualTo(euit.toString());
        mockMvc.perform(post("/api/import/jobs/{id}/apply", again).with(TestTokens.admin()))
                .andExpect(status().isAccepted());
        assertThat(job(again).get("status").asString()).isEqualTo("APPLIED");
        verify(core, times(1)).importCatalog(any(), anyString());
    }

    /**
     * Not every spelling can be remembered: a placeholder of an elective means another discipline in the next plan, and
     * core keeps 100 characters. Such a decision is stored without {@code addAlias}: nothing is promised or sent.
     */
    @Test
    void aSpellingThatCannotBeRememberedIsNotPromised() throws Exception {
        String elective = "Вибірковий освітній компонент 1";
        String tooLong = "Іноземна мова за професійним спрямуванням та ділове спілкування у міжнародних проєктах "
                + "комп'ютерної інженерії";
        String plain = "Проєктування застосунків";
        assertThat(tooLong).hasSizeGreaterThan(100);
        ((FakeAiAdapter) aiPort).reply(AiPurpose.CURRICULUM, """
                {"semester":7,"weeks":15,"totalHoursPerWeek":6,"warnings":[],"rows":[
                  {"discipline":"%s","hoursPerWeek":2,"hoursPerSemester":30,"controlForm":"CREDIT"},
                  {"discipline":"%s","hoursPerWeek":2,"hoursPerSemester":30,"controlForm":"CREDIT"},
                  {"discipline":"%s","hoursPerWeek":2,"hoursPerSemester":30,"controlForm":"CREDIT"}]}
                """.formatted(elective, tooLong, plain), 2000, 500);
        when(core.importCatalog(any(), anyString())).thenReturn(jsonMapper.readTree("{\"created\":1}"));
        when(core.importLoad(any(), anyString())).thenReturn(jsonMapper.readTree("{\"created\":3}"));
        UUID id = UUID.fromString(upload("orders/order-035-2026-10-19.jpg", "CURRICULUM", TestCatalogs.SEMESTER,
                "{\"semesterNumber\":7,\"groupCodes\":[\"4КІ2\"]}").get("id").asString());

        String mapping = "{\"type\":\"DISCIPLINE\",\"raw\":\"%s\",\"targetId\":\"%s\",\"addAlias\":true}";
        mockMvc.perform(put("/api/import/jobs/{id}/mappings", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mappings\":[" + String.join(",", mapping.formatted(elective, TestCatalogs.NDEKSM),
                                mapping.formatted(tooLong, TestCatalogs.LANGUAGE),
                                mapping.formatted(plain, TestCatalogs.STP)) + "]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("READY"))
                .andExpect(jsonPath("$.mappings[*].addAlias").value(
                        org.hamcrest.Matchers.contains(false, false, true)));
        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isAccepted());
        assertThat(job(id).get("status").asString()).isEqualTo("APPLIED");

        ArgumentCaptor<CoreImportPayloads.CatalogRequest> request =
                ArgumentCaptor.forClass(CoreImportPayloads.CatalogRequest.class);
        verify(core).importCatalog(request.capture(), anyString());
        assertThat(request.getValue().aliases())
                .containsExactly(new CoreImportPayloads.Alias("DISCIPLINE", plain, "СТП"));
    }

    private UUID economicsProgram() throws Exception {
        return UUID.fromString(upload("programs/program-economics-it-projects.docx", "DISCIPLINE_PROGRAM",
                TestCatalogs.SEMESTER, "{\"groupCodes\":[\"4КІ2\"]}").get("id").asString());
    }

    private static JsonNode disciplineRow(JsonNode job) {
        for (JsonNode row : job.get("report")) {
            if ("DISCIPLINE".equals(row.get("type").asString())) {
                return row;
            }
        }
        throw new AssertionError("no DISCIPLINE row");
    }

    private static CatalogSnapshot withDiscipline(UUID id, List<String> aliases) {
        CatalogSnapshot college = TestCatalogs.college();
        List<CatalogSnapshot.DisciplineItem> disciplines = new ArrayList<>(college.disciplines());
        disciplines.add(new CatalogSnapshot.DisciplineItem(id, "ЕУІТ", "Економіка ІТ-галузі", aliases));
        return new CatalogSnapshot(college.groups(), college.teachers(), disciplines, college.rooms(),
                college.semesters());
    }

    /** r3-ai-imports-06, r3-ui-real-24: an order is stored as text; unreadable characters block it. */
    @Test
    void orderReportDoesNotPromiseNewCatalogEntries() throws Exception {
        ((FakeAiAdapter) aiPort).reply(AiPurpose.ORDER_DOCUMENT, """
                {"number":35,"kind":"ORDER","parentNumber":null,"date":"2026-10-19","weekdayLabel":"ПОНЕДІЛОК",
                 "parityLabel":"ЗНАМЕННИК",
                 "rows":[{"section":"CHANGES","groupCode":"1ТК","pairLabel":"2","rowType":"REPLACEMENT",
                   "fromDiscipline":"Вс.іст.","fromTeacher":"Бадун\uFFFD","reasonText":"Зв.зам.","toDiscipline":"ЗУ",
                   "toTeacher":"Ємельяненко","roomText":"6"}],
                 "notes":[],"signatoryPosition":null,"signatoryName":null,"warnings":[]}
                """, 2000, 500);
        UUID id = UUID.fromString(upload("orders/order-035-2026-10-19.jpg", "ORDER_DOCUMENT", null, null)
                .get("id").asString());
        JsonNode parsed = job(id);
        assertThat(messages(parsed))
                .noneMatch(message -> message.contains("буде створено"))
                .anyMatch(message -> message.contains("каталог не змінюється"));
        assertThat(errorMessages(parsed)).anyMatch(message -> message.startsWith("У рядку є нерозпізнані символи"));
        mockMvc.perform(put("/api/import/jobs/{id}/mappings", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"mappings\":[{\"type\":\"GROUP\",\"raw\":\"1ТК\",\"createNew\":{},\"addAlias\":false}]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("mappings[0].createNew"));
    }

    private static final String CALENDAR_CHECK = """
            {"dryRun":true,"academicYear":"2026/2027","canApply":true,"created":140,"updated":0,"unchanged":0,
             "deleted":0,"skippedManual":0,"periods":[],"manual":[],"manualOverlaps":[],"outOfSemester":[],
             "groupSemesters":{"created":110,"updated":0,"unchanged":0,"skipped":[]},"conflicts":[],
             "lessons":{"added":0,"removed":0,"updated":0}}""";

    /**
     * ACADEMIC_CALENDAR_XLSX on the real 2026/27 file: an unknown group blocks (core is not asked), skipping it
     * runs core's dry-run, apply needs no semester and sends one idempotent step; a second apply sends nothing.
     */
    @Test
    void academicCalendarIsCheckedByCoreAndAppliedOnce() throws Exception {
        List<String> known = TestCalendars.GROUPS.stream().filter(code -> !code.equals("4РТ2")).toList();
        when(catalog.snapshot()).thenReturn(TestCalendars.college(known, TestCalendars.kinds()));
        when(core.importCalendarPeriods(any(), eq(true), org.mockito.ArgumentMatchers.isNull()))
                .thenReturn(jsonMapper.readTree(CALENDAR_CHECK));
        when(core.importCalendarPeriods(any(), eq(false), anyString()))
                .thenReturn(jsonMapper.readTree("{\"dryRun\":false,\"created\":140}"));

        UUID id = UUID.fromString(upload("academic-calendar-2026-27.xlsx", "ACADEMIC_CALENDAR_XLSX", null, null)
                .get("id").asString());
        JsonNode parsed = job(id);
        assertThat(parsed.get("status").asString()).isEqualTo("NEEDS_REVIEW");
        assertThat(parsed.at("/draft/groups").size()).isEqualTo(56);
        assertThat(parsed.at("/draft/codes").size()).isEqualTo(11);
        assertThat(parsed.at("/draft/check").isMissingNode()).isTrue();
        assertThat(errorMessages(parsed)).containsExactly("Немає в каталозі. Цей імпорт не створює нових груп. Зіставте "
                + "її з групою каталогу або пропустіть на вкладці «Рішення».");
        verify(core, never()).importCalendarPeriods(any(), anyBoolean(), any());

        mockMvc.perform(put("/api/import/jobs/{id}/options", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":" + parsed.get("version").asLong()
                                + ",\"options\":{\"academicYear\":\"2027/2028\"}}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("options.academicYear"));

        JsonNode current = job(id);
        String options = "{\"version\":" + current.get("version").asLong() + ",\"options\":{\"skipGroups\":[\"4РТ-2\"]}}";
        mockMvc.perform(put("/api/import/jobs/{id}/options", id).with(TestTokens.admin())
                        .contentType(MediaType.APPLICATION_JSON).content(options))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("READY"))
                .andExpect(jsonPath("$.draft.check.created").value(140));
        JsonNode ready = job(id);
        assertThat(messages(ready)).contains("Буде створено 140, оновлено 0, видалено 0, без змін 0.");
        assertThat(ready.at("/draft/periods").size()).isGreaterThan(50);

        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isAccepted());
        JsonNode applied = job(id);
        assertThat(applied.get("status").asString()).isEqualTo("APPLIED");
        assertThat(applied.at("/result/calendar/created").asInt()).isEqualTo(140);
        ArgumentCaptor<CoreImportPayloads.CalendarPeriodsRequest> sent =
                ArgumentCaptor.forClass(CoreImportPayloads.CalendarPeriodsRequest.class);
        verify(core).importCalendarPeriods(sent.capture(), eq(false), eq("import-job:" + id + ":calendar"));
        assertThat(sent.getValue().periods()).noneMatch(period -> period.groupCodes().contains("4РТ2"))
                .anyMatch(period -> period.kindCode().equals("НС") && period.groupCodes().equals(List.of("4КІ1"))
                        && period.startsOn().equals(LocalDate.of(2026, 11, 16))
                        && period.endsOn().equals(LocalDate.of(2026, 11, 27)));

        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isAccepted())
                .andExpect(jsonPath("$.status").value("APPLIED"));
        verify(core, times(1)).importCalendarPeriods(any(), eq(false), anyString());
    }

    /** Core's 409 on the real run (a live change appeared after the check): back to review with the conflicts. */
    @Test
    void academicCalendarConflictAtApplyReturnsToReviewWithItsRows() throws Exception {
        when(catalog.snapshot()).thenReturn(TestCalendars.college());
        when(core.importCalendarPeriods(any(), eq(true), org.mockito.ArgumentMatchers.isNull()))
                .thenReturn(jsonMapper.readTree(CALENDAR_CHECK));
        when(core.importCalendarPeriods(any(), eq(false), anyString())).thenThrow(new CoreImportException(409,
                "Сервер розкладу не прийняв періоди графіка: Періоди зачіпають живі заміни.",
                jsonMapper.readTree("""
                        {"status":409,"conflicts":[{"kind":"GROUP","severity":"HARD","message":"Заміна 4КІ1 на 2 парі",
                          "lessonIds":[],"date":"2026-11-19","pair":2}]}"""), null));

        UUID id = UUID.fromString(upload("academic-calendar-2026-27.xlsx", "ACADEMIC_CALENDAR_XLSX", null, null)
                .get("id").asString());
        assertThat(job(id).get("status").asString()).isEqualTo("READY");
        mockMvc.perform(post("/api/import/jobs/{id}/apply", id).with(TestTokens.admin()))
                .andExpect(status().isAccepted());

        JsonNode rejected = job(id);
        assertThat(rejected.get("status").asString()).isEqualTo("NEEDS_REVIEW");
        assertThat(rejected.get("error").asString()).contains("живі заміни");
        assertThat(rejected.get("canApply").asBoolean()).isFalse();
        assertThat(errorMessages(rejected)).containsExactly("Заміна 4КІ1 на 2 парі (19.11.2026, пара 2)");
    }

    @Test
    void academicCalendarAcceptsOnlyXlsx() throws Exception {
        mockMvc.perform(multipart("/api/import/jobs").file(file("orders/order-035-2026-10-19.jpg"))
                        .param("kind", "ACADEMIC_CALENDAR_XLSX").with(TestTokens.admin()))
                .andExpect(status().isUnsupportedMediaType());
    }

    private static List<String> messages(JsonNode job) {
        List<String> messages = new ArrayList<>();
        job.get("report").forEach(row -> messages.add(row.path("message").asString("")));
        return messages;
    }

    private static List<String> errorMessages(JsonNode job) {
        List<String> messages = new ArrayList<>();
        job.get("report").forEach(row -> {
            if ("ERROR".equals(row.get("severity").asString())) {
                messages.add(row.get("message").asString());
            }
        });
        return messages;
    }

    private JsonNode upload(String seedFile, String kind, UUID semesterId, String options) throws Exception {
        var request = multipart("/api/import/jobs").file(file(seedFile)).param("kind", kind).with(TestTokens.admin());
        if (semesterId != null) {
            request.param("semesterId", semesterId.toString());
        }
        if (options != null) {
            request.param("options", options);
        }
        String body = mockMvc.perform(request)
                .andExpect(status().isAccepted())
                .andExpect(header().string("Location", org.hamcrest.Matchers.startsWith("/api/import/jobs/")))
                .andReturn().getResponse().getContentAsString();
        return jsonMapper.readTree(body);
    }

    private JsonNode job(UUID id) throws Exception {
        String body = mockMvc.perform(get("/api/import/jobs/{id}", id).with(TestTokens.admin()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString();
        return jsonMapper.readTree(body);
    }

    private static MockMultipartFile file(String seedFile) {
        String name = seedFile.substring(seedFile.lastIndexOf('/') + 1);
        return new MockMultipartFile("file", name, "application/octet-stream", SeedFiles.read(seedFile));
    }
}
