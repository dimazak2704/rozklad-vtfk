package ua.vtc.rozklad.importer.apply;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.contracts.OrderKind;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.contracts.RoomType;

/**
 * Bodies of core's import endpoints (CONTRACTS §2 «Import apply»). Everything references other
 * entities by natural keys (group code, teacher short name, discipline short name, room name,
 * specialty letters), so core can upsert in one transaction.
 */
public final class CoreImportPayloads {

    private CoreImportPayloads() {
    }

    /** {@code POST /api/admin/import/catalog} — upsert by natural keys. */
    public record CatalogRequest(List<Department> departments, List<Specialty> specialties, List<Teacher> teachers,
                                 List<Discipline> disciplines, List<Room> rooms, List<Group> groups,
                                 List<Alias> aliases) {

        public boolean isEmpty() {
            return departments.isEmpty() && specialties.isEmpty() && teachers.isEmpty() && disciplines.isEmpty()
                    && rooms.isEmpty() && groups.isEmpty() && aliases.isEmpty();
        }
    }

    public record Department(String name, String shortName) {
    }

    /** {@code name} is the letters when the full specialty name is unknown (imported data lacks it). */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Specialty(String letters, String name, String code, String departmentName) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Teacher(String shortName, String displayName, String lastName, String firstName, String middleName,
                          boolean needsReview) {
    }

    public record Discipline(String shortName, String name, boolean needsReview) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Room(String name, RoomType type, int maxParallel, Integer capacity) {
    }

    /** {@code null} fields are left out and keep what core stores; {@code subgroups} are only added, never removed. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Group(String code, Integer course, String specialtyLetters, Integer number, Integer shift,
                        String curatorShortName, String homeRoomName, List<Integer> subgroups) {

        /** A group that is already in the catalog: only its missing subgroups. */
        public static Group missingSubgroups(String code, List<Integer> subgroups) {
            return new Group(code, null, null, null, null, null, null, subgroups);
        }
    }

    /**
     * {@code type} TEACHER or DISCIPLINE; {@code target} — short name of the existing/new entity
     * (core {@code CatalogImportDtos.AliasItem}).
     */
    public record Alias(String type, String alias, String target) {
    }

    /** {@code POST /api/admin/import/timetable} → a DRAFT version. */
    public record TimetableRequest(UUID semesterId, String name, List<TimetableLesson> lessons) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record TimetableLesson(int weekday, int pair, Parity parity, String groupCode, int subgroup,
                                  String disciplineShortName, String teacherShortName, String roomName, boolean online) {
    }

    /** {@code POST /api/admin/import/load}. */
    public record LoadRequest(UUID semesterId, List<LoadItem> items) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record LoadItem(String groupCode, String disciplineShortName, LessonKind lessonKind, BigDecimal hoursPerWeek,
                           int plannedHours, String controlForm, String source, String note) {
    }

    /**
     * {@code POST /api/admin/import/changes} — a historic order as text snapshots. {@code replace}: rows the
     * admin reviewed replace an earlier import of the same order (a corrected misreading).
     */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ChangesRequest(LocalDate date, Integer number, OrderKind kind, Integer parentNumber,
                                 String weekdayLabel, String parityLabel, List<ChangeItem> items, List<String> notes,
                                 String signatoryPosition, String signatoryName, Boolean replace) {
    }

    /**
     * {@code POST /api/admin/import/calendar-periods[?dryRun=true]}: the academic calendar's periods (upsert by
     * {@code sourceKey}, IMPORT rows of the year that the request no longer has are deleted) and the theory weeks
     * and exams of every group per semester.
     */
    public record CalendarPeriodsRequest(String academicYear, List<CalendarPeriod> periods,
                                         List<GroupSemester> groupSemesters) {
    }

    /**
     * One period: {@code scope} ALL (no groups, no courses), COURSES ({@code courses}) or GROUPS
     * ({@code groupCodes}); {@code kindCode} is a period kind's code; {@code roomName} only for SUSPEND kinds.
     */
    public record CalendarPeriod(String sourceKey, String kindCode, String title, LocalDate startsOn, LocalDate endsOn,
                                 String scope, List<String> groupCodes, List<Integer> courses, String roomName,
                                 String studyMode, String orderNote) {
    }

    /** {@code theoryWeeks} 1..53 and {@code exams} 0..20, {@code null} when the file's cell is empty. */
    public record GroupSemester(String groupCode, int semesterNumber, Integer theoryWeeks, Integer exams) {
    }

    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record ChangeItem(String section, String groupCode, String pairLabel, OrderRowType rowType,
                             String fromDiscipline, String fromTeacher, String reasonText, String toDiscipline,
                             String toTeacher, String roomText) {
    }
}
