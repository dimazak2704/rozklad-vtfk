package ua.vtc.rozklad.core.order.internal.publicview;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.springframework.test.util.ReflectionTestUtils;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.OrderRowType;
import ua.vtc.rozklad.core.order.OrderItemContent;
import ua.vtc.rozklad.core.order.internal.draft.ChangeRow;
import ua.vtc.rozklad.core.order.internal.draft.OrderRowComposer;
import ua.vtc.rozklad.core.order.internal.publicview.CorrectedPairs.Row;
import ua.vtc.rozklad.core.order.internal.publicview.PublicChangesDto.ChangeView;
import ua.vtc.rozklad.core.order.internal.publicview.PublicChangesDto.Side;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * Every chain of up to four decisions about one pair, printed as the order prints it: the page never keeps silent
 * about a pair somebody lost and never cancels one that takes place.
 */
class CorrectedPairsChainsTest {

    private static final LocalDate DAY = LocalDate.of(2026, 11, 20);
    private static final UUID GROUP = UUID.randomUUID();
    private static final String MATH = "Матем.";
    private static final String PHYSICS = "Фізика";
    private static final int LONGEST_CHAIN = 4;

    private int decisions;

    @Test
    void thePageAgreesWithThePairsThatTakePlace() {
        List<Day> days = List.of(
                new Day(List.of(taught(0, MATH, "Стахова", null)), List.of(), List.of(), "пара всієї групи"),
                new Day(List.of(taught(1, MATH, "Стахова", null), taught(2, MATH, "Овчар", null)), List.of(), List.of(),
                        "пари підгруп"),
                new Day(List.of(), List.of(), List.of(), "пари немає"));
        for (int length = 1; length <= LONGEST_CHAIN; length++) {
            days = days.stream().flatMap(day -> decisionsAbout(day).stream()).toList();
            days.forEach(CorrectedPairsChainsTest::check);
        }
        assertThat(days).hasSizeGreaterThan(1000);
    }

    private static void check(Day day) {
        List<Row> printed = printed(day);
        Set<UUID> withRow = printed.stream().map(row -> row.change().getId()).collect(Collectors.toSet());
        List<Row> shown = CorrectedPairs.lastState(printed,
                day.made().stream().map(Taught::lesson).filter(lesson -> withRow.contains(lesson.getChangeId())).toList(),
                day.now().stream().map(Taught::lesson).toList(), room -> "1");
        List<Row> cancelled = shown.stream().filter(row -> row.view().rowType() == OrderRowType.CANCELLATION).toList();

        for (int subgroup : List.of(1, 2)) {
            boolean hadPair = printed.stream().anyMatch(row -> subgroups(row).contains(subgroup));
            if (hadPair && day.now().stream().noneMatch(pair -> pair.isFor(subgroup))) {
                assertThat(cancelled).as("%s; підгрупа %d без пари", day.story(), subgroup)
                        .anyMatch(row -> subgroups(row).contains(subgroup));
            }
        }
        // «Матем./Фізика» — дві дисципліни в одному рядку: такий рядок лишається, хоч би яку з них повернули
        cancelled.stream().filter(row -> !row.view().from().discipline().contains("/")).forEach(row ->
                assertThat(subgroups(row)).as("%s; рядок «%s»", day.story(), row.view()).anyMatch(subgroup ->
                        day.now().stream().noneMatch(pair -> pair.isFor(subgroup) && pair.lesson().getChangeId() != null
                                && pair.discipline().equals(row.view().from().discipline()))));
    }

    private List<Day> decisionsAbout(Day day) {
        List<Day> next = new ArrayList<>();
        for (Taught pair : day.now()) {
            next.add(day.after("скасували " + pair, List.of(pair), List.of(), List.of(cancel(pair))));
            for (String discipline : List.of(MATH, PHYSICS)) {
                Change other = about(ChangeKind.REPLACE_DISCIPLINE, pair);
                other.setReplacement(id(discipline), id("Крисак"), id("1"));
                next.add(day.after(pair + " → " + discipline, List.of(pair),
                        List.of(taught(pair.subgroup(), discipline, "Крисак", other)),
                        List.of(printed(other, pair, discipline, "Крисак"))));
                if (pair.subgroup() == 0) {
                    Change split = about(ChangeKind.REPLACE_DISCIPLINE, pair);
                    split.setReplacement(id(discipline), id("Кренцін"), id("1"));
                    split.setSecondSubgroup(id("Колесник"), id("2"));
                    next.add(day.after("поділ " + pair + " → " + discipline, List.of(pair),
                            List.of(taught(1, discipline, "Кренцін", split), taught(2, discipline, "Колесник", split)),
                            List.of(printed(split, pair, discipline, "Кренцін/Колесник"))));
                }
            }
        }
        List<Taught> halves = day.now().stream().filter(pair -> pair.subgroup() != 0).toList();
        if (halves.size() == 2) {
            next.add(day.after("скасували обидві", halves, List.of(), halves.stream().map(this::cancel).toList()));
            Taught first = halves.getFirst();
            Taught second = halves.getLast();
            if (first.discipline().equals(second.discipline())) {
                Change merge = about(ChangeKind.MERGE_SUBGROUPS, second);
                merge.setSwapLessonId(first.lesson().getId());
                merge.setReplacement(id(first.discipline()), id(first.teacher()), id("1"));
                next.add(day.after("обʼєднали", halves, List.of(taught(0, first.discipline(), first.teacher(), merge)),
                        List.of(printed(merge, second, first.discipline(), first.teacher()))));
            }
        }
        for (String discipline : List.of(MATH, PHYSICS)) {
            List<Integer> free = Stream.of(1, 2)
                    .filter(subgroup -> day.now().stream().noneMatch(pair -> pair.isFor(subgroup))).toList();
            free.forEach(subgroup -> next.add(added(day, discipline, List.of(subgroup))));
            if (free.size() == 2) {
                next.add(added(day, discipline, free));
                next.add(added(day, discipline, List.of(0)));
            }
        }
        return next;
    }

    private Day added(Day day, String discipline, List<Integer> subgroups) {
        List<Taught> pairs = new ArrayList<>();
        List<Printed> rows = new ArrayList<>();
        for (int subgroup : subgroups) {
            Change change = change(ChangeKind.ADDITIONAL, subgroup);
            String teacher = subgroup == 2 ? "Паламарчук" : "Непийвода";
            change.setReplacement(id(discipline), id(teacher), id("1"));
            pairs.add(taught(subgroup, discipline, teacher, change));
            rows.add(printed(change, null, discipline, teacher));
        }
        return day.after("додали " + discipline + " " + subgroups, List.of(), pairs, rows);
    }

    private Printed cancel(Taught pair) {
        return printed(about(ChangeKind.CANCEL, pair), pair, null, null);
    }

    private Change about(ChangeKind kind, Taught pair) {
        Change change = change(kind, pair.subgroup());
        change.setOriginal(pair.lesson().getId(), id(pair.discipline()), id(pair.teacher()), id("1"));
        return change;
    }

    private Change change(ChangeKind kind, int subgroup) {
        Change change = new Change(kind, DAY, 2, 2, GROUP, subgroup, "admin");
        ReflectionTestUtils.setField(change, "createdAt", Instant.ofEpochSecond(++decisions));
        return change;
    }

    private static Taught taught(int subgroup, String discipline, String teacher, Change change) {
        Lesson lesson = new Lesson(UUID.randomUUID(), DAY, 2, GROUP, subgroup, id(discipline), LessonOrigin.CHANGE);
        if (change != null) {
            lesson.setChangeId(change.getId());
        }
        return new Taught(lesson, subgroup, discipline, teacher);
    }

    private static Printed printed(Change change, Taught from, String discipline, String teacher) {
        return new Printed(change, new ChangeRow(change.getId(), change.getKind(), "4КІ2", 4, change.getSubgroupNumber(),
                2, 2, from == null ? null : from.discipline(), from == null ? null : from.teacher(), "Відп.", discipline,
                teacher, "1", null, List.of()));
    }

    /** The rows of the corrected order, as {@link PublicChanges} hands them over. */
    private static List<Row> printed(Day day) {
        Map<UUID, Change> changes = day.rows().stream().map(Printed::change)
                .collect(Collectors.toMap(Change::getId, Function.identity()));
        return OrderRowComposer.compose(day.rows().stream().map(Printed::row).toList()).changes().stream()
                .map(item -> new Row("4КІ2", changes.get(item.changeId()), view(item, changes.get(item.changeId()))))
                .toList();
    }

    private static ChangeView view(OrderItemContent item, Change change) {
        boolean oneSubgroup = Stream.of(item.fromTeacher(), item.toTeacher())
                .anyMatch(teacher -> teacher != null && teacher.endsWith("(п.)"));
        return new ChangeView(item.pairLabel(), item.rowType(), new Side(item.fromDiscipline(), item.fromTeacher()),
                item.reasonText(), new Side(item.toDiscipline(), item.toTeacher()), item.roomText(),
                oneSubgroup ? change.getSubgroupNumber() + " підгрупа" : null, 60, null);
    }

    private static Set<Integer> subgroups(Row row) {
        int subgroup = row.change().getSubgroupNumber();
        return subgroup == 0 || row.view().subgroupNote() == null ? Set.of(1, 2) : Set.of(subgroup);
    }

    private static UUID id(String name) {
        return UUID.nameUUIDFromBytes(name.getBytes());
    }

    private record Taught(Lesson lesson, int subgroup, String discipline, String teacher) {

        boolean isFor(int cohort) {
            return subgroup == 0 || subgroup == cohort;
        }

        @Override
        public String toString() {
            return discipline + " " + teacher + (subgroup == 0 ? "" : " (" + subgroup + " підгрупа)");
        }
    }

    private record Printed(Change change, ChangeRow row) {
    }

    /** {@code now}: the pairs that take place, {@code made}: all the changes ever created. */
    private record Day(List<Taught> now, List<Taught> made, List<Printed> rows, String story) {

        Day after(String decision, List<Taught> taken, List<Taught> placed, List<Printed> printed) {
            List<Taught> left = Stream.concat(now.stream().filter(pair -> !taken.contains(pair)), placed.stream()).toList();
            return new Day(left, Stream.concat(made.stream(), placed.stream()).toList(),
                    Stream.concat(rows.stream(), printed.stream()).toList(), story + "; " + decision);
        }
    }
}
