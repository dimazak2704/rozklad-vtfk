package ua.vtc.rozklad.core.assist.internal.ask;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Collection;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.assist.internal.ask.AskDtos.Row;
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
 * Sums, zeros, thresholds, order, limits and the access filter of the executor over mocked read APIs. Three students
 * in roster order (Андрієнко, Бойко, Василенко, generated names), three disciplines; the caller reads two of them.
 */
class QueryExecutorTest {

    private static final LocalDate OCT_1 = LocalDate.of(2026, 10, 1);
    private static final LocalDate OCT_31 = LocalDate.of(2026, 10, 31);
    private static final UUID SEMESTER = UUID.randomUUID();
    private static final GroupInfo GROUP = new GroupInfo(UUID.randomUUID(), "4КІ1", 4, UUID.randomUUID(), 1, 25, 1,
            null, null, true, List.of());
    private static final StudentRef ANNA = new StudentRef(UUID.randomUUID(), "Андрієнко", "Анна", null);
    private static final StudentRef BOHDAN = new StudentRef(UUID.randomUUID(), "Бойко", "Богдан", null);
    private static final StudentRef VIRA = new StudentRef(UUID.randomUUID(), "Василенко", "Віра", null);
    private static final DisciplineRef DB = new DisciplineRef(UUID.randomUUID(), "БД", "Бази даних", null);
    private static final DisciplineRef STP = new DisciplineRef(UUID.randomUUID(), "СТП", "Сучасні технології", null);
    private static final DisciplineRef HIDDEN = new DisciplineRef(UUID.randomUUID(), "ФВ", "Фізичне виховання", null);

    private final JournalQueries journal = mock(JournalQueries.class);
    private final JournalGradeScales scales = mock(JournalGradeScales.class);
    private final ContingentQueries contingent = mock(ContingentQueries.class);
    private final CatalogQueries catalog = mock(CatalogQueries.class);
    private final QueryExecutor executor = new QueryExecutor(journal, scales, contingent, catalog);

    @BeforeEach
    void data() {
        given(contingent.members(GROUP.id(), OCT_1, OCT_31)).willReturn(List.of(
                new GroupMember(ANNA, LocalDate.of(2026, 9, 1), null),
                new GroupMember(BOHDAN, LocalDate.of(2026, 9, 1), null),
                new GroupMember(VIRA, LocalDate.of(2026, 9, 1), null)));
        given(journal.absenceHours(GROUP.id(), OCT_1, OCT_31)).willReturn(List.of(
                new StudentAbsence(ANNA.id(), LocalDate.of(2026, 10, 5), 1, DB.id(), 2, false),
                new StudentAbsence(ANNA.id(), LocalDate.of(2026, 10, 6), 2, STP.id(), 2, true),
                new StudentAbsence(BOHDAN.id(), LocalDate.of(2026, 10, 5), 1, DB.id(), 2, false),
                new StudentAbsence(BOHDAN.id(), LocalDate.of(2026, 10, 7), 1, DB.id(), 2, false),
                new StudentAbsence(VIRA.id(), LocalDate.of(2026, 10, 8), 3, HIDDEN.id(), 6, false)));
        given(catalog.disciplineRefs(any())).willAnswer(invocation -> {
            Collection<UUID> ids = invocation.getArgument(0);
            return List.of(DB, STP, HIDDEN).stream().filter(ref -> ids.contains(ref.id()))
                    .collect(Collectors.toMap(DisciplineRef::id, Function.identity()));
        });
    }

    private static QueryDsl dsl(QueryMetric metric, QueryGroupBy groupBy, QueryComparator comparator, String threshold,
                                QueryOrder order, int limit, UUID disciplineId, UUID studentId) {
        return new QueryDsl(metric, new QueryDsl.Scope(GROUP.id(), disciplineId, studentId),
                new QueryDsl.Period(OCT_1, OCT_31), comparator, threshold == null ? null : new BigDecimal(threshold),
                groupBy, order, limit);
    }

    private QueryExecutor.Outcome run(QueryDsl dsl) {
        return executor.execute(dsl, GROUP, SEMESTER, id -> id.equals(DB.id()) || id.equals(STP.id()));
    }

    private static List<String> names(List<Row> rows) {
        return rows.stream().map(row -> row.student().name() + "=" + row.value().toPlainString()).toList();
    }

    @Test
    void hoursPerStudentIncludeZerosAndSkipUnreadableDisciplines() {
        QueryExecutor.Outcome outcome = run(dsl(QueryMetric.ABSENCE_HOURS, QueryGroupBy.STUDENT, null, null,
                QueryOrder.DESC, 100, null, null));

        assertThat(names(outcome.rows())).containsExactly("Андрієнко Анна=4", "Бойко Богдан=4", "Василенко Віра=0");
        assertThat(outcome.rows().getFirst().secondary()).isEqualByComparingTo("2");
        assertThat(outcome.columns()).extracting(AskDtos.Column::key).containsExactly("student", "value", "secondary");
        assertThat(outcome.total()).isEqualTo(3);
        assertThat(outcome.truncated()).isFalse();
    }

    @Test
    void unexcusedHoursThresholdOrderAndLimit() {
        QueryExecutor.Outcome outcome = run(dsl(QueryMetric.UNEXCUSED_HOURS, QueryGroupBy.STUDENT,
                QueryComparator.GT, "0", QueryOrder.ASC, 1, null, null));

        assertThat(names(outcome.rows())).containsExactly("Андрієнко Анна=2");
        assertThat(outcome.total()).isEqualTo(2);
        assertThat(outcome.truncated()).isTrue();
    }

    @Test
    void byDisciplineAndByStudentAndDiscipline() {
        QueryExecutor.Outcome byDiscipline = run(dsl(QueryMetric.ABSENCE_HOURS, QueryGroupBy.DISCIPLINE, null, null,
                QueryOrder.DESC, 100, null, null));
        assertThat(byDiscipline.rows()).extracting(row -> row.discipline().shortName() + "=" + row.value())
                .containsExactly("БД=6", "СТП=2");
        assertThat(byDiscipline.rows()).allSatisfy(row -> assertThat(row.student()).isNull());

        QueryExecutor.Outcome oneStudent = run(dsl(QueryMetric.ABSENCE_HOURS, QueryGroupBy.STUDENT_DISCIPLINE, null,
                null, QueryOrder.DESC, 100, null, ANNA.id()));
        assertThat(oneStudent.rows()).extracting(row -> row.discipline().shortName() + "=" + row.value())
                .containsExactly("БД=2", "СТП=2");
        assertThat(oneStudent.student()).isEqualTo(ANNA);
    }

    @Test
    void theWholeGroupInOneRow() {
        QueryExecutor.Outcome outcome = run(dsl(QueryMetric.ABSENCE_HOURS, QueryGroupBy.GROUP, null, null,
                QueryOrder.DESC, 100, null, null));
        assertThat(outcome.rows()).singleElement().satisfies(row -> {
            assertThat(row.group().code()).isEqualTo("4КІ1");
            assertThat(row.value()).isEqualByComparingTo("8");
        });
    }

    @Test
    void aNamedDisciplineTheCallerDoesNotReadGivesNothing() {
        QueryExecutor.Outcome outcome = run(dsl(QueryMetric.ABSENCE_HOURS, QueryGroupBy.STUDENT, QueryComparator.GT,
                "0", QueryOrder.DESC, 100, HIDDEN.id(), null));
        assertThat(outcome.rows()).isEmpty();
    }

    @Test
    void aStudentOutsideTheGroupIs404() {
        assertThatThrownBy(() -> run(dsl(QueryMetric.ABSENCE_HOURS, QueryGroupBy.DISCIPLINE, null, null,
                QueryOrder.DESC, 100, null, UUID.randomUUID())))
                .isInstanceOfSatisfying(ErrorResponseException.class, e -> {
                    assertThat(e.getStatusCode().value()).isEqualTo(404);
                    assertThat(e.getBody().getProperties()).containsEntry("code", AskProblems.STUDENT_NOT_FOUND);
                });
    }

    @Test
    void averagesInOneScaleNeedNoConversion() {
        given(journal.gradeAggregates(GROUP.id(), SEMESTER)).willReturn(List.of(
                aggregate(ANNA, DB, "4.50", 4, 0, 0, GradeScale.FIVE),
                aggregate(ANNA, STP, "3.50", 2, 1, 1, GradeScale.FIVE),
                aggregate(BOHDAN, DB, "2.00", 3, 3, 0, GradeScale.FIVE),
                aggregate(VIRA, HIDDEN, "5.00", 5, 0, 0, GradeScale.FIVE)));

        QueryExecutor.Outcome averages = run(dsl(QueryMetric.AVERAGE_GRADE, QueryGroupBy.STUDENT, QueryComparator.LT,
                "4.5", QueryOrder.ASC, 100, null, null));
        assertThat(names(averages.rows())).containsExactly("Бойко Богдан=2.00", "Андрієнко Анна=4.00");
        assertThat(averages.rows()).allSatisfy(row -> assertThat(row.scale()).isEqualTo(GradeScale.FIVE));
        assertThat(averages.notices()).isEmpty();
        verify(scales, never()).ratingConversion();

        QueryExecutor.Outcome twos = run(dsl(QueryMetric.UNSATISFACTORY_COUNT, QueryGroupBy.STUDENT,
                QueryComparator.GTE, "1", QueryOrder.DESC, 100, null, null));
        assertThat(names(twos.rows())).containsExactly("Бойко Богдан=3", "Андрієнко Анна=1");
        QueryExecutor.Outcome notCertified = run(dsl(QueryMetric.NOT_CERTIFIED_COUNT, QueryGroupBy.STUDENT,
                null, null, QueryOrder.DESC, 100, null, null));
        assertThat(names(notCertified.rows())).containsExactly("Андрієнко Анна=1", "Бойко Богдан=0",
                "Василенко Віра=0");
    }

    @Test
    void mixedScalesInARowAreConvertedByTheCollegeTable() {
        given(scales.ratingConversion()).willReturn(RatingConversion.DEFAULT);
        given(journal.gradeAggregates(GROUP.id(), SEMESTER)).willReturn(List.of(
                aggregate(ANNA, DB, "10.00", 4, 0, 0, GradeScale.TWELVE),
                aggregate(ANNA, STP, "3.00", 2, 0, 0, GradeScale.FIVE)));

        QueryExecutor.Outcome outcome = run(dsl(QueryMetric.AVERAGE_GRADE, QueryGroupBy.STUDENT, null, null,
                QueryOrder.DESC, 100, null, null));

        // 10 з 12 → 5 балів; (5 + 3) / 2 = 4
        assertThat(names(outcome.rows())).containsExactly("Андрієнко Анна=4.00");
        assertThat(outcome.rows().getFirst().scale()).isEqualTo(GradeScale.FIVE);
        assertThat(outcome.notices()).extracting(AskDtos.Notice::code).containsExactly(QueryExecutor.SCALES_CONVERTED);

        QueryExecutor.Outcome perDiscipline = run(dsl(QueryMetric.AVERAGE_GRADE, QueryGroupBy.STUDENT_DISCIPLINE,
                null, null, QueryOrder.DESC, 100, null, null));
        assertThat(perDiscipline.rows()).extracting(row -> row.value().toPlainString() + " " + row.scale())
                .containsExactly("10.00 TWELVE", "3.00 FIVE");
    }

    private static GradeAggregate aggregate(StudentRef student, DisciplineRef discipline, String average, int graded,
                                            int twos, int notCertified, GradeScale scale) {
        return new GradeAggregate(student.id(), UUID.nameUUIDFromBytes(discipline.id().toString().getBytes()),
                discipline.id(), new BigDecimal(average), graded, null, twos, notCertified, scale);
    }
}
