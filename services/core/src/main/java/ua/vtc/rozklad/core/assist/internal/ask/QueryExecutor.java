package ua.vtc.rozklad.core.assist.internal.ask;

import java.math.BigDecimal;
import java.math.RoundingMode;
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
import java.util.function.Predicate;
import org.springframework.stereotype.Component;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.Column;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.DisciplineCell;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.GroupCell;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.Notice;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.Row;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.StudentCell;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupInfo;
import ua.vtc.rozklad.core.contingent.ContingentQueries;
import ua.vtc.rozklad.core.contingent.GroupMember;
import ua.vtc.rozklad.core.contingent.StudentRef;
import ua.vtc.rozklad.core.journal.GradeAggregate;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.JournalGradeScales;
import ua.vtc.rozklad.core.journal.JournalQueries;
import ua.vtc.rozklad.core.journal.RatingConversion;
import ua.vtc.rozklad.core.journal.StudentAbsence;

/**
 * Runs a validated, authorized {@link QueryDsl} over the public read APIs only: the group's members (one statement),
 * the journal's absences (at most three) or grade aggregates (one, plus the college's conversion table when scales
 * are mixed) and the discipline names (one) — at most five statements whatever the size of the group. Rows of
 * disciplines the caller does not read are dropped before anything is summed.
 */
@Component
class QueryExecutor {

    static final String SCALES_CONVERTED = "SCALES_CONVERTED";

    private final JournalQueries journal;
    private final JournalGradeScales scales;
    private final ContingentQueries contingent;
    private final CatalogQueries catalog;

    QueryExecutor(JournalQueries journal, JournalGradeScales scales, ContingentQueries contingent,
                  CatalogQueries catalog) {
        this.journal = journal;
        this.scales = scales;
        this.contingent = contingent;
        this.catalog = catalog;
    }

    /** What a run produced; {@code student} is the named student's ref, when the query names one. */
    record Outcome(List<Column> columns, List<Row> rows, int total, boolean truncated, List<Notice> notices,
                   StudentRef student, DisciplineRef discipline) {
    }

    /**
     * @param readable which disciplines of the group the caller reads (checked again here: defence in depth)
     * @throws org.springframework.web.ErrorResponseException 404 when the named student was not in the group
     */
    Outcome execute(QueryDsl dsl, GroupInfo group, UUID semesterId, Predicate<UUID> readable) {
        UUID groupId = group.id();
        QueryDsl.Period period = dsl.period();
        Map<UUID, StudentRef> members = new LinkedHashMap<>();
        for (GroupMember member : contingent.members(groupId, period.from(), period.to())) {
            members.putIfAbsent(member.student().id(), member.student());
        }
        UUID studentId = dsl.scope().studentId();
        if (studentId != null && !members.containsKey(studentId)) {
            throw AskProblems.studentNotFound();
        }
        UUID disciplineId = dsl.scope().disciplineId();
        Predicate<UUID> discipline = disciplineId == null ? readable
                : id -> id.equals(disciplineId) && readable.test(id);
        Predicate<UUID> student = studentId == null ? members::containsKey : studentId::equals;

        Map<Key, Acc> sums = new LinkedHashMap<>();
        List<Notice> notices = new ArrayList<>();
        QueryGroupBy groupBy = dsl.groupBy();
        if (groupBy == QueryGroupBy.STUDENT) {
            // кожен студент групи — рядок, навіть з нулем: «у кого найменше пропусків» має бачити нулі
            members.keySet().stream().filter(student).forEach(id -> sums.put(new Key(id, null), new Acc()));
        } else if (groupBy == QueryGroupBy.GROUP) {
            sums.put(new Key(null, null), new Acc());
        }
        if (dsl.metric().kind() == QueryMetric.Kind.ABSENCE) {
            for (StudentAbsence absence : journal.absenceHours(groupId, period.from(), period.to())) {
                if (!discipline.test(absence.disciplineId()) || !student.test(absence.studentId())) {
                    continue;
                }
                Acc acc = sums.computeIfAbsent(key(groupBy, absence.studentId(), absence.disciplineId()),
                        k -> new Acc());
                acc.hours += absence.hours();
                acc.excused += absence.excused() ? absence.hours() : 0;
            }
        } else {
            for (GradeAggregate aggregate : journal.gradeAggregates(groupId, semesterId)) {
                if (!discipline.test(aggregate.disciplineId()) || !student.test(aggregate.studentId())) {
                    continue;
                }
                Acc acc = sums.computeIfAbsent(key(groupBy, aggregate.studentId(), aggregate.disciplineId()),
                        k -> new Acc());
                acc.graded += aggregate.gradedCount();
                acc.twos += aggregate.twos();
                acc.notCertified += aggregate.notCertified();
                if (aggregate.average() != null) {
                    acc.averages.add(new Scaled(aggregate.average(), aggregate.scale()));
                }
            }
        }

        RatingConversion conversion = null;
        if (dsl.metric() == QueryMetric.AVERAGE_GRADE) {
            boolean mixedInRow = sums.values().stream()
                    .anyMatch(acc -> acc.averages.stream().map(Scaled::scale).distinct().count() > 1);
            if (mixedInRow) {
                conversion = scales.ratingConversion();
                notices.add(new Notice(SCALES_CONVERTED, "Журнали мають різні шкали: середні переведено в "
                        + "п'ятибальну за таблицею коледжу."));
            }
        }

        Map<UUID, Integer> rosterIndex = new HashMap<>();
        int index = 0;
        for (UUID id : members.keySet()) {
            rosterIndex.put(id, index++);
        }
        List<Computed> computed = new ArrayList<>();
        for (Map.Entry<Key, Acc> entry : sums.entrySet()) {
            Computed row = compute(dsl.metric(), entry.getKey(), entry.getValue(), conversion);
            if (row == null) {
                continue;
            }
            if (dsl.comparator() != null && !dsl.comparator().test(row.value(), dsl.threshold())) {
                continue;
            }
            computed.add(row);
        }
        Set<UUID> disciplineIds = new HashSet<>();
        computed.forEach(row -> {
            if (row.key().disciplineId() != null) {
                disciplineIds.add(row.key().disciplineId());
            }
        });
        if (disciplineId != null) {
            disciplineIds.add(disciplineId);
        }
        Map<UUID, DisciplineRef> disciplines = disciplineIds.isEmpty() ? Map.of()
                : catalog.disciplineRefs(disciplineIds);
        Comparator<Computed> byValue = Comparator.comparing(Computed::value);
        if (dsl.order() == QueryOrder.DESC) {
            byValue = byValue.reversed();
        }
        // рівні значення — у порядку списку групи, далі за назвою дисципліни
        computed.sort(byValue
                .thenComparing(row -> row.key().studentId() == null ? -1
                        : rosterIndex.getOrDefault(row.key().studentId(), Integer.MAX_VALUE))
                .thenComparing(row -> disciplineName(disciplines, row.key().disciplineId())));
        int total = computed.size();
        List<Computed> kept = computed.subList(0, Math.min(total, dsl.limit()));

        List<Row> rows = new ArrayList<>(kept.size());
        for (Computed row : kept) {
            StudentRef ref = row.key().studentId() == null ? null : members.get(row.key().studentId());
            DisciplineRef ref2 = row.key().disciplineId() == null ? null : disciplines.get(row.key().disciplineId());
            rows.add(new Row(ref == null ? null : new StudentCell(ref.id(), ref.lastName() + " " + ref.firstName()),
                    ref2 == null ? null : new DisciplineCell(ref2.id(), ref2.shortName(), ref2.name()),
                    groupBy == QueryGroupBy.GROUP ? new GroupCell(group.id(), group.code()) : null,
                    row.value(), row.secondary(), row.scale()));
        }
        return new Outcome(columns(dsl), rows, total, total > rows.size(), notices,
                studentId == null ? null : members.get(studentId),
                disciplineId == null ? null : disciplines.get(disciplineId));
    }

    static List<Column> columns(QueryDsl dsl) {
        List<Column> columns = new ArrayList<>();
        switch (dsl.groupBy()) {
            case STUDENT -> columns.add(new Column("student", "Студент"));
            case DISCIPLINE -> columns.add(new Column("discipline", "Дисципліна"));
            case STUDENT_DISCIPLINE -> {
                columns.add(new Column("student", "Студент"));
                columns.add(new Column("discipline", "Дисципліна"));
            }
            case GROUP -> columns.add(new Column("group", "Група"));
        }
        columns.add(new Column("value", dsl.metric().label()));
        columns.add(new Column("secondary", dsl.metric().secondaryLabel()));
        return columns;
    }

    private static Computed compute(QueryMetric metric, Key key, Acc acc, RatingConversion conversion) {
        return switch (metric) {
            case ABSENCE_HOURS -> new Computed(key, BigDecimal.valueOf(acc.hours), BigDecimal.valueOf(acc.excused),
                    null);
            case UNEXCUSED_HOURS -> new Computed(key, BigDecimal.valueOf(acc.hours - acc.excused),
                    BigDecimal.valueOf(acc.hours), null);
            case UNSATISFACTORY_COUNT -> new Computed(key, BigDecimal.valueOf(acc.twos), BigDecimal.valueOf(acc.graded),
                    null);
            case NOT_CERTIFIED_COUNT -> new Computed(key, BigDecimal.valueOf(acc.notCertified),
                    BigDecimal.valueOf(acc.graded), null);
            case AVERAGE_GRADE -> average(key, acc, conversion);
        };
    }

    /** The mean of the per-gradebook averages; converted to five points when this row mixes scales. */
    private static Computed average(Key key, Acc acc, RatingConversion conversion) {
        if (acc.averages.isEmpty()) {
            return null;
        }
        boolean mixed = acc.averages.stream().map(Scaled::scale).distinct().count() > 1;
        BigDecimal sum = BigDecimal.ZERO;
        for (Scaled scaled : acc.averages) {
            sum = sum.add(mixed ? Objects.requireNonNull(conversion).toFivePoint(scaled.scale(), scaled.value())
                    : scaled.value());
        }
        BigDecimal mean = sum.divide(BigDecimal.valueOf(acc.averages.size()), 2, RoundingMode.HALF_UP);
        return new Computed(key, mean, BigDecimal.valueOf(acc.graded),
                mixed ? GradeScale.FIVE : acc.averages.getFirst().scale());
    }

    private static Key key(QueryGroupBy groupBy, UUID studentId, UUID disciplineId) {
        return switch (groupBy) {
            case STUDENT -> new Key(studentId, null);
            case DISCIPLINE -> new Key(null, disciplineId);
            case STUDENT_DISCIPLINE -> new Key(studentId, disciplineId);
            case GROUP -> new Key(null, null);
        };
    }

    private static String disciplineName(Map<UUID, DisciplineRef> disciplines, UUID id) {
        DisciplineRef ref = id == null ? null : disciplines.get(id);
        return ref == null ? "" : ref.name();
    }

    private record Key(UUID studentId, UUID disciplineId) {
    }

    private record Scaled(BigDecimal value, GradeScale scale) {
    }

    private record Computed(Key key, BigDecimal value, BigDecimal secondary, GradeScale scale) {
    }

    /** Running sums of one row. */
    private static final class Acc {
        private long hours;
        private long excused;
        private long graded;
        private long twos;
        private long notCertified;
        private final List<Scaled> averages = new ArrayList<>();
    }
}
