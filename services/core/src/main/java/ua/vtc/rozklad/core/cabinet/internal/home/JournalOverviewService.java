package ua.vtc.rozklad.core.cabinet.internal.home;

import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.FillDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.GroupFillDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.JournalOverviewDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.RefDto;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeDtos.UnmarkedPairDto;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.calendar.PairTime;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.catalog.UkrainianOrder;
import ua.vtc.rozklad.core.journal.FillScope;
import ua.vtc.rozklad.core.journal.FillStats;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.PendingAttendance;
import ua.vtc.rozklad.core.shared.error.FieldValidationException;
import ua.vtc.rozklad.core.shared.time.TimeConfig;

/**
 * The admin «Журнали» widget (ROADMAP 3-6b, D-08): how full the college's journals are on a date and over the seven
 * days before it, and which pairs nobody has marked. A pair of today counts as unmarked only once it is over (a pair
 * in progress is still being marked); a pair of an earlier date always; a later date has none. Statements: the fill
 * of the day and of the week, the unmarked columns, the bells of the date, and the names of the groups, disciplines
 * and teachers (only when something is listed).
 */
@Service
@Transactional(readOnly = true)
public class JournalOverviewService {

    static final int UNMARKED_LIMIT = 50;
    static final int GROUP_LIMIT = 5;
    static final int WEEK_DAYS = 7;
    /** How far from today a date may be asked about. */
    static final int MAX_YEARS = 1;

    private final JournalQueries journal;
    private final CalendarQueries calendar;
    private final CatalogQueries catalog;
    private final Clock clock;

    JournalOverviewService(JournalQueries journal, CalendarQueries calendar, CatalogQueries catalog, Clock clock) {
        this.journal = journal;
        this.calendar = calendar;
        this.catalog = catalog;
        this.clock = clock;
    }

    /**
     * @param date {@code null}: today
     * @throws FieldValidationException a date more than a year away from today
     */
    public JournalOverviewDto overview(LocalDate date) {
        ZonedDateTime now = clock.instant().atZone(TimeConfig.KYIV);
        LocalDate today = now.toLocalDate();
        LocalDate day = date == null ? today : date;
        if (day.isBefore(today.minusYears(MAX_YEARS)) || day.isAfter(today.plusYears(MAX_YEARS))) {
            throw FieldValidationException.of("date", "Дата має бути не далі як за рік від сьогодні");
        }
        // тиждень — сім днів до дати: пари, що сьогодні ще попереду, не тягнуть відсоток униз
        LocalDate weekFrom = day.minusDays(WEEK_DAYS);
        LocalDate weekTo = day.minusDays(1);
        FillDto dayFill = fill(day, day, journal.fillStats(FillScope.college(), day, day));
        List<FillStats> week = journal.fillStats(FillScope.college(), weekFrom, weekTo);
        FillDto weekFill = fill(weekFrom, weekTo, week);

        List<PendingAttendance> pending = day.isAfter(today) ? List.of() : journal.pendingAttendanceOn(day);
        Map<Integer, PairTime> bells = new HashMap<>();
        if (!pending.isEmpty()) {
            for (PairTime time : calendar.bellSlots(day)) {
                bells.put(time.pair(), time);
            }
        }
        LocalTime clockTime = now.toLocalTime();
        List<PendingAttendance> over = pending.stream()
                .filter(column -> isOver(column, day, today, clockTime, bells))
                .toList();

        Map<UUID, GroupFillDto> groups = lowestGroups(week);
        Set<UUID> groupIds = new HashSet<>(groups.keySet());
        over.forEach(column -> groupIds.add(column.groupId()));
        Map<UUID, GroupRef> groupRefs = groupIds.isEmpty() ? Map.of() : catalog.groupRefs(groupIds);
        List<PendingAttendance> listed = over.stream()
                .sorted(Comparator.comparingInt(PendingAttendance::pair)
                        .thenComparing(column -> code(groupRefs, column.groupId()), UkrainianOrder.NATURAL)
                        .thenComparingInt(PendingAttendance::subgroupNumber))
                .limit(UNMARKED_LIMIT)
                .toList();
        Map<UUID, DisciplineRef> disciplines = listed.isEmpty() ? Map.of()
                : catalog.disciplineRefs(listed.stream().map(PendingAttendance::disciplineId).distinct().toList());
        List<UUID> teacherIds = listed.stream().map(PendingAttendance::teacherId).filter(Objects::nonNull)
                .distinct().toList();
        Map<UUID, TeacherRef> teachers = teacherIds.isEmpty() ? Map.of() : catalog.teacherRefs(teacherIds);

        List<UnmarkedPairDto> unmarked = new ArrayList<>();
        for (PendingAttendance column : listed) {
            PairTime time = bells.get(column.pair());
            DisciplineRef discipline = disciplines.get(column.disciplineId());
            TeacherRef teacher = column.teacherId() == null ? null : teachers.get(column.teacherId());
            unmarked.add(new UnmarkedPairDto(column.columnId(), column.gradebookId(), column.pair(),
                    time == null ? null : time.startsAt(), time == null ? null : time.endsAt(),
                    new RefDto(column.groupId(), code(groupRefs, column.groupId())),
                    new RefDto(column.disciplineId(), discipline == null ? null : discipline.shortName()),
                    teacher == null ? null : new RefDto(teacher.id(), teacher.shortName()),
                    column.subgroupNumber(), column.fromChange()));
        }
        List<GroupFillDto> lowest = groups.values().stream()
                .map(row -> new GroupFillDto(new RefDto(row.group().id(), code(groupRefs, row.group().id())),
                        row.pairs(), row.filledPairs()))
                .toList();
        return new JournalOverviewDto(day, dayFill, weekFill, over.size(), unmarked, lowest);
    }

    static boolean isOver(PendingAttendance column, LocalDate day, LocalDate today, LocalTime now,
                          Map<Integer, PairTime> bells) {
        if (day.isBefore(today)) {
            return true;
        }
        if (day.isAfter(today)) {
            return false;
        }
        PairTime time = bells.get(column.pair());
        // без дзвінка для цієї пари не знаємо, чи вона скінчилася: не тривожимо
        return time != null && !now.isBefore(time.endsAt());
    }

    /** Groups with the lowest week fill, worst first, fully filled ones left out; keyed by group, in order. */
    static Map<UUID, GroupFillDto> lowestGroups(List<FillStats> week) {
        Map<UUID, int[]> byGroup = new LinkedHashMap<>();
        for (FillStats stats : week) {
            int[] sums = byGroup.computeIfAbsent(stats.groupId(), id -> new int[2]);
            sums[0] += stats.pairs();
            sums[1] += stats.filledPairs();
        }
        Map<UUID, GroupFillDto> result = new LinkedHashMap<>();
        byGroup.entrySet().stream()
                .filter(entry -> entry.getValue()[0] > 0 && entry.getValue()[1] < entry.getValue()[0])
                .sorted(Comparator.comparingDouble((Map.Entry<UUID, int[]> entry) ->
                                (double) entry.getValue()[1] / entry.getValue()[0])
                        .thenComparing(entry -> -entry.getValue()[0])
                        .thenComparing(Map.Entry::getKey))
                .limit(GROUP_LIMIT)
                .forEach(entry -> result.put(entry.getKey(), new GroupFillDto(new RefDto(entry.getKey(), null),
                        entry.getValue()[0], entry.getValue()[1])));
        return result;
    }

    private static FillDto fill(LocalDate from, LocalDate to, List<FillStats> stats) {
        int pairs = 0;
        int filled = 0;
        for (FillStats row : stats) {
            pairs += row.pairs();
            filled += row.filledPairs();
        }
        return new FillDto(from, to, pairs, filled);
    }

    private static String code(Map<UUID, GroupRef> groups, UUID groupId) {
        GroupRef group = groups.get(groupId);
        return group == null ? "" : group.code();
    }
}
