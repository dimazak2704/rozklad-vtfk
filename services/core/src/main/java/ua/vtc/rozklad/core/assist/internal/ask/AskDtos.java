package ua.vtc.rozklad.core.assist.internal.ask;

import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.assist.AssistMode;
import ua.vtc.rozklad.core.journal.GradeScale;

/**
 * JSON of {@code GET /api/assist/query}, {@code POST /api/assist/query/run} and {@code POST /api/assist/draft}
 * (lane 3-7a; the web of 3-7b codes against these shapes).
 */
public final class AskDtos {

    private AskDtos() {
    }

    /** Who understood the question: the rules alone, or the rules helped by the LLM (live or the demo provider). */
    public enum Source { RULES, LIVE, DEMO }

    /**
     * One understood part of the question, as an editable chip.
     *
     * @param field {@code metric}, {@code group}, {@code discipline}, {@code student}, {@code period},
     *              {@code threshold}, {@code groupBy}, {@code order} or {@code limit} — the {@link QueryDsl} part it
     *              edits
     */
    public record Chip(String field, String label) {
    }

    /** The query in words: one Ukrainian line and the chips it is made of. */
    public record Interpretation(String text, List<Chip> chips) {

        public Interpretation {
            chips = List.copyOf(chips);
        }
    }

    /**
     * Something the user should know that did not stop the answer (the AI was off or over its limit, the period was
     * cut to the semester, a discipline name fits two disciplines, scales were converted).
     */
    public record Notice(String code, String message) {
    }

    public record GroupOption(UUID id, String code) {
    }

    public record DisciplineOption(UUID id, String shortName, String name) {
    }

    /** What the chips may be changed to: the caller's groups and the disciplines they read in the chosen group. */
    public record Options(List<GroupOption> groups, List<DisciplineOption> disciplines) {

        public Options {
            groups = List.copyOf(groups);
            disciplines = List.copyOf(disciplines);
        }
    }

    /**
     * {@code GET /api/assist/query?q=}.
     *
     * @param dsl           the query; incomplete parts are {@code null} while {@code complete} is {@code false}
     * @param complete      the query can be run as it is
     * @param clarification what to add or rephrase when it cannot (Ukrainian), otherwise {@code null}
     */
    public record InterpretDto(QueryDsl dsl, Interpretation interpretation, Source source, boolean complete,
                               String clarification, List<Notice> notices, Options options) {

        public InterpretDto {
            notices = List.copyOf(notices);
        }
    }

    /** A result column: {@code student}, {@code discipline}, {@code group}, {@code value} or {@code secondary}. */
    public record Column(String key, String label) {
    }

    /** «Прізвище Ім'я»: the caller reads the group, so names are shown. */
    public record StudentCell(UUID id, String name) {
    }

    public record DisciplineCell(UUID id, String shortName, String name) {
    }

    public record GroupCell(UUID id, String code) {
    }

    /**
     * One row; the cells that do not apply to the grouping are {@code null}.
     *
     * @param value     the metric (hours, an average with two decimals, a count)
     * @param secondary the metric's companion ({@link QueryMetric#secondaryLabel()})
     * @param scale     the scale of an average ({@code FIVE} after a conversion), {@code null} for other metrics
     */
    public record Row(StudentCell student, DisciplineCell discipline, GroupCell group, BigDecimal value,
                      BigDecimal secondary, GradeScale scale) {
    }

    /**
     * {@code POST /api/assist/query/run}.
     *
     * @param dsl       the query as run (the period cut to the semester)
     * @param total     rows before the limit
     * @param truncated {@code total} is above the limit
     */
    public record ResultDto(QueryDsl dsl, Interpretation interpretation, List<Column> columns, List<Row> rows,
                            int total, boolean truncated, List<Notice> notices) {

        public ResultDto {
            columns = List.copyOf(columns);
            rows = List.copyOf(rows);
            notices = List.copyOf(notices);
        }
    }

    /** What the draft is for (the {@code TEXT_DRAFT} prompt names the same kinds). */
    public enum DraftKind { GRADE_COMMENT, PARENT_MESSAGE, GROUP_ANNOUNCEMENT, STUDENT_MESSAGE }

    public enum DraftTone { NEUTRAL, FRIENDLY, FORMAL, STRICT }

    /**
     * {@code POST /api/assist/draft}.
     *
     * @param tone       {@code null} = {@code NEUTRAL}
     * @param context    the facts to write from, in the author's words (names are masked before the AI sees them)
     * @param groupId    the group the text is about; required for an administrator without {@code studentId}
     * @param studentId  the student the text is about (addressed by name in the draft)
     * @param discipline the discipline's name, when it matters
     */
    public record DraftRequest(@NotNull(message = "Оберіть, що написати.") DraftKind kind, DraftTone tone,
                               @NotBlank(message = "Опишіть, про що написати.")
                               @Size(max = 10000, message = "Опис задовгий.") String context,
                               UUID groupId, UUID studentId,
                               @Size(max = 200, message = "Назва дисципліни задовга.") String discipline) {
    }

    /** The draft with names put back; the author edits it before sending. */
    public record DraftDto(String draft, List<String> alternatives, AssistMode source) {

        public DraftDto {
            alternatives = List.copyOf(alternatives);
        }
    }
}
