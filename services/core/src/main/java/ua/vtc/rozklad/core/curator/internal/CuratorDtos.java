package ua.vtc.rozklad.core.curator.internal;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.curator.AbsenceLevel;
import ua.vtc.rozklad.core.curator.CuratorExcuse;
import ua.vtc.rozklad.core.curator.ExcuseReason;
import ua.vtc.rozklad.core.curator.ThresholdScope;

/** Request and response bodies of {@code /api/me/curator/**} and {@code /api/admin/curator/rules}. */
public final class CuratorDtos {

    private CuratorDtos() {
    }

    /** {@code GET /api/me/curator/groups}: one curated group (every active group for an admin). */
    public record CuratedGroupDto(UUID id, String code, int course, int studentCount, CuratorRefDto curator,
                                  boolean mine) {
    }

    public record CuratorRefDto(UUID id, String shortName, String displayName) {
    }

    public record GroupDto(UUID id, String code, int course, CuratorRefDto curator) {
    }

    public record SemesterDto(UUID id, String name, LocalDate startsOn, LocalDate endsOn) {
    }

    /** The thresholds the levels were computed with (from the rule set). */
    public record ThresholdsDto(int warnHours, int criticalHours, ThresholdScope scope) {
    }

    /** Missed academic hours: all, excused (mark flag or довідка, DEC-14) and the rest. */
    public record HoursDto(int total, int excused, int unexcused) {

        static HoursDto of(AttendanceTally.Hours hours) {
            return new HoursDto(hours.total(), hours.excused(), hours.unexcused());
        }
    }

    public record StudentDto(UUID id, String shortName, String fullName) {
    }

    /** A student who reached a threshold, for the overview. */
    public record AttentionDto(StudentDto student, int unexcusedHours, AbsenceLevel level) {
    }

    /**
     * {@code GET …/{groupId}/overview}: the KPI tiles of the group. Hours are counted from the semester start to
     * {@code asOf} (today, clamped into the semester).
     *
     * @param students         students in the group on {@code asOf}
     * @param absentToday      students with an absence on {@code asOf} when it is today, otherwise 0
     * @param attention        students at WARN or above, the most unexcused hours first
     * @param studentsWithTwos students with at least one unsatisfactory grade in the semester
     * @param notCertified     «на» cells of the group in the semester
     * @param activeExcuses    excuses covering {@code asOf}
     */
    public record OverviewDto(GroupDto group, SemesterDto semester, LocalDate asOf, ThresholdsDto thresholds,
                              int students, int absentToday, HoursDto hours, int overWarn, int overCritical,
                              int studentsWithTwos, int notCertified, int activeExcuses,
                              List<AttentionDto> attention) {
    }

    public enum AttendanceBy {
        MONTH, DISCIPLINE
    }

    /**
     * A column of the attendance matrix: a month ({@code month} = {@code 2026-09}) or a discipline.
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record AttendanceColumnDto(String key, String label, String month, UUID disciplineId, String title) {
    }

    /**
     * A row of the matrix: {@code cells} are aligned with the columns. {@code memberTo} is set when the student left
     * the group within the semester; {@code active}: in the group on {@code asOf}.
     *
     * @param measuredHours the unexcused hours the level is measured on (the semester or the worst month)
     */
    public record AttendanceRowDto(StudentDto student, LocalDate memberFrom, LocalDate memberTo, boolean active,
                                   List<HoursDto> cells, HoursDto total, int measuredHours, AbsenceLevel level) {
    }

    /** {@code GET …/{groupId}/attendance?by=month|discipline}. */
    public record AttendanceDto(GroupDto group, SemesterDto semester, LocalDate asOf, AttendanceBy by,
                                ThresholdsDto thresholds, List<AttendanceColumnDto> columns,
                                List<AttendanceRowDto> rows, List<HoursDto> totals, HoursDto total) {
    }

    public record DisciplineDto(UUID id, String shortName, String name) {
    }

    /** One missed pair. {@code excusedBy}: MARK, EXCUSE or {@code null}; {@code excuseId} with EXCUSE. */
    public record AbsenceDto(LocalDate date, int pair, DisciplineDto discipline, int hours, boolean excused,
                             AttendanceTally.ExcusedBy excusedBy, UUID excuseId) {
    }

    /** {@code GET /api/me/curator/students/{sid}/absences}. */
    public record StudentAbsencesDto(StudentDto student, GroupDto group, SemesterDto semester, LocalDate asOf,
                                     ThresholdsDto thresholds, HoursDto total, int measuredHours,
                                     AbsenceLevel level, List<AbsenceDto> absences, List<ExcuseDto> excuses) {
    }

    /**
     * An excuse (довідка). {@code editable}: entered in the group of the request (only that group's curator and the
     * admin change it); {@code coveredHours}: hours of the student's absences in the group that only this excuse
     * makes excused; {@code note}: personal, {@code null} for a curator when the excuse was entered in another group
     * of the student (before or after a transfer), the admin sees it always.
     */
    public record ExcuseDto(UUID id, StudentDto student, UUID groupId, LocalDate from, LocalDate to,
                            ExcuseReason reason, String note, boolean editable, int coveredHours,
                            String createdBy, Instant createdAt, String updatedBy, Instant updatedAt, long version) {
    }

    /** {@code POST …/{groupId}/excuses}. */
    public record ExcuseCreate(
            @NotNull(message = "Оберіть студента.") UUID studentId,
            @NotNull(message = "Вкажіть першу дату.") LocalDate from,
            @NotNull(message = "Вкажіть останню дату.") LocalDate to,
            @NotNull(message = "Оберіть причину.") ExcuseReason reason,
            @Size(max = CuratorExcuse.NOTE_MAX, message = "Примітка — до 500 символів.") String note) {
    }

    /** {@code PUT …/{groupId}/excuses/{id}} with {@code If-Match}; the student never changes. */
    public record ExcuseUpdate(
            @NotNull(message = "Вкажіть першу дату.") LocalDate from,
            @NotNull(message = "Вкажіть останню дату.") LocalDate to,
            @NotNull(message = "Оберіть причину.") ExcuseReason reason,
            @Size(max = CuratorExcuse.NOTE_MAX, message = "Примітка — до 500 символів.") String note) {
    }

    /** {@code GET …/{groupId}/excuses}: the excuses of the group's students over the semester. */
    public record ExcusesDto(GroupDto group, SemesterDto semester, List<ExcuseDto> items) {
    }

    /** The rule set as the admin edits it ({@code GET/PUT /api/admin/curator/rules}). */
    public record RulesDto(long version, int absenceWarnHours, int absenceCriticalHours, ThresholdScope thresholdScope,
                           RiskDto risk, String updatedBy, Instant updatedAt) {
    }

    public record RiskDto(
            @NotNull @Min(value = 1, message = "Від 1 до 100.") @Max(value = 100, message = "Від 1 до 100.")
            Integer twosMin,
            @NotNull @Min(value = 1, message = "Від 1 до 100.") @Max(value = 100, message = "Від 1 до 100.")
            Integer notCertifiedMin,
            @NotNull @DecimalMin(value = "1.00", message = "Від 1,00 до 5,00.")
            @DecimalMax(value = "5.00", message = "Від 1,00 до 5,00.") BigDecimal averageBelow,
            @NotNull AbsenceLevel absenceLevel,
            @NotNull @Min(value = 1, message = "Від 1 до 50.") @Max(value = 50, message = "Від 1 до 50.")
            Integer debtsMin) {
    }

    /** {@code PUT /api/admin/curator/rules}: every value and the {@code version} the admin read. */
    public record RulesUpdate(
            @NotNull(message = "Вкажіть версію правил.") Long version,
            @NotNull @Min(value = 1, message = "Від 1 до 999 годин.") @Max(value = 999, message = "Від 1 до 999 годин.")
            Integer absenceWarnHours,
            @NotNull @Min(value = 2, message = "Від 2 до 1000 годин.")
            @Max(value = 1000, message = "Від 2 до 1000 годин.") Integer absenceCriticalHours,
            @NotNull ThresholdScope thresholdScope,
            @NotNull @Valid RiskDto risk) {
    }
}
