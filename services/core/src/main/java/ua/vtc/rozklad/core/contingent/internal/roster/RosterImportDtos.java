package ua.vtc.rozklad.core.contingent.internal.roster;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.NameOrder;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.BulkResult;

/**
 * Wire types of the group-list import ({@code /api/admin/students/import/**}, S-10). The contract is the one the web
 * lane 1-6b codes against ({@code web/src/api/roster-import.ts}); fields after {@code canApply} are additive. Row
 * numbers are 1-based and column indexes 0-based, as in the file; the dry-run rows carry the file's row number in
 * {@code line}.
 */
public final class RosterImportDtos {

    private RosterImportDtos() {
    }

    /** Who proposed the layout: the rules of core, the real AI or the stand's demo AI. */
    public enum MappingSource {
        RULES, AI, DEMO
    }

    /** {@code LIVE | DEMO | OFF}: how the AI answers this purpose now. */
    public enum AiMode {
        LIVE, DEMO, OFF
    }

    /** The multipart fields of {@code POST …/import/preview} next to the {@code file} or {@code text} part. */
    public record PreviewParams(UUID groupId, LocalDate enrolledOn, UUID semesterId, String orderRef) {
    }

    /** A column role the admin changed (relative to the server's proposal). */
    public record ColumnOverride(
            @NotNull @Min(0) @Max(RosterWorkbookReader.MAX_COLUMNS - 1) Integer index,
            @NotNull ColumnRole role) {
    }

    /**
     * {@code POST …/import/apply?dryRun=true|false}. {@code version} is the version of the last answer the admin saw:
     * a dry run answers with the next one, a save needs the latest (409 otherwise). {@code overrides} are only the
     * roles the admin changed; every other column keeps the server's proposal. {@code groupId} is the group for rows
     * that name none.
     * <p>
     * Additive, optional: {@code sheet} (a sheet name from {@code mapping.sheets}: the rules run on that sheet),
     * {@code headerRow} ({@code 0} = no header), {@code firstDataRow}, {@code lastDataRow} ({@code 0} = to the end),
     * {@code nameOrder}; {@code askAi} asks the AI again in a dry run (after a retryable AI error).
     */
    public record ApplyRequest(
            @NotNull UUID suggestionId,
            @NotNull @Min(1) Integer version,
            @Size(max = RosterWorkbookReader.MAX_COLUMNS) List<@Valid @NotNull ColumnOverride> overrides,
            UUID groupId,
            @NotNull LocalDate enrolledOn,
            @Size(max = 100) String orderRef,
            UUID semesterId,
            @Size(max = 200) String sheet,
            @Min(0) @Max(RosterWorkbookReader.MAX_ROWS) Integer headerRow,
            @Min(1) @Max(RosterWorkbookReader.MAX_ROWS) Integer firstDataRow,
            @Min(0) @Max(RosterWorkbookReader.MAX_ROWS) Integer lastDataRow,
            NameOrder nameOrder,
            Boolean askAi) {

        public ApplyRequest {
            overrides = overrides == null ? List.of() : overrides;
            // Jackson 3 refuses a missing primitive: the 1-6b body has no askAi
            askAi = Boolean.TRUE.equals(askAi);
        }

        /** The 1-6b body: roles, group, date and order only. */
        public ApplyRequest(UUID suggestionId, Integer version, List<ColumnOverride> overrides, UUID groupId,
                            LocalDate enrolledOn, String orderRef) {
            this(suggestionId, version, overrides, groupId, enrolledOn, orderRef, null, null, null, null, null, null,
                    false);
        }
    }

    /**
     * What the import would do (a dry run) or did ({@code dryRun = false}).
     *
     * @param suggestionId the import id for apply (kept in memory 30 minutes after its last use)
     * @param version      pass to apply; every dry run answers with the next one
     * @param missingRoles required roles nobody marked ({@code FULL_NAME}, or the missing half of surname + first
     *                     name): the page asks the admin to mark the columns
     * @param warnings     Ukrainian notes (skipped rows, columns that are not stored, blocking rows)
     * @param bulk         one check (or save) per group found in the file
     * @param canApply     every group was found and checks clean, no role is missing, no row blocks
     * @param format       the file's format ({@code TEXT} for pasted rows)
     * @param ai           how the AI took part
     * @param issues       rows that are not imported; blocking ones disable apply
     */
    public record ImportPreview(UUID suggestionId, int version, boolean dryRun, MappingDto mapping,
                                MappingSource mappingSource, double confidence, List<ColumnRole> missingRoles,
                                List<String> warnings, List<GroupBulk> bulk, boolean canApply,
                                RosterWorkbook.Format format, AiDto ai, List<IssueDto> issues) {
    }

    /**
     * @param sheet  the sheet with the students; {@code null} for CSV and pasted rows
     * @param sheets every sheet of the file ({@code []} for CSV and pasted rows)
     */
    public record MappingDto(String sheet, List<String> sheets, Integer headerRow, int firstDataRow,
                             Integer lastDataRow, NameOrder nameOrder, List<ColumnDto> columns) {
    }

    /**
     * Every column of the sheet: its header text ({@code null} without one), up to three sample values from student
     * rows, the role and how sure the server is of it (0..1; 1 for a role the admin set).
     */
    public record ColumnDto(int index, String header, List<String> samples, ColumnRole role, double confidence) {
    }

    /**
     * The check (or the save) of one group. {@code groupCode} comes from the file or is the chosen group ({@code —}
     * when neither); {@code group == null} when no such group exists, then {@code result} is {@code null} and
     * {@code problem} explains in Ukrainian. {@code rows} counts the student rows of the group.
     */
    public record GroupBulk(String groupCode, GroupRef group, int rows, BulkResult result, String problem) {
    }

    /**
     * @param asked   the AI was asked for the current proposal
     * @param failure why it gave no usable answer ({@code null} when it did or was not asked)
     */
    public record AiDto(AiMode mode, boolean asked, AiFailureDto failure) {
    }

    /** {@code retryable}: asking again a little later may succeed (apply with {@code dryRun} and {@code askAi}). */
    public record AiFailureDto(String code, String message, boolean retryable) {
    }

    public record IssueDto(int row, String message, boolean blocking) {
    }
}
