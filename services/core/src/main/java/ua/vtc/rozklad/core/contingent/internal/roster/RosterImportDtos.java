package ua.vtc.rozklad.core.contingent.internal.roster;

import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.contingent.RosterLayoutAdvisor.NameOrder;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.BulkResult;

/**
 * Wire types of the group-list import ({@code /api/admin/students/import/**}, S-10). Row numbers are 1-based and
 * column indexes 0-based, as in the file; the dry-run rows carry the file's row number in {@code line}.
 */
public final class RosterImportDtos {

    private RosterImportDtos() {
    }

    /** Where the layout came from. {@code MANUAL} once the admin changed it. */
    public enum MappingSource {
        RULES, AI, DEMO, MANUAL
    }

    /** {@code LIVE | DEMO | OFF}: how the AI answers this purpose now. */
    public enum AiMode {
        LIVE, DEMO, OFF
    }

    /** The multipart fields of {@code POST …/import/preview} next to the {@code file} part. */
    public record PreviewParams(UUID groupId, LocalDate enrolledOn, UUID semesterId, String orderRef) {
    }

    /**
     * The admin's corrections of the layout; a {@code null} field keeps the current value. {@code headerRow = 0}
     * means «no header», {@code lastDataRow = 0} «to the end of the sheet». {@code columns}, when given, replace
     * every role (a column not listed is not imported). A new {@code sheet} alone re-runs the rules on that sheet.
     * {@code groupId} is the group for rows that name no group.
     */
    public record LayoutOverrides(
            @Min(0) @Max(RosterWorkbookReader.MAX_SHEETS) Integer sheet,
            @Min(0) @Max(RosterWorkbookReader.MAX_ROWS) Integer headerRow,
            @Min(1) @Max(RosterWorkbookReader.MAX_ROWS) Integer firstDataRow,
            @Min(0) @Max(RosterWorkbookReader.MAX_ROWS) Integer lastDataRow,
            NameOrder nameOrder,
            @Size(max = RosterWorkbookReader.MAX_COLUMNS) List<@Valid @NotNull ColumnOverride> columns,
            UUID groupId) {
    }

    public record ColumnOverride(
            @NotNull @Min(0) @Max(RosterWorkbookReader.MAX_COLUMNS - 1) Integer index,
            @NotNull ColumnRole role) {
    }

    /** Re-check the import with corrections and/or ask the AI again ({@code askAi}, e.g. after a retryable error). */
    public record DryRunRequest(@NotNull UUID suggestionId, @Valid LayoutOverrides overrides, boolean askAi) {
    }

    /** Save the import as the last dry run showed it: {@code version} is that dry run's version. */
    public record ApplyRequest(@NotNull UUID suggestionId, @Valid LayoutOverrides overrides,
                               @NotBlank @Size(max = 100) String version) {
    }

    /**
     * What the import would do.
     *
     * @param suggestionId  the import id for dry-run and apply (kept in memory for 30 minutes)
     * @param version       pass to apply; changes when the layout or the target groups' students change
     * @param needsMapping  {@code true} when no name column is known: the admin assigns column roles
     * @param bulk          one dry run per group found in the file (the paste rules of {@code /students/bulk})
     * @param issues        rows that are not imported; blocking ones disable apply
     * @param canApply      every group's dry run is clean, no blocking issue, at least one student
     */
    public record ImportPreview(UUID suggestionId, String version, RosterWorkbook.Format format,
                                List<SheetDto> sheets, MappingDto mapping, MappingSource mappingSource,
                                double confidence, boolean needsMapping, AiDto ai, List<String> warnings,
                                List<GroupDryRun> bulk, List<IssueDto> issues, boolean canApply) {
    }

    public record SheetDto(int index, String name, int rows, int columns) {
    }

    public record MappingDto(int sheet, Integer headerRow, int firstDataRow, Integer lastDataRow, NameOrder nameOrder,
                             List<ColumnDto> columns) {
    }

    /** Every column of the sheet: its header text, up to three sample values and the role. */
    public record ColumnDto(int index, String header, List<String> samples, ColumnRole role) {
    }

    /**
     * @param asked   the AI was asked for this layout
     * @param failure why it gave no usable answer ({@code null} when it did or was not asked)
     */
    public record AiDto(AiMode mode, boolean asked, AiFailureDto failure) {
    }

    /** {@code retryable}: asking again a little later may succeed (dry-run with {@code askAi}). */
    public record AiFailureDto(String code, String message, boolean retryable) {
    }

    /** The dry run (or the saved result) for one group; {@code error} when the paste rules refused the request. */
    public record GroupDryRun(GroupRef group, BulkResult result, String error) {
    }

    public record IssueDto(int row, String message, boolean blocking) {
    }

    /** The saved import: one result per group. */
    public record ImportResult(List<GroupDryRun> groups, int created, int updated, int unchanged) {
    }
}
