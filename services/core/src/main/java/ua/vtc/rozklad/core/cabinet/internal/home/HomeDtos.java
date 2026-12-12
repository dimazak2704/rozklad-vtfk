package ua.vtc.rozklad.core.cabinet.internal.home;

import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import ua.vtc.rozklad.core.curator.AbsenceLevel;

/**
 * DTOs of the role homes (ROADMAP 3-6b, P-07, D-08): facts only, ids and short labels, never student names. The web
 * turns them into the one-line summary («Сьогодні 3 пари, 1 заміна, журнал за вчора заповнено»).
 */
public final class HomeDtos {

    private HomeDtos() {
    }

    /**
     * {@code GET /api/me/home}: the staff home.
     *
     * @param teacher {@code null} when the account is not linked to a teacher (an admin without a teacher)
     * @param curator the groups the teacher curates, by code; empty for a non-curator
     */
    public record StaffHomeDto(LocalDate date, TeacherHomeDto teacher, List<CuratedGroupHomeDto> curator) {

        public StaffHomeDto {
            curator = List.copyOf(curator);
        }
    }

    /**
     * The teacher's day.
     *
     * @param pairs    pairs the teacher teaches today (a stream of several groups in one pair is one pair)
     * @param changes  today's lessons of the teacher made or changed by a substitution (substituted, added, moved,
     *                 room changed or cancelled)
     * @param unmarked pairs of today that are over and still have a journal column without any cell
     * @param next     the pair going on now or the next one today; {@code null} when today is over or has none
     * @param lastDay  the last day before today (up to a week back) the teacher had pairs, with how full its
     *                 journal columns are; {@code null} when there was none
     */
    public record TeacherHomeDto(UUID teacherId, int pairs, int changes, int unmarked, NextPairDto next,
                                 LastDayDto lastDay) {
    }

    /**
     * @param ongoing the pair has started and not ended
     * @param groups  the codes of the groups of the pair, by code
     * @param room    the room of the first lesson of the pair, {@code null} when unknown
     */
    public record NextPairDto(int pair, LocalTime startsAt, LocalTime endsAt, boolean ongoing, String discipline,
                              List<String> groups, String room) {

        public NextPairDto {
            groups = List.copyOf(groups);
        }
    }

    /** Journal columns of the teacher's pairs of {@code date}: how many, and how many hold at least one cell. */
    public record LastDayDto(LocalDate date, int pairs, int filledPairs) {
    }

    /**
     * Today in a curated group.
     *
     * @param absentStudents     students with an absence today
     * @param absentHours        their hours today
     * @param unexcusedStudents  students with an absence today that neither an excused mark nor an excuse covers
     */
    public record CuratedGroupHomeDto(UUID groupId, String code, int absentStudents, int absentHours,
                                      int unexcusedStudents) {
    }

    /**
     * {@code GET /api/student/me/home}: the student's summary.
     *
     * @param pairs         today's pairs of the student's group and subgroups (not cancelled)
     * @param changes       today's changed lessons of the student (cancelled ones too)
     * @param unseenChanges changes the student has not seen yet
     * @param firstStartsAt start of the first pair today; {@code null} without pairs
     * @param lastEndsAt    end of the last pair today; {@code null} without pairs
     * @param absences      the semester's absences; {@code null} when no semester is active
     */
    public record StudentHomeDto(LocalDate date, boolean studyDay, int pairs, int changes, int unseenChanges,
                                 LocalTime firstStartsAt, LocalTime lastEndsAt, StudentAbsenceSummaryDto absences) {
    }

    /**
     * Absence hours of the active semester up to today against the curator thresholds (DEC-20).
     *
     * @param level the level of the unexcused hours: of the semester, or of the worst month when the rule set
     *              counts months
     */
    public record StudentAbsenceSummaryDto(LocalDate from, LocalDate to, int hours, int unexcusedHours,
                                           AbsenceLevel level, int warnHours, int criticalHours) {
    }

    /**
     * {@code GET /api/admin/journal/overview?date}: how full the college's journals are (D-08).
     *
     * @param day           the date itself
     * @param week          the seven days before the date (the date's pairs still ahead never lower it)
     * @param unmarkedTotal journal columns of the date's pairs that are over and hold no cell
     * @param unmarked      the first {@value JournalOverviewService#UNMARKED_LIMIT} of them, by pair and group
     * @param lowestGroups  up to {@value JournalOverviewService#GROUP_LIMIT} groups with the lowest fill over the week
     *                      (fully filled groups are left out)
     */
    public record JournalOverviewDto(LocalDate date, FillDto day, FillDto week, int unmarkedTotal,
                                     List<UnmarkedPairDto> unmarked, List<GroupFillDto> lowestGroups) {

        public JournalOverviewDto {
            unmarked = List.copyOf(unmarked);
            lowestGroups = List.copyOf(lowestGroups);
        }
    }

    /** Journal columns of the pairs of {@code [from, to]} and how many of them hold at least one cell. */
    public record FillDto(LocalDate from, LocalDate to, int pairs, int filledPairs) {
    }

    /**
     * A pair nobody has marked.
     *
     * @param teacher  the teacher's short name, {@code null} when unknown
     * @param subgroup 0 = the whole group
     * @param startsAt {@code null} when the bell profile has no such pair
     */
    public record UnmarkedPairDto(UUID columnId, UUID gradebookId, int pair, LocalTime startsAt, LocalTime endsAt,
                                  RefDto group, RefDto discipline, RefDto teacher, int subgroup,
                                  boolean fromChange) {
    }

    /** {@code {id, label}}: a group code, a discipline or teacher short name. */
    public record RefDto(UUID id, String label) {
    }

    public record GroupFillDto(RefDto group, int pairs, int filledPairs) {
    }
}
