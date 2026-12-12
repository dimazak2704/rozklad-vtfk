package ua.vtc.rozklad.importer.program;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.groups.Tuple.tuple;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;
import ua.vtc.rozklad.importer.ai.AiCallInfo;
import ua.vtc.rozklad.importer.ai.AiExtractionPort;
import ua.vtc.rozklad.importer.ai.AiExtractionService;
import ua.vtc.rozklad.importer.ai.AiPurpose;
import ua.vtc.rozklad.importer.ai.AiResponse;
import ua.vtc.rozklad.importer.ai.AiUsageService;
import ua.vtc.rozklad.importer.ai.DisabledAiAdapter;
import ua.vtc.rozklad.importer.ai.FakeAiAdapter;
import ua.vtc.rozklad.importer.ai.purpose.ProgramTopicsSpec;
import ua.vtc.rozklad.importer.apply.CoreImportClient;
import ua.vtc.rozklad.importer.catalog.CatalogPort;
import ua.vtc.rozklad.importer.catalog.CatalogSnapshot;
import ua.vtc.rozklad.importer.config.AiProperties;
import ua.vtc.rozklad.importer.job.FileType;
import ua.vtc.rozklad.importer.job.ImportHandler;
import ua.vtc.rozklad.importer.job.JobOptions;
import ua.vtc.rozklad.importer.normalize.NormalizationEngine;
import ua.vtc.rozklad.importer.normalize.NormalizationEngine.NormalizationResult;
import ua.vtc.rozklad.importer.report.ReportRow;
import ua.vtc.rozklad.importer.report.Severity;
import ua.vtc.rozklad.importer.support.SeedFiles;

/**
 * Topics of a program (J-02): the thematic plan table of a real program, the AI fallback through
 * {@code ProgramTopicsSpec} (fake provider; off; over the daily cap) and the apply step that sends them to core.
 */
class ProgramTopicsTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID JOB = UUID.fromString("00000000-0000-4000-8000-0000000000bb");
    private static final UUID DISCIPLINE = UUID.fromString("00000000-0000-4000-8000-0000000000d1");
    private static final UUID GROUP = UUID.fromString("00000000-0000-4000-8000-0000000000a1");
    private static final ProgramDraft.Hours HOURS = new ProgramDraft.Hours(120, 40, 80, 20, null, 20, null, null, false,
            true);

    private final FakeAiAdapter fake = new FakeAiAdapter();
    private final AiUsageService usage = mock(AiUsageService.class);
    private final CoreImportClient core = mock(CoreImportClient.class);
    private final CatalogPort catalogPort = mock(CatalogPort.class);
    private final ProgramDocumentReader reader = mock(ProgramDocumentReader.class);

    @Test
    void theThematicPlanTableOfARealProgramGivesTopicsByKindWithSections() {
        ProgramDocument document = new ProgramDocumentReader().read(FileType.DOCX,
                SeedFiles.read("programs/program-economics-it-projects.docx"));

        List<ProgramDraft.Topic> topics = TopicPlan.topics(document);

        assertThat(topics).hasSize(28);
        assertThat(topics.getFirst()).isEqualTo(new ProgramDraft.Topic("І. Модуль Проектний менеджмент",
                "Тема 1. Вступ в Управління ІТ-проєктами.", "LECTURE", 2));
        assertThat(topics).extracting(ProgramDraft.Topic::kind).contains("LAB", "SEMINAR")
                .doesNotContain("PRACTICE");
        assertThat(topics.getLast().section()).isEqualTo("ІІ Модуль Економіка ІТ-бізнесу");
        assertThat(topics).noneMatch(topic -> topic.title().matches("[\\d.]+"));
    }

    @Test
    void aSyntheticPlanSplitsRowsByKindAndSkipsTotalsAndNumbering() {
        ProgramDocument document = new ProgramDocument(List.of(), List.of(new ProgramDocument.Table(0, List.of(
                List.of("№", "Назва теми", "Лекції", "Практичні", "Лабораторні"),
                List.of("1", "2", "3", "4", "5"),
                List.of("Розділ 1. Основи", "Розділ 1. Основи", "Розділ 1. Основи", "Розділ 1. Основи", ""),
                List.of("1", "Тема 1. Вступ", "2", "", ""),
                List.of("2", "Тема 2. Моделі", "2", "2", "4"),
                List.of("3", "Тема 3. Мови запитів", "-", "2", ""),
                List.of("", "Разом", "4", "4", "4")))));

        assertThat(TopicPlan.topics(document)).extracting(ProgramDraft.Topic::section, ProgramDraft.Topic::title,
                ProgramDraft.Topic::kind, ProgramDraft.Topic::hours).containsExactly(
                tuple("Розділ 1. Основи", "Тема 1. Вступ", "LECTURE", 2),
                tuple("Розділ 1. Основи", "Тема 2. Моделі", "LECTURE", 2),
                tuple("Розділ 1. Основи", "Тема 2. Моделі", "PRACTICE", 2),
                tuple("Розділ 1. Основи", "Тема 2. Моделі", "LAB", 4),
                tuple("Розділ 1. Основи", "Тема 3. Мови запитів", "PRACTICE", 2));
        // програма з окремими таблицями тем без стовпців видів: таблиці тематичного плану немає (далі — ШІ)
        assertThat(TopicPlan.topics(new ProgramDocumentReader().read(FileType.DOC,
                SeedFiles.read("programs/working-program-cybersecurity.doc")))).isEmpty();
    }

    @Test
    void theAiAnswerKeepsTheKnownKindsAndDropsSelfStudy() {
        JsonNode answer = JSON.readTree("""
                {"topics":[
                  {"number":"1","title":" Вступ ","hours":2,"kind":"LECTURE","section":"Розділ 1"},
                  {"number":"2","title":"Самостійне опрацювання","hours":6,"kind":"SELF_STUDY","section":null},
                  {"number":"3","title":"Лабораторна робота 1","hours":null,"kind":"LAB","section":" "},
                  {"number":"4","title":"Підсумок","hours":2.4,"kind":"WHATEVER","section":null},
                  {"number":"5","title":"","hours":2,"kind":"LECTURE","section":null}],
                 "warnings":["Години лабораторних не вказано"]}""");

        ProgramTopics.Answer read = ProgramTopics.read(answer);

        assertThat(read.topics()).containsExactly(new ProgramDraft.Topic("Розділ 1", "Вступ", "LECTURE", 2),
                new ProgramDraft.Topic(null, "Лабораторна робота 1", "LAB", 2),
                new ProgramDraft.Topic(null, "Підсумок", "OTHER", 2));
        assertThat(read.warnings()).hasSize(3).last().isEqualTo("Години лабораторних не вказано");
        assertThat(ProgramTopics.clip("т".repeat(70_000))).hasSize(ProgramTopics.MAX_TEXT);
    }

    @Test
    void withoutAPlanTableTheModelReadsTheTopics() {
        ProgramImportHandler handler = handler(service(fake));
        when(reader.read(any(), any())).thenReturn(textOnly());

        ProgramDraft draft = parse(handler);

        assertThat(draft.topicsSource()).isEqualTo(ProgramDraft.Source.AI);
        assertThat(draft.topics()).containsExactly(new ProgramDraft.Topic(null, "Тестова тема", "LECTURE", 2));
        assertThat(fake.requests()).anyMatch(request -> request.purpose() == AiPurpose.PROGRAM_TOPICS
                && request.instruction().contains("Бази даних"));
    }

    @Test
    void anAiThatIsOffOrOverItsCapLeavesTheTopicsEmptyWithAReportRow() {
        when(reader.read(any(), any())).thenReturn(textOnly());
        ImportHandler.ParseOutcome off = handler(service(new DisabledAiAdapter())).parse(input());
        assertThat(((ProgramDraft) off.draft()).topics()).isNull();
        assertThat(off.issues()).anyMatch(row -> row.severity() == Severity.INFO
                && row.message().startsWith(ProgramImportHandler.NO_TOPIC_TABLE));

        when(usage.callsToday(AiPurpose.PROGRAM_TOPICS)).thenReturn(100L);
        ImportHandler.ParseOutcome capped = handler(service(fake)).parse(input());
        assertThat(((ProgramDraft) capped.draft()).topics()).isNull();
        assertThat(capped.issues()).extracting(ReportRow::message).anyMatch(text -> text.contains("Денний ліміт"));
        assertThat(fake.requests()).noneMatch(request -> request.purpose() == AiPurpose.PROGRAM_TOPICS);
    }

    @Test
    void applySendsTheTopicsOnceToTheDisciplineFoundInAFreshCatalog() {
        ProgramImportHandler handler = handler(service(fake));
        ProgramDraft draft = new ProgramDraft("Бази даних", "Бази даних", null, HOURS, null, 2.0, null,
                ProgramDraft.Source.TABLE, null, List.of(new ProgramDraft.Topic("Розділ 1", "Вступ", "LECTURE", 2),
                new ProgramDraft.Topic(null, "Лабораторна робота 1", "LAB", 4)), ProgramDraft.Source.TABLE);
        JsonNode draftJson = JSON.valueToTree(draft);
        JobOptions options = new JobOptions(null, null, null, List.of("4КІ1"), BigDecimal.valueOf(2), null, null, null,
                null, null);
        CatalogSnapshot withoutDiscipline = new CatalogSnapshot(List.of(new CatalogSnapshot.GroupItem(GROUP, "4КІ1", 4,
                List.of(1, 2))), List.of(), List.of(), List.of(), List.of());
        CatalogSnapshot fresh = new CatalogSnapshot(withoutDiscipline.groups(), List.of(), List.of(
                new CatalogSnapshot.DisciplineItem(DISCIPLINE, "Бази даних", "Бази даних", List.of())), List.of(),
                List.of());
        when(catalogPort.snapshot()).thenReturn(fresh);
        NormalizationResult normalization = new NormalizationEngine().normalize(handler.entities(draftJson, options),
                withoutDiscipline, List.of());
        when(core.importProgramTopics(eq(DISCIPLINE), any(), anyString()))
                .thenReturn(JSON.readTree("{\"applied\":true,\"topics\":2}"));
        Steps steps = new Steps();
        ImportHandler.ApplyInput input = new ImportHandler.ApplyInput(JOB, "program.docx", draftJson, options,
                UUID.randomUUID(), normalization, withoutDiscipline, steps);

        handler.apply(input);
        handler.apply(input);

        ArgumentCaptor<Object> body = ArgumentCaptor.forClass(Object.class);
        verify(core, times(1)).importProgramTopics(eq(DISCIPLINE), body.capture(), eq("key:topics"));
        assertThat(JSON.valueToTree(body.getValue()).toString()).isEqualTo("{\"topics\":["
                + "{\"section\":\"Розділ 1\",\"title\":\"Вступ\",\"kind\":\"LECTURE\",\"hours\":2},"
                + "{\"title\":\"Лабораторна робота 1\",\"kind\":\"LAB\",\"hours\":4}]}");
        assertThat(steps.done(ProgramImportHandler.STEP_TOPICS).path("topics").asInt()).isEqualTo(2);

        Steps noTopics = new Steps();
        JsonNode bare = JSON.valueToTree(new ProgramDraft("Бази даних", "Бази даних", null, HOURS, null, 2.0, null,
                ProgramDraft.Source.TABLE, null));
        handler.apply(new ImportHandler.ApplyInput(JOB, "program.docx", bare, options, UUID.randomUUID(),
                normalization, fresh, noTopics));
        assertThat(noTopics.done(ProgramImportHandler.STEP_TOPICS).path("skipped").asBoolean()).isTrue();
        verify(core, times(1)).importProgramTopics(any(), any(), any());
        verify(catalogPort, times(1)).snapshot();
    }

    private ProgramImportHandler handler(AiExtractionService ai) {
        return new ProgramImportHandler(reader, new ProgramStructureExtractor(), ai, core, JSON,
                new ProgramTopicsSpec(), usage, catalogPort);
    }

    private AiExtractionService service(AiExtractionPort port) {
        AiProperties properties = new AiProperties("", "fake", null, "claude-haiku-5-5", "claude-sonnet-5-5",
                new BigDecimal("2.00"), Duration.ofSeconds(60), 2, "low", "medium", 16000,
                Map.of(), new AiProperties.ModelPrice(BigDecimal.TEN, BigDecimal.TEN, null, null, null), null, false);
        when(usage.record(any(), any(), any(), any(AiResponse.class), any(), any()))
                .thenAnswer(call -> new AiCallInfo(call.getArgument(2), call.<AiResponse>getArgument(3).inputTokens(),
                        call.<AiResponse>getArgument(3).outputTokens(), BigDecimal.ZERO));
        return new AiExtractionService(port, usage, properties, JSON);
    }

    private static ProgramDocument textOnly() {
        return new ProgramDocument(List.of("Робоча програма навчальної дисципліни", "Бази даних",
                "Тема 1. Вступ. Тема 2. Моделі даних."), List.of());
    }

    private static ImportHandler.ParseInput input() {
        return new ImportHandler.ParseInput(JOB, "program.docx", FileType.DOCX, new byte[0], JobOptions.none());
    }

    private ProgramDraft parse(ProgramImportHandler handler) {
        return (ProgramDraft) handler.parse(input()).draft();
    }

    /** Apply checkpoints in memory. */
    private static final class Steps implements ImportHandler.ApplySteps {

        private final ObjectNode results = JSON.createObjectNode();

        @Override
        public JsonNode done(String step) {
            return results.get(step);
        }

        @Override
        public void finished(String step, JsonNode result) {
            results.set(step, result == null ? JSON.createObjectNode() : result);
        }

        @Override
        public String idempotencyKey(String step) {
            return "key:" + step;
        }

        @Override
        public JsonNode all() {
            return results.deepCopy();
        }
    }
}
