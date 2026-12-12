package ua.vtc.rozklad.core.journal.internal;

import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.DictionaryScope;
import ua.vtc.rozklad.core.journal.JournalLabel;
import ua.vtc.rozklad.core.journal.JournalMark;
import ua.vtc.rozklad.core.journal.LabelTarget;
import ua.vtc.rozklad.core.journal.MarkAverageMode;

/** DTOs of the marks and labels dictionaries ({@code /api/admin/journal/…}, {@code /api/me/journal/…}). */
public final class DictionaryDtos {

    static final String COLOR_PATTERN = "^(neutral|accent|change|cancel|add|room|danger)$";
    static final String COLOR_MESSAGE = "Колір — один із тонів: neutral, accent, change, cancel, add, room, danger.";
    static final String CODE_PATTERN = "^\\S{1,8}$";
    static final String CODE_MESSAGE = "Код — від 1 до 8 символів без пробілів.";

    private DictionaryDtos() {
    }

    /**
     * @param excused an absence mark with an excused reason (DEC-14): its hours count as excused
     * @param foreign another teacher's mark that a cell of the gradebook holds: shown to read the cell (code and
     *                legend), never offered for input (only in the gradebook read)
     */
    public record MarkDto(UUID id, DictionaryScope scope, String code, String meaning, boolean absence,
                          Integer absenceHours, boolean excused, MarkAverageMode averageMode,
                          BigDecimal numericValue, String colorToken, boolean builtin, boolean active, int position,
                          long version, boolean foreign) {

        /** A mark that is not excused (the shape before V2_207, kept for callers that build one by hand). */
        @SuppressWarnings("java:S107")
        public MarkDto(UUID id, DictionaryScope scope, String code, String meaning, boolean absence,
                       Integer absenceHours, MarkAverageMode averageMode, BigDecimal numericValue,
                       String colorToken, boolean builtin, boolean active, int position, long version,
                       boolean foreign) {
            this(id, scope, code, meaning, absence, absenceHours, false, averageMode, numericValue, colorToken,
                    builtin, active, position, version, foreign);
        }

        static MarkDto of(JournalMark mark) {
            return of(mark, false);
        }

        static MarkDto of(JournalMark mark, boolean foreign) {
            return new MarkDto(mark.getId(), mark.getScope(), mark.getCode(), mark.getMeaning(), mark.isAbsence(),
                    mark.getAbsenceHours(), mark.isExcused(), mark.getAverageMode(), mark.getNumericValue(),
                    mark.getColorToken(), mark.isBuiltin(), mark.isActive(), mark.getPosition(), mark.getVersion(),
                    foreign);
        }
    }

    /**
     * @param code         unique case-insensitively among the marks the teacher sees (the college's and their own)
     * @param absence      the mark is an absence; empty = no
     * @param absenceHours hours a pair with this mark counts as missed; empty = the pair's hours; only with
     *                     {@code absence}
     * @param excused      the absence has an excused reason (DEC-14); only with {@code absence}; {@code false} when
     *                     empty on create, unchanged when empty on update (cleared when the mark stops being an
     *                     absence)
     * @param averageMode  IGNORE (empty = IGNORE), ZERO, VALUE
     * @param numericValue required with VALUE, not allowed otherwise
     * @param active       {@code true} when empty on create, unchanged when empty on update
     * @param position     order in lists; the last + 10 when empty on create, unchanged when empty on update
     * @param version      the version the edit is based on; an older one → 409 {@code stale-data}
     */
    public record MarkRequest(
            @NotNull(message = CODE_MESSAGE) @Pattern(regexp = CODE_PATTERN, message = CODE_MESSAGE) String code,
            @NotBlank @Size(max = 200) String meaning,
            Boolean absence,
            @Min(1) @Max(8) Integer absenceHours,
            Boolean excused,
            MarkAverageMode averageMode,
            @DecimalMin("0") @DecimalMax("12") BigDecimal numericValue,
            @Pattern(regexp = COLOR_PATTERN, message = COLOR_MESSAGE) String colorToken,
            Boolean active,
            @Min(0) @Max(9999) Integer position,
            Long version) {
    }

    /**
     * @param visibleToStudent the student sees the label in their own journal (DEC-16)
     * @param foreign          another teacher's label that a cell, a column or a student label of the gradebook
     *                         uses: shown to read it, never offered for input (only in the gradebook read)
     */
    public record LabelDto(UUID id, DictionaryScope scope, LabelTarget target, String name, String meaning,
                           String colorToken, boolean visibleToStudent, boolean active, int position, long version,
                           boolean foreign) {

        /** A label hidden from students (the shape before V2_207, kept for callers that build one by hand). */
        public LabelDto(UUID id, DictionaryScope scope, LabelTarget target, String name, String meaning,
                        String colorToken, boolean active, int position, long version, boolean foreign) {
            this(id, scope, target, name, meaning, colorToken, false, active, position, version, foreign);
        }

        static LabelDto of(JournalLabel label) {
            return of(label, false);
        }

        static LabelDto of(JournalLabel label, boolean foreign) {
            return new LabelDto(label.getId(), label.getScope(), label.getTarget(), label.getName(),
                    label.getMeaning(), label.getColorToken(), label.isVisibleToStudent(), label.isActive(),
                    label.getPosition(), label.getVersion(), foreign);
        }
    }

    /**
     * @param name     unique case-insensitively among the labels the teacher sees (the college's and their own)
     * @param meaning  the legend of the label; required
     * @param visibleToStudent the student sees the label in their own journal (DEC-16); {@code false} when empty
     *                 on create, unchanged when empty on update
     * @param active   {@code true} when empty on create, unchanged when empty on update
     * @param position order in lists; the last + 10 when empty on create, unchanged when empty on update
     * @param version  the version the edit is based on; an older one → 409 {@code stale-data}
     */
    public record LabelRequest(
            @NotNull LabelTarget target,
            @NotBlank @Size(max = 60) String name,
            @NotBlank @Size(max = 300) String meaning,
            @Pattern(regexp = COLOR_PATTERN, message = COLOR_MESSAGE) String colorToken,
            Boolean visibleToStudent,
            Boolean active,
            @Min(0) @Max(9999) Integer position,
            Long version) {
    }
}
