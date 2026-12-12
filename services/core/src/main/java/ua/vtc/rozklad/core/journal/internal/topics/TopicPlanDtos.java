package ua.vtc.rozklad.core.journal.internal.topics;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotEmpty;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.TopicKind;
import ua.vtc.rozklad.core.journal.TopicPlanItem;
import ua.vtc.rozklad.core.journal.TopicSource;

/**
 * DTOs of the topic plan (J-02): {@code /api/me/journal/gradebooks/{id}/topic-plan[/paste|/import-program]},
 * {@code …/topic-suggestions[/accept]} and {@code POST /api/admin/import/journal/disciplines/{id}/topic-plan}.
 */
public final class TopicPlanDtos {

    static final String TITLE_REQUIRED = "Вкажіть назву теми.";
    static final String TITLE_TOO_LONG = "Назва теми — не більше 500 символів.";
    static final String SECTION_TOO_LONG = "Назва розділу — не більше 200 символів.";
    static final String HOURS_RANGE = "Години теми — від 1 до 200.";
    static final String KIND_REQUIRED = "Вкажіть вид занять теми.";
    static final String TOO_MANY = "У плані може бути не більше 300 тем.";
    static final String VERSION_REQUIRED = "Потрібна версія плану тем.";

    private TopicPlanDtos() {
    }

    /** How pasted or program topics join the plan: instead of it, or after its last topic. */
    public enum Mode {
        REPLACE,
        APPEND
    }

    /**
     * A topic of a gradebook's plan.
     *
     * @param pairs        pairs the topic takes ({@code ceil(hours / hoursPerPair)})
     * @param coveredPairs pairs whose log covers it (the subgroup or the whole group that covered most)
     */
    public record TopicItemDto(UUID id, int position, String section, String title, TopicKind kind, int hours,
                               TopicSource source, int pairs, int coveredPairs) {
    }

    /**
     * «Пройдено 18 з 32 тем · відставання 2 пари».
     *
     * @param lagPairs pairs before today held without a topic while the plan still had one for them
     */
    public record TopicProgressDto(int topics, int coveredTopics, int plannedHours, int coveredHours, int lagPairs) {
    }

    /** The discipline's program topics a teacher may copy into the plan ({@code null} in a plan: none imported). */
    public record ProgramTopicsDto(int topics, int hours, Instant importedAt) {
    }

    /**
     * {@code GET …/topic-plan}.
     *
     * @param version  the plan's version for {@code PUT}, paste and program import
     * @param editable the caller manages the plan (the owner, ADMIN with a reason)
     */
    public record TopicPlanDto(UUID gradebookId, long version, boolean editable, boolean writeNeedsReason,
                               int hoursPerPair, List<TopicItemDto> items, TopicProgressDto progress,
                               ProgramTopicsDto program) {
    }

    /** A topic of {@code PUT …/topic-plan}: with the id of a topic of this plan to keep it (and its pairs' links). */
    public record TopicItemRequest(
            UUID id,
            @Size(max = TopicPlanItem.SECTION_MAX, message = SECTION_TOO_LONG) String section,
            @NotBlank(message = TITLE_REQUIRED) @Size(max = TopicPlanItem.TITLE_MAX, message = TITLE_TOO_LONG)
            String title,
            @NotNull(message = KIND_REQUIRED) TopicKind kind,
            @Min(value = 1, message = HOURS_RANGE) @Max(value = TopicPlanItem.HOURS_MAX, message = HOURS_RANGE)
            int hours) {
    }

    /** {@code PUT …/topic-plan}: the whole plan in order; topics left out are removed. */
    public record TopicPlanRequest(
            @NotNull(message = VERSION_REQUIRED) Long version,
            @NotNull @Size(max = TopicPasteParser.MAX_TOPICS, message = TOO_MANY) List<@Valid @NotNull TopicItemRequest> items,
            @Size(max = 500) String reason) {
    }

    /** {@code POST …/topic-plan/paste?dryRun}: text copied from a thematic plan; {@code mode} default APPEND. */
    public record TopicPasteRequest(
            @NotNull(message = VERSION_REQUIRED) Long version,
            @NotBlank(message = "Вставте текст із темами.") @Size(max = 100_000,
                    message = "Текст із темами — не більше 100 000 символів.") String text,
            Mode mode,
            @Size(max = 500) String reason) {
    }

    /** {@code POST …/topic-plan/import-program?dryRun}: the discipline's program topics; {@code mode} default REPLACE. */
    public record ProgramCopyRequest(
            @NotNull(message = VERSION_REQUIRED) Long version,
            Mode mode,
            @Size(max = 500) String reason) {
    }

    /** One topic a paste or a program copy would add ({@code line}: the pasted line, 0 for program topics). */
    public record TopicRowDto(int line, String section, String title, TopicKind kind, int hours,
                              boolean hoursGuessed) {
    }

    public record TopicWarningDto(int line, String message) {
    }

    /**
     * The answer of a paste or a program copy: the topics read and the notes; {@code plan} is the saved plan
     * ({@code null} for a dry run, which changes nothing).
     */
    public record TopicImportResultDto(boolean applied, Mode mode, List<TopicRowDto> rows,
                                       List<TopicWarningDto> warnings, TopicPlanDto plan) {
    }

    /**
     * A pair without a topic and the plan topic it should get («ghost topic»).
     *
     * @param topic the text the pair gets when the suggestion is accepted
     */
    public record TopicSuggestionDto(UUID columnId, LocalDate date, int pair, int subgroup, UUID planItemId,
                                     int part, int parts, String title, String topic) {
    }

    /** {@code GET …/topic-suggestions}: every pair of the semester without a topic that the plan has one for. */
    public record TopicSuggestionsDto(UUID gradebookId, long planVersion, LocalDate today, boolean editable,
                                      List<TopicSuggestionDto> suggestions, TopicProgressDto progress) {
    }

    /**
     * {@code POST …/topic-suggestions/accept}: the suggestions of the listed pairs, or of every pair up to
     * {@code until} (inclusive; «Прийняти всі до сьогодні»), as they are under plan {@code version}.
     */
    public record AcceptSuggestionsRequest(
            @NotNull(message = VERSION_REQUIRED) Long version,
            @Size(max = 500) List<@NotNull UUID> columnIds,
            LocalDate until,
            @Size(max = 500) String reason) {
    }

    /** What an accept wrote: one log per pair; {@code revision} is the gradebook's new revision (unchanged: none). */
    public record AcceptResultDto(int accepted, List<AcceptedLogDto> logs, long revision) {
    }

    public record AcceptedLogDto(UUID columnId, String topic, UUID planItemId, long version) {
    }

    /** A program topic sent by the importer. */
    public record ProgramTopicRequest(
            @Size(max = TopicPlanItem.SECTION_MAX, message = SECTION_TOO_LONG) String section,
            @NotBlank(message = TITLE_REQUIRED) @Size(max = TopicPlanItem.TITLE_MAX, message = TITLE_TOO_LONG)
            String title,
            @NotNull(message = KIND_REQUIRED) TopicKind kind,
            @Min(value = 1, message = HOURS_RANGE) @Max(value = TopicPlanItem.HOURS_MAX, message = HOURS_RANGE)
            int hours) {
    }

    /**
     * {@code POST /api/admin/import/journal/disciplines/{id}/topic-plan[?dryRun=true]}: the discipline's program
     * topics in order; they replace the topics of an earlier import as a whole (idempotent).
     */
    public record ProgramTopicsImportRequest(
            @NotEmpty(message = "Немає жодної теми для імпорту.") @Size(max = TopicPasteParser.MAX_TOPICS,
                    message = TOO_MANY) List<@Valid @NotNull ProgramTopicRequest> topics) {
    }

    public record ProgramTopicsImportResultDto(UUID disciplineId, boolean applied, int topics, int hours) {
    }
}
