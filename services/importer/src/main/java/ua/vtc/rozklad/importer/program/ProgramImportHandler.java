package ua.vtc.rozklad.importer.program;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Component;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.importer.ai.AiBudgetExceededException;
import ua.vtc.rozklad.importer.ai.AiCall;
import ua.vtc.rozklad.importer.ai.AiExtractionException;
import ua.vtc.rozklad.importer.ai.AiExtractionService;
import ua.vtc.rozklad.importer.ai.AiExtractions.ProgramHoursExtraction;
import ua.vtc.rozklad.importer.ai.AiPurpose;
import ua.vtc.rozklad.importer.ai.AiUnavailableException;
import ua.vtc.rozklad.importer.ai.AiUsageService;
import ua.vtc.rozklad.importer.ai.purpose.ProgramTopicsSpec;
import ua.vtc.rozklad.importer.apply.ApplyException;
import ua.vtc.rozklad.importer.apply.CatalogKeys;
import ua.vtc.rozklad.importer.apply.CoreImportClient;
import ua.vtc.rozklad.importer.apply.CoreImportPayloads;
import ua.vtc.rozklad.importer.apply.LoadApplier;
import ua.vtc.rozklad.importer.catalog.CatalogPort;
import ua.vtc.rozklad.importer.catalog.CatalogSnapshot;
import ua.vtc.rozklad.importer.job.FileType;
import ua.vtc.rozklad.importer.job.ImportHandler;
import ua.vtc.rozklad.importer.job.ImportKind;
import ua.vtc.rozklad.importer.job.JobOptions;
import ua.vtc.rozklad.importer.normalize.EntityCandidate;
import ua.vtc.rozklad.importer.normalize.EntityType;
import ua.vtc.rozklad.importer.normalize.NormalizationEngine.NormalizationResult;
import ua.vtc.rozklad.importer.normalize.Resolution;
import ua.vtc.rozklad.importer.program.ProgramDraft.Hours;
import ua.vtc.rozklad.importer.report.Issues;
import ua.vtc.rozklad.importer.report.ReportRow;
import ua.vtc.rozklad.importer.report.RowType;
import ua.vtc.rozklad.importer.report.Severity;
import ua.vtc.rozklad.importer.text.TextNormalizer;
import ua.vtc.rozklad.importer.web.ProblemException;

/**
 * DISCIPLINE_PROGRAM: deterministic table parsing first; the text model is used only when the
 * structure table is missing. Applying adds one load item per target group (options.groupCodes)
 * with the program's classroom hours as planned hours, then sends the topics of the thematic plan to
 * core as the discipline's program topics (J-02); topics come from the plan table, or, when the
 * program has none, from the text model ({@link ProgramTopicsSpec}).
 */
@Component
public class ProgramImportHandler implements ImportHandler {

    static final String STEP_TOPICS = "topics";
    static final String NO_TOPIC_TABLE = "Таблиці тем (тематичного плану) у програмі не знайдено.";
    static final String HOURS_PER_WEEK_REQUIRED = "У програмі не вказано годин на тиждень — задайте «Годин на тиждень» "
            + "у параметрах імпорту.";
    static final String CLASSROOM_REQUIRED = "У програмі не визначено годин на заняттях — застосувати неможливо. "
            + "Завантажте програму з таблицею «Структура навчальної дисципліни».";

    private final ProgramDocumentReader reader;
    private final ProgramStructureExtractor extractor;
    private final AiExtractionService ai;
    private final CoreImportClient core;
    private final JsonMapper jsonMapper;
    private final ProgramTopicsSpec topicsSpec;
    private final AiUsageService usage;
    private final CatalogPort catalog;

    public ProgramImportHandler(ProgramDocumentReader reader, ProgramStructureExtractor extractor, AiExtractionService ai,
                                CoreImportClient core, JsonMapper jsonMapper, ProgramTopicsSpec topicsSpec,
                                AiUsageService usage, CatalogPort catalog) {
        this.reader = reader;
        this.extractor = extractor;
        this.ai = ai;
        this.core = core;
        this.jsonMapper = jsonMapper;
        this.topicsSpec = topicsSpec;
        this.usage = usage;
        this.catalog = catalog;
    }

    @Override
    public ImportKind kind() {
        return ImportKind.DISCIPLINE_PROGRAM;
    }

    @Override
    public boolean acceptUpload(FileType type, JobOptions options) {
        if (type != FileType.DOCX && type != FileType.DOC && type != FileType.PDF) {
            throw ProblemException.unsupportedFile("Програму дисципліни можна завантажити як DOCX, DOC або PDF, а завантажено "
                    + type.label() + ".");
        }
        return false;
    }

    @Override
    public ParseOutcome parse(ParseInput input) {
        Issues issues = new Issues();
        ProgramDocument document = reader.read(input.type(), input.content());
        ProgramStructureExtractor.Extraction extraction = extractor.extract(document, issues);
        Hours hours = extraction.hours();
        ProgramDraft.Source source = extraction.source();
        String name = extraction.disciplineName();
        Integer semester = extraction.semester();
        Double hoursPerWeek = extraction.hoursPerWeek();
        if (hours == null) {
            try {
                ProgramHoursExtraction fallback = ai.extractProgramHours(document.fullText(), input.jobId()).value();
                Integer classroom = fallback.classroomHours();
                int parts = value(fallback.lectures()) + value(fallback.practice()) + value(fallback.labs())
                        + value(fallback.seminars());
                if (classroom == null && parts > 0) {
                    // «на заняттях» — сума видів занять; без неї навантаження не застосувати
                    classroom = parts;
                    issues.warn(RowType.HOURS, String.valueOf(parts), null, "Годин на заняттях у програмі не названо — "
                            + "пораховано як суму лекцій, практичних, лабораторних і семінарів: " + parts + ".");
                }
                hours = new Hours(fallback.totalHours(), classroom, fallback.selfStudyHours(),
                        fallback.lectures(), fallback.practice(), fallback.labs(), fallback.seminars(), null,
                        fallback.exam(), fallback.credit());
                source = ProgramDraft.Source.AI;
                String aiName = TextNormalizer.clean(fallback.disciplineName());
                if (name != null && !aiName.isEmpty() && !TextNormalizer.key(aiName).equals(TextNormalizer.key(name))) {
                    issues.warn(RowType.DISCIPLINE, aiName, "титульна сторінка", "На титульній сторінці дисципліну "
                            + "названо «" + name + "», а ШІ прочитав «" + aiName + "». Перевірте зіставлення дисципліни.");
                }
                if (name == null && !aiName.isEmpty()) {
                    issues.info(RowType.DISCIPLINE, aiName, "титульна сторінка", "Назви дисципліни на титульній "
                            + "сторінці не знайдено — її прочитав ШІ з тексту програми. Перевірте зіставлення дисципліни.");
                }
                name = name != null ? name : aiName.isEmpty() ? null : aiName;
                semester = semester != null ? semester : fallback.semester();
                hoursPerWeek = hoursPerWeek != null ? hoursPerWeek : fallback.hoursPerWeek();
                issues.warn(RowType.HOURS, null, null, "Таблицю «Структура навчальної дисципліни…» не знайдено — години "
                        + "визначено за допомогою ШІ з тексту програми. Звірте їх із документом.");
                fallback.warnings().forEach(warning -> issues.warn(RowType.HOURS, null, null, "ШІ: " + warning));
            } catch (AiUnavailableException | AiExtractionException | AiBudgetExceededException e) {
                issues.error(RowType.HOURS, null, null, "Таблицю «Структура навчальної дисципліни…» не знайдено, а "
                        + "розпізнати години за допомогою ШІ не вдалося: " + e.getMessage());
            }
        }
        String label = name != null ? name : baseName(input.fileName());
        List<ProgramDraft.Topic> topics = TopicPlan.topics(document);
        ProgramDraft.Source topicsSource = ProgramDraft.Source.TABLE;
        if (topics.isEmpty()) {
            topics = topicsFromAi(document, name, issues);
            topicsSource = topics.isEmpty() ? null : ProgramDraft.Source.AI;
        }
        if (!topics.isEmpty()) {
            issues.info(RowType.DISCIPLINE, String.valueOf(topics.size()), null, "Теми програми: " + topics.size()
                    + (topicsSource == ProgramDraft.Source.AI ? " (прочитано за допомогою ШІ — перевірте їх)" : "")
                    + ". Після застосування викладачі зможуть додати їх у план тем свого журналу.");
        }
        ProgramDraft draft = new ProgramDraft(name, label, extraction.cycleCommission(), hours, semester, hoursPerWeek,
                extraction.credits(), source, extraction.location(), topics.isEmpty() ? null : topics,
                topicsSource);
        return new ParseOutcome(draft, issues.rows());
    }

    /** Applying adds load items: only the discipline may be new, groups must exist. */
    @Override
    public boolean creates(EntityType type) {
        return type == EntityType.DISCIPLINE;
    }

    /** A discipline is created only under the name of the title page, never under the file name. */
    @Override
    public Optional<String> cannotCreate(EntityCandidate entity) {
        if (entity.type() == EntityType.DISCIPLINE && entity.fullName() == null) {
            return Optional.of("Назви дисципліни в програмі не знайдено — «" + entity.raw() + "» узято з назви файлу, "
                    + "тож нової дисципліни з неї не створюємо.");
        }
        return ImportHandler.super.cannotCreate(entity);
    }

    /**
     * Everything apply needs, as blocking rows: groups, hours on classes, hours per week (from the
     * program or the import parameters).
     */
    @Override
    public List<ReportRow> readiness(JsonNode draftJson, JobOptions options, NormalizationResult normalization) {
        ProgramDraft draft = jsonMapper.treeToValue(draftJson, ProgramDraft.class);
        List<ReportRow> rows = new ArrayList<>(LoadApplier.readiness(options));
        // назва з файлу, яку знайдено в каталозі: попереджаємо один раз; не знайдену вже пояснює ERROR зіставлення
        if (draft.disciplineName() == null && normalization.find(EntityType.DISCIPLINE, draft.disciplineRaw())
                .map(Resolution::existing).orElse(false)) {
            rows.add(ReportRow.of(Severity.INFO, RowType.DISCIPLINE, draft.disciplineRaw(), "титульна сторінка",
                    "Назви дисципліни на титульній сторінці не знайдено — дисципліну зіставлено за назвою файлу. "
                            + "Перевірте, що це та сама дисципліна."));
        }
        Hours hours = draft.hours();
        if (hours != null && hours.classroom() == null) {
            rows.add(ReportRow.of(Severity.ERROR, RowType.HOURS, null, draft.location(), CLASSROOM_REQUIRED));
        }
        if (hoursPerWeek(draft, options) == null) {
            rows.add(ReportRow.of(Severity.ERROR, RowType.OPTIONS, null, LoadApplier.OPTIONS_LOCATION,
                    HOURS_PER_WEEK_REQUIRED));
        }
        return rows;
    }

    @Override
    public List<EntityCandidate> entities(JsonNode draftJson, JobOptions options) {
        ProgramDraft draft = jsonMapper.treeToValue(draftJson, ProgramDraft.class);
        List<EntityCandidate> entities = new ArrayList<>();
        entities.add(new EntityCandidate(EntityType.DISCIPLINE, draft.disciplineRaw(), List.of(), draft.disciplineName(),
                "титульна сторінка"));
        options.groupCodes().forEach(code -> entities.add(EntityCandidate.of(EntityType.GROUP, code, "параметри імпорту")));
        return entities;
    }

    @Override
    public JsonNode apply(ApplyInput input) {
        ProgramDraft draft = jsonMapper.treeToValue(input.draft(), ProgramDraft.class);
        UUID semesterId = LoadApplier.requireSemester(input);
        CatalogKeys keys = new CatalogKeys(input.normalization(), input.catalog());
        List<String> groups = LoadApplier.requireGroups(input, keys);
        Hours hours = draft.hours();
        if (hours == null || hours.classroom() == null) {
            throw new ApplyException("HOURS_REQUIRED", CLASSROOM_REQUIRED);
        }
        BigDecimal hoursPerWeek = hoursPerWeek(draft, input.options());
        if (hoursPerWeek == null) {
            throw new ApplyException("HOURS_PER_WEEK_REQUIRED", HOURS_PER_WEEK_REQUIRED);
        }
        LoadApplier.createNewDisciplines(input, keys, List.of(draft.disciplineRaw()), core, jsonMapper);
        String discipline = keys.key(EntityType.DISCIPLINE, draft.disciplineRaw(), "shortName");
        String controlForm = hours.exam() ? "EXAM" : hours.credit() ? "CREDIT" : "NONE";
        List<CoreImportPayloads.LoadItem> items = groups.stream()
                .map(group -> new CoreImportPayloads.LoadItem(group, discipline, LessonKind.MIXED, hoursPerWeek,
                        hours.classroom(), controlForm, "PROGRAM", "Програма: " + input.fileName()))
                .toList();
        LoadApplier.sendLoad(input, semesterId, items, core);
        sendTopics(input, draft, discipline);
        return input.steps().all();
    }

    /**
     * The program's topics as the discipline's program topics in core (step {@value #STEP_TOPICS}). The discipline
     * may have been created by this apply, so a discipline missing from the job's catalog is looked up in a fresh
     * one; a program without topics skips the step.
     */
    private void sendTopics(ApplyInput input, ProgramDraft draft, String disciplineShortName) {
        if (input.steps().done(STEP_TOPICS) != null) {
            return;
        }
        List<ProgramDraft.Topic> topics = draft.topicsOrEmpty();
        if (topics.isEmpty()) {
            input.steps().finished(STEP_TOPICS, jsonMapper.createObjectNode().put("skipped", true));
            return;
        }
        UUID disciplineId = disciplineId(input.catalog(), disciplineShortName)
                .or(() -> disciplineId(catalog.snapshot(), disciplineShortName))
                .orElseThrow(() -> new ApplyException("DISCIPLINE_NOT_FOUND", "Дисципліни «" + disciplineShortName
                        + "» немає на сервері розкладу — теми програми не застосовано. Повторіть застосування."));
        List<ProgramTopicsPayload.Topic> payload = topics.stream()
                .map(topic -> new ProgramTopicsPayload.Topic(topic.section(), topic.title(), topic.kind(),
                        topic.hours())).toList();
        JsonNode result = core.importProgramTopics(disciplineId, new ProgramTopicsPayload(payload),
                input.steps().idempotencyKey(STEP_TOPICS));
        input.steps().finished(STEP_TOPICS, result);
    }

    private static Optional<UUID> disciplineId(CatalogSnapshot snapshot, String shortName) {
        return snapshot.disciplines().stream()
                .filter(item -> item.shortName() != null && item.shortName().equalsIgnoreCase(shortName))
                .map(CatalogSnapshot.DisciplineItem::id).findFirst();
    }

    /**
     * The topics the text model reads from the program when it has no thematic plan table (DEC-10: program text is
     * not personal data, so it is sent as it is). Off, over the purpose's daily cap or failed: no topics, one report
     * row, and the import goes on.
     */
    private List<ProgramDraft.Topic> topicsFromAi(ProgramDocument document, String disciplineName, Issues issues) {
        AiPurpose purpose = topicsSpec.purpose();
        if (!ai.available(purpose)) {
            issues.info(RowType.DISCIPLINE, null, null, NO_TOPIC_TABLE + " ШІ вимкнено, тож теми можна вставити в план "
                    + "тем журналу текстом.");
            return List.of();
        }
        if (usage.callsToday(purpose) >= topicsSpec.dailyCap()) {
            issues.warn(RowType.DISCIPLINE, null, null, NO_TOPIC_TABLE + " Денний ліміт запитів до ШІ для тем програми "
                    + "вичерпано — спробуйте завтра або вставте теми в план журналу текстом.");
            return List.of();
        }
        try {
            String input = jsonMapper.writeValueAsString(Map.of(
                    "discipline", disciplineName == null ? "" : disciplineName,
                    "text", ProgramTopics.clip(document.fullText())));
            JsonNode answer = ai.complete(new AiCall(purpose, topicsSpec.system(), topicsSpec.instruction(input),
                    topicsSpec.schema(), topicsSpec.model(), topicsSpec.effort(), topicsSpec.maxTokens()),
                    JsonNode.class).value();
            ProgramTopics.Answer read = ProgramTopics.read(answer);
            read.warnings().forEach(warning -> issues.warn(RowType.DISCIPLINE, null, null, "ШІ: " + warning));
            return read.topics();
        } catch (AiUnavailableException | AiExtractionException | AiBudgetExceededException e) {
            issues.warn(RowType.DISCIPLINE, null, null, NO_TOPIC_TABLE + " Прочитати теми за допомогою ШІ не вдалося: "
                    + e.getMessage());
            return List.of();
        }
    }

    /** Weekly hours of the import parameters, else of the program; {@code null} when neither is positive. */
    private static BigDecimal hoursPerWeek(ProgramDraft draft, JobOptions options) {
        BigDecimal hours = options.hoursPerWeek() != null ? options.hoursPerWeek()
                : draft.hoursPerWeek() == null ? null : BigDecimal.valueOf(draft.hoursPerWeek());
        return hours == null || hours.signum() <= 0 ? null : hours;
    }

    private static int value(Integer hours) {
        return hours == null ? 0 : hours;
    }

    private static String baseName(String fileName) {
        int dot = fileName.lastIndexOf('.');
        return dot > 0 ? fileName.substring(0, dot) : fileName;
    }
}
