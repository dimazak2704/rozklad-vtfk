package ua.vtc.rozklad.importer.job;

import java.util.List;
import java.util.Optional;
import java.util.UUID;
import tools.jackson.databind.JsonNode;
import ua.vtc.rozklad.importer.apply.CoreImportException;
import ua.vtc.rozklad.importer.catalog.CatalogSnapshot;
import ua.vtc.rozklad.importer.normalize.EntityCandidate;
import ua.vtc.rozklad.importer.normalize.EntityType;
import ua.vtc.rozklad.importer.normalize.NormalizationEngine.NormalizationResult;
import ua.vtc.rozklad.importer.report.ReportRow;

/**
 * What differs between import kinds: accepted files and options, parsing to a draft, the catalog
 * entities of the draft and applying it through core REST. The job lifecycle around it is shared.
 */
public interface ImportHandler {

    /** Core {@code teacher_alias.alias} and {@code discipline_alias.alias} are varchar(100). */
    int ALIAS_LENGTH = 100;

    ImportKind kind();

    /**
     * Upload-time checks (file type, options).
     *
     * @return {@code true} when parsing will call AI (then AI availability and budget are checked first)
     * @throws ua.vtc.rozklad.importer.web.ProblemException          415 for a wrong file type
     * @throws ua.vtc.rozklad.importer.web.InvalidRequestException   400 for missing/invalid options
     */
    boolean acceptUpload(FileType type, JobOptions options);

    /** Parses the file; throws {@link ImportParseException} with a Ukrainian message when it cannot. */
    ParseOutcome parse(ParseInput input);

    /** Entities of the draft that are matched against the catalog and can be mapped by the admin. */
    List<EntityCandidate> entities(JsonNode draft, JobOptions options);

    /** Applies the draft through core; returns the combined result of all steps. */
    JsonNode apply(ApplyInput input);

    /**
     * Whether undecided possible duplicates block applying. Kinds that send only text snapshots
     * (orders) report matching for information and return {@code false}.
     */
    default boolean entitiesBlockApply() {
        return true;
    }

    /**
     * Whether applying creates a catalog entry for a {@code type} value that is not in the catalog.
     * When it does not (orders keep text only; load imports add hours to existing groups), the
     * report never promises «буде створено» and an admin cannot ask to create one.
     */
    default boolean creates(EntityType type) {
        return true;
    }

    /**
     * Why applying cannot create a catalog entry for this value, or empty when it can (or when the
     * value is matched anyway). By default: the kind does not create {@code type} at all.
     */
    default Optional<String> cannotCreate(EntityCandidate entity) {
        return creates(entity.type()) ? Optional.empty()
                : Optional.of("Цей імпорт не створює нових " + entity.type().genitivePlural() + ".");
    }

    /**
     * Why a value that is not in the catalog must not be created silently: applying stays blocked
     * until the admin maps it or confirms creating it ({@code createNew}). Empty (the default) when
     * applying may create it without asking.
     */
    default Optional<String> createNeedsConfirmation(EntityCandidate entity) {
        return Optional.empty();
    }

    /**
     * Whether a spelling may become an alias of the entry it is mapped to. A decision about any other one is stored
     * without {@code addAlias}, so the screen does not promise what applying cannot do.
     */
    default boolean remembersSpelling(EntityType type, String raw) {
        return raw.length() <= ALIAS_LENGTH;
    }

    /**
     * What applying needs beyond the matching rows, checked whenever the report is rebuilt (parse,
     * mappings, options, draft revision): a blocking ERROR row here keeps the job in review instead
     * of letting it fail at apply.
     */
    default List<ReportRow> readiness(JsonNode draft, JobOptions options, NormalizationResult normalization) {
        return List.of();
    }

    /**
     * Runs whenever the report is rebuilt (parse, mappings, options, draft revision, apply): the readiness rows
     * and the draft as the job keeps it. A kind whose draft depends on the catalog and the options (the academic
     * calendar: kinds of periods, scopes, core's dry-run) returns a refreshed draft; the default keeps the draft.
     */
    default Review review(JsonNode draft, JobOptions options, CatalogSnapshot catalog, NormalizationResult normalization) {
        return new Review(draft, readiness(draft, options, normalization));
    }

    /** What to add after «Немає в каталозі. …» for a value this kind cannot create. */
    default String missingHint(EntityType type) {
        return type == EntityType.GROUP
                ? "Навантаження додається лише наявним групам: виправте код групи в параметрах імпорту або спершу "
                        + "імпортуйте розклад."
                : "Зіставте значення з наявним записом каталогу.";
    }

    /**
     * Report rows for core's rejection of the content (for example the calendar's live-change conflicts): when
     * not empty the job returns to review with these rows added to the report; empty (the default) keeps
     * core's answer as the job's error only.
     */
    default List<ReportRow> rejectionRows(CoreImportException rejection) {
        return List.of();
    }

    /** The job's error when a re-check right before applying finds blocking rows. */
    default String reviewAgainMessage() {
        return "Каталог на сервері розкладу змінився після перевірки — перегляньте зіставлення і застосуйте ще раз.";
    }

    /** The draft to keep and the readiness rows of one report rebuild. */
    record Review(JsonNode draft, List<ReportRow> rows) {

        public Review {
            rows = List.copyOf(rows);
        }
    }

    record ParseInput(UUID jobId, String fileName, FileType type, byte[] content, JobOptions options) {
    }

    record ParseOutcome(Object draft, List<ReportRow> issues) {

        public ParseOutcome {
            issues = List.copyOf(issues);
        }
    }

    record ApplyInput(UUID jobId, String fileName, JsonNode draft, JobOptions options, UUID semesterId,
                      NormalizationResult normalization, CatalogSnapshot catalog, ApplySteps steps) {
    }

    /** Checkpoints of applying: a step done by an earlier attempt is not repeated. */
    interface ApplySteps {

        /**
         * The only step that is not a kind's last one: core's catalog import is an upsert by natural
         * keys, so it may be sent again with another body. Every other step creates the job's data in
         * core (a timetable version, an order, the load) and core refuses its key with another body.
         */
        String CATALOG = "catalog";

        /** Result of a finished step, or {@code null}. */
        JsonNode done(String step);

        /** Stores a finished step right away (own transaction). */
        void finished(String step, JsonNode result);

        /** {@code import-job:<id>:<step>} for core-side deduplication. */
        String idempotencyKey(String step);

        /** All steps finished so far. */
        JsonNode all();
    }
}
