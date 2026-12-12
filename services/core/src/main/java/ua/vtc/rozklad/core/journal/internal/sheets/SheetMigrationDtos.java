package ua.vtc.rozklad.core.journal.internal.sheets;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/**
 * The contract of the Sheets journal migration (A-01) with the web wizard (lane 3-5b). Rows are 1-based as in the
 * spreadsheet, column indexes 0-based with their letter.
 */
public final class SheetMigrationDtos {

    static final int REASON_MAX = 500;

    private SheetMigrationDtos() {
    }

    /**
     * The result of {@code POST …/migration/preview} and of a dry-run apply.
     *
     * @param suggestionId      the kept preview, for the apply (30 minutes after the last use)
     * @param gradebookRevision the gradebook's revision the preview was made against; the apply sends it back
     * @param sheet             the sheet read; {@code sheets}: every visible sheet of the file (re-upload with
     *                          {@code sheet=} to read another)
     * @param headerRow         1-based row of the headers
     * @param columns           every non-empty column right of or around the student column, in file order
     * @param students          every student row in file order
     * @param targets           every column of the gradebook a sheet column may go to
     * @param roster            the gradebook's students for the student picker
     * @param cells             the tinted preview: one entry per filled cell of a placed column
     */
    public record PreviewDto(UUID suggestionId, long gradebookRevision, String fileName, String sheet,
                             List<String> sheets, int headerRow, List<ColumnDto> columns, List<StudentRowDto> students,
                             List<TargetDto> targets, List<RosterStudentDto> roster, List<CellDto> cells,
                             SummaryDto summary, AiDto ai, List<String> warnings) {
    }

    /**
     * A sheet column.
     *
     * @param kind           LESSON, CONTROL_PERIOD, MODULE, LAB, SEMESTER, EXAM, AVERAGE, NUMBER, UNKNOWN
     * @param status         RULES, TIMETABLE, AI, UNRESOLVED, SKIPPED, MANUAL (set by an override)
     * @param targetColumnId the gradebook column it goes to; for a SKIPPED control period the suggested КП column
     * @param sheetDate      the date written in the header (with the semester's year), if any
     * @param date           the date of the lesson it goes to
     * @param pair           the pair of that lesson
     * @param confidence     0..1
     * @param note           a Ukrainian explanation, may be {@code null}
     * @param filled         filled student cells
     * @param writes         cells that would be written
     */
    public record ColumnDto(int index, String letter, String header, String kind, String status,
                            UUID targetColumnId, LocalDate sheetDate, LocalDate date, Integer pair, double confidence,
                            String note, int filled, int writes) {
    }

    /**
     * A student row.
     *
     * @param match      EXACT, NORMALISED, FUZZY, NONE, MANUAL (set by an override), SKIPPED (an override without a
     *                   student)
     * @param studentId  the student its cells go to ({@code null}: none); a FUZZY match is only a suggestion until
     *                   the teacher confirms it with an override
     * @param candidates likely students, best first
     * @param mergedInto the earlier row (1-based) holding the same student; its values fill that row's gaps
     */
    public record StudentRowDto(int row, String name, String match, UUID studentId, List<UUID> candidates,
                                double similarity, Integer mergedInto, boolean needsConfirmation) {
    }

    /** A gradebook column; {@code kind} is the journal's column kind, {@code writable} false for hidden/orphaned. */
    public record TargetDto(UUID id, String kind, int subgroup, LocalDate date, Integer pair, String lessonKind,
                            String title, boolean writable) {
    }

    public record RosterStudentDto(UUID id, String name) {
    }

    /** {@code state}: NEW, OVERWRITE, SAME, KEPT, INVALID, SKIPPED. */
    public record CellDto(int row, int index, String value, String state) {
    }

    /**
     * Counts of the cells.
     *
     * @param writes     cells that would be written ({@code grades} + {@code marks})
     * @param overwrites of them, cells that already hold another value (only with {@code overwrite})
     * @param skipped    reason → count: INVALID, UNCHANGED, KEPT_EXISTING, NOT_MEMBER, OTHER_SUBGROUP, NOT_STARTED,
     *                   DUPLICATE_CONFLICT
     */
    public record SummaryDto(int writes, int grades, int marks, int overwrites, java.util.Map<String, Integer> skipped,
                             int columnsPlaced, int columnsUnresolved, int studentsMatched, int studentsToConfirm,
                             int studentsUnmatched) {
    }

    /**
     * The AI step.
     *
     * @param mode           LIVE, DEMO or OFF
     * @param asked          unresolved columns sent (headers and statistics only)
     * @param placed         of them, placed by the answer
     * @param failureCode    the assist problem code when the call failed ({@code null}: none)
     * @param failureMessage its Ukrainian message
     * @param warnings       the AI's own notes (Ukrainian), shown as they are
     */
    public record AiDto(String mode, int asked, int placed, String failureCode, String failureMessage,
                        List<String> warnings) {

        public AiDto {
            warnings = warnings == null ? List.of() : List.copyOf(warnings);
        }
    }

    /**
     * {@code POST …/migration/apply}.
     *
     * @param overwrite replace cells that already hold another value (default: keep them)
     * @param reason    required for ADMIN (audited); others may give one
     */
    public record ApplyRequest(@NotNull(message = "Немає ідентифікатора перегляду.") UUID suggestionId,
                               @NotNull(message = "Немає ревізії журналу.") Long gradebookRevision,
                               @Valid Overrides overrides, Boolean overwrite,
                               @Size(max = REASON_MAX, message = "Причина — не більше 500 символів.") String reason) {
    }

    /** Changes of the teacher to the preview. */
    public record Overrides(@Size(max = 500) List<@Valid @NotNull ColumnOverride> columns,
                            @Size(max = 1000) List<@Valid @NotNull StudentOverride> students) {
    }

    /** {@code targetColumnId} {@code null}: leave the column out. */
    public record ColumnOverride(@NotNull @Min(0) Integer index, UUID targetColumnId) {
    }

    /** {@code studentId} {@code null}: leave the row out; the FUZZY suggestion confirms it. */
    public record StudentOverride(@NotNull @Min(1) Integer row, UUID studentId) {
    }

    /**
     * The result of an apply.
     *
     * @param importId  the import, for the undo
     * @param revision  the gradebook's revision after it
     * @param applied   cells written
     * @param rejected  cells the journal refused, by problem code (for example a pair of another subgroup's teacher)
     */
    public record ApplyResultDto(UUID importId, long revision, int applied, List<RejectedDto> rejected,
                                 SummaryDto summary) {
    }

    public record RejectedDto(String code, String detail, int count) {
    }

    public record UndoRequest(@Size(max = REASON_MAX, message = "Причина — не більше 500 символів.") String reason) {
    }

    /** {@code restored}: cells set back to their value before the import. */
    public record UndoResultDto(UUID importId, long revision, int restored) {
    }

    /** An import of the gradebook, newest first; {@code undoable}: the caller may undo it now. */
    public record ImportDto(UUID id, Instant appliedAt, String actor, int cells, Instant undoneAt,
                            boolean undoable) {
    }
}
