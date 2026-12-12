package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;

import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import java.math.BigDecimal;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.journal.JournalColumn.LessonLink;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * {@link JournalQueries} on PostgreSQL: the rules of absences (only ACTIVE pairs, «в» is not one, inside the
 * membership, subgroup pairs, a pair counted once), averages, who sees and reads a gradebook, pending pairs and the
 * fill rate, and the statement budget of every call on a big journal (30 students × 15 gradebooks × 200 pairs).
 */
@CoreIntegrationTest
class JournalQueriesIT {

    /** One native query; the absences may read the hours of a pair once more. */
    private static final long BUDGET = 3;
    private static final UUID ABSENT = UUID.fromString("b1000000-0000-4000-8000-000000000001");
    private static final UUID LATE = UUID.fromString("b1000000-0000-4000-8000-000000000002");
    private static final UUID NOT_CERTIFIED = GradeAverages.NOT_CERTIFIED_MARK;
    private static final LocalDate OCT_1 = LocalDate.of(2026, 10, 1);
    private static final LocalDate OCT_10 = LocalDate.of(2026, 10, 10);
    private static final LocalDate OCT_20 = LocalDate.of(2026, 10, 20);
    private static final LocalDate OCT_31 = LocalDate.of(2026, 10, 31);

    @Autowired
    private JournalQueries queries;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private EntityManagerFactory entityManagerFactory;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    private JournalFixture fixture;

    @BeforeEach
    void journal() {
        clock.stopAt(JournalFixture.NOW);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void absencesCountOnlyActivePairsInsideTheMembershipOncePerPair() {
        List<UUID> students = fixture.students(3, fixture.semester.getStartsOn());
        UUID leaver = students.get(0);
        UUID stayer = students.get(1);
        UUID quiet = students.get(2);
        endMembership(leaver, LocalDate.of(2026, 10, 15));
        UUID oneHour = mark("нг", 1);

        JournalColumn early = fixture.lesson(OCT_10, 1, 0, fixture.owner, null);
        JournalColumn late = fixture.lesson(OCT_20, 1, 0, fixture.owner, null);
        JournalColumn orphaned = fixture.lesson(OCT_10, 2, 0, fixture.owner, null);
        JournalColumn hidden = fixture.lesson(OCT_10, 3, 0, fixture.owner, null);
        JournalColumn subgroup = fixture.lesson(OCT_10, 4, 2, fixture.owner, null);
        state(orphaned, ColumnState.ORPHANED);
        state(hidden, ColumnState.HIDDEN);
        // the same pair in a second gradebook (a stream / a merged pair): counted once, with the most hours
        Discipline other = fixture.schedule.discipline("ОКМ", "Основи комп'ютерного моделювання");
        UUID otherBook = fixture.gradebook(other);
        UUID sameSlot = lesson(otherBook, OCT_10, 1, 0, fixture.owner, null);

        cell(early.getId(), leaver, null, ABSENT);
        cell(late.getId(), leaver, null, ABSENT);          // after the student left: not counted
        cell(early.getId(), stayer, null, LATE);           // «в» is not an absence
        cell(late.getId(), stayer, 4, oneHour);            // a teacher's mark with its own hours
        cell(orphaned.getId(), stayer, null, ABSENT);      // the pair is gone
        cell(hidden.getId(), stayer, null, ABSENT);        // hidden: not an ACTIVE pair
        cell(subgroup.getId(), stayer, null, ABSENT);      // a subgroup pair counts
        cell(early.getId(), quiet, null, oneHour);
        cell(sameSlot, quiet, null, ABSENT);

        List<StudentAbsence> absences = queries.absenceHours(fixture.group.getId(), OCT_1, OCT_31);

        assertThat(absences).extracting(StudentAbsence::studentId, StudentAbsence::date, StudentAbsence::pair,
                        StudentAbsence::hours, StudentAbsence::excused)
                .containsExactlyInAnyOrder(
                        tuple(leaver, OCT_10, 1, 2, false),
                        tuple(quiet, OCT_10, 1, 2, false),
                        tuple(stayer, OCT_10, 4, 2, false),
                        tuple(stayer, OCT_20, 1, 1, false));
        assertThat(absences).filteredOn(a -> a.studentId().equals(quiet)).singleElement()
                .extracting(StudentAbsence::disciplineId).isEqualTo(other.getId());
        assertThat(absences).extracting(StudentAbsence::date).isSorted();
        assertThat(queries.absenceHours(fixture.group.getId(), OCT_20, OCT_31)).singleElement()
                .extracting(StudentAbsence::studentId).isEqualTo(stayer);
        assertThat(queries.studentAbsences(stayer, OCT_1, OCT_31)).extracting(StudentAbsence::pair)
                .containsExactly(4, 1);
        assertThat(queries.studentAbsences(UUID.randomUUID(), OCT_1, OCT_31)).isEmpty();
    }

    @Test
    void aStudentsAbsencesFollowThemAcrossGroups() {
        UUID student = fixture.students(1, fixture.semester.getStartsOn()).getFirst();
        endMembership(student, LocalDate.of(2026, 10, 15));
        StudentGroup next = fixture.schedule.group("4КІ2", 4);
        jdbc.update("""
                INSERT INTO student_membership (id, student_id, group_id, valid_from, reason, created_at, updated_at,
                                                version)
                VALUES (?, ?, ?, ?, 'TRANSFER', now(), now(), 0)""", Ids.newId(), student, next.getId(),
                LocalDate.of(2026, 10, 16));
        UUID nextBook = transaction.execute(status -> {
            Gradebook gradebook = new Gradebook(fixture.semester.getId(), next.getId(), fixture.stp.getId());
            entityManager.persist(gradebook);
            return gradebook.getId();
        });
        cell(fixture.lesson(OCT_10, 1, 0, fixture.owner, null).getId(), student, null, ABSENT);
        cell(lesson(nextBook, OCT_20, 2, 0, fixture.owner, null), student, null, ABSENT);

        assertThat(queries.studentAbsences(student, OCT_1, OCT_31))
                .extracting(StudentAbsence::date, StudentAbsence::pair)
                .containsExactly(tuple(OCT_10, 1), tuple(OCT_20, 2));
        assertThat(queries.absenceHours(fixture.group.getId(), OCT_1, OCT_31)).extracting(StudentAbsence::date)
                .containsExactly(OCT_10);
        assertThat(queries.absenceHours(next.getId(), OCT_1, OCT_31)).extracting(StudentAbsence::date)
                .containsExactly(OCT_20);
    }

    @Test
    void anUpsideDownRangeIsRefused() {
        assertThatThrownBy(() -> queries.absenceHours(fixture.group.getId(), OCT_31, OCT_1))
                .isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> queries.fillStats(FillScope.college(), OCT_31, OCT_1))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @Test
    void gradeAggregatesFollowTheAverageRules() {
        List<UUID> students = fixture.students(3, fixture.semester.getStartsOn());
        JournalColumn first = fixture.lesson(OCT_10, 1, 0, fixture.owner, null);
        JournalColumn second = fixture.lesson(OCT_20, 1, 0, fixture.owner, null);
        JournalColumn hidden = fixture.lesson(OCT_20, 2, 0, fixture.owner, null);
        state(hidden, ColumnState.HIDDEN);
        UUID notCounted = custom(ColumnKind.CONTROL, OCT_31, false);
        UUID module = custom(ColumnKind.MODULE, OCT_31, true);

        cell(first.getId(), students.get(0), 5, LATE);
        cell(second.getId(), students.get(0), 2, null);
        cell(hidden.getId(), students.get(0), 1, null);
        cell(notCounted, students.get(0), 1, null);
        cell(module, students.get(0), 4, null);
        cell(first.getId(), students.get(1), null, NOT_CERTIFIED);
        cell(second.getId(), students.get(1), 4, null);
        // 3 is unsatisfactory on the gradebook's 12-point scale (it would not be on 5 points)
        cell(module, students.get(1), 3, null);
        cell(first.getId(), students.get(2), null, ABSENT);

        List<GradeAggregate> aggregates = queries.gradeAggregates(fixture.group.getId(), fixture.semester.getId());

        assertThat(aggregates).extracting(GradeAggregate::studentId, GradeAggregate::average,
                        GradeAggregate::gradedCount, GradeAggregate::twos, GradeAggregate::notCertified)
                .containsExactlyInAnyOrder(
                        tuple(students.get(0), new BigDecimal("3.67"), 3, 1, 0),
                        tuple(students.get(1), new BigDecimal("2.33"), 3, 1, 1),
                        tuple(students.get(2), null, 0, 0, 0));
        assertThat(aggregates).allSatisfy(aggregate -> {
            assertThat(aggregate.gradebookId()).isEqualTo(fixture.gradebookId);
            assertThat(aggregate.disciplineId()).isEqualTo(fixture.stp.getId());
            assertThat(aggregate.lastControlPeriod()).isNull();
            assertThat(aggregate.scale()).isEqualTo(GradeScale.TWELVE);
        });
        assertThat(queries.gradeAggregates(fixture.group.getId(), UUID.randomUUID())).isEmpty();
    }

    @Test
    void theGroupsOtherTeachersReadItOnlyWhileTeachersSeeGroupJournals() {
        Discipline other = fixture.schedule.discipline("ОКМ", "Основи комп'ютерного моделювання");
        lesson(fixture.gradebook(other), OCT_10, 1, 0, fixture.stranger, null);
        try {
            jdbc.update("UPDATE journal_setting SET teachers_see_group_journals = true");
            assertThat(queries.readersOf(fixture.gradebookId)).contains(JournalFixture.STRANGER_ACCOUNT);
            jdbc.update("UPDATE journal_setting SET teachers_see_group_journals = false");
            assertThat(queries.readersOf(fixture.gradebookId)).doesNotContain(JournalFixture.STRANGER_ACCOUNT);
        } finally {
            jdbc.update("UPDATE journal_setting SET teachers_see_group_journals = true");
        }
    }

    @Test
    void gradebooksOfAGroupAndWhatATeacherSees() {
        Discipline other = fixture.schedule.discipline("ОКМ", "Основи комп'ютерного моделювання");
        UUID otherBook = fixture.gradebook(other);
        // the scheduled teacher owns the other gradebook through its pair, the substitute has a fresh and an old pair
        lesson(otherBook, OCT_10, 1, 0, fixture.scheduled, null);
        fixture.lesson(LocalDate.of(2026, 11, 19), 2, 0, fixture.substitute, UUID.randomUUID());
        lesson(otherBook, LocalDate.of(2026, 11, 2), 2, 0, fixture.substitute, UUID.randomUUID());
        UUID semesterId = fixture.semester.getId();

        assertThat(queries.gradebooksOfGroup(fixture.group.getId(), semesterId)).extracting(GradebookRef::id)
                .containsExactlyInAnyOrder(fixture.gradebookId, otherBook);
        assertThat(queries.gradebooksOfGroup(fixture.group.getId(), semesterId))
                .extracting(GradebookRef::gradeScale).containsOnly(GradeScale.TWELVE);
        assertThat(queries.gradebooksOfGroup(fixture.group.getId(), UUID.randomUUID())).isEmpty();

        assertThat(queries.gradebooksVisibleTo(fixture.owner.getId(), semesterId))
                .extracting(v -> v.gradebook().id(), VisibleGradebook::role)
                .containsExactly(tuple(fixture.gradebookId, GradebookRole.OWNER));
        assertThat(queries.gradebooksVisibleTo(fixture.scheduled.getId(), semesterId))
                .extracting(v -> v.gradebook().id(), VisibleGradebook::role)
                .containsExactly(tuple(otherBook, GradebookRole.OWNER));
        assertThat(queries.gradebooksVisibleTo(fixture.substitute.getId(), semesterId))
                .extracting(v -> v.gradebook().id(), VisibleGradebook::role)
                .containsExactly(tuple(fixture.gradebookId, GradebookRole.SUBSTITUTE));
        assertThat(queries.gradebooksVisibleTo(fixture.curator.getId(), semesterId))
                .extracting(VisibleGradebook::role).containsOnly(GradebookRole.CURATOR).hasSize(2);
        assertThat(queries.gradebooksVisibleTo(fixture.stranger.getId(), semesterId)).isEmpty();
    }

    @Test
    void readersAreOwnersFreshSubstitutesAndTheCurator() {
        fixture.lesson(OCT_10, 1, 0, fixture.scheduled, null);
        fixture.lesson(LocalDate.of(2026, 11, 19), 2, 0, fixture.substitute, UUID.randomUUID());

        assertThat(queries.readersOf(fixture.gradebookId)).containsExactlyInAnyOrder(TestJwts.KRENTSIN_ID,
                JournalFixture.SCHEDULED_ACCOUNT, TestJwts.NEPYIVODA_ID, JournalFixture.CURATOR_ACCOUNT);

        clock.stopAt(JournalFixture.NOW.plusSeconds(20L * 24 * 3600));
        assertThat(queries.readersOf(fixture.gradebookId)).as("the substitute's access has ended")
                .containsExactlyInAnyOrder(TestJwts.KRENTSIN_ID, JournalFixture.SCHEDULED_ACCOUNT,
                        JournalFixture.CURATOR_ACCOUNT);
        assertThat(queries.readersOf(UUID.randomUUID())).isEmpty();
    }

    @Test
    void pendingPairsAreActiveColumnsOfTheDayWithoutCells() {
        UUID student = fixture.students(1, fixture.semester.getStartsOn()).getFirst();
        LocalDate today = JournalFixture.TODAY;
        JournalColumn marked = fixture.lesson(today, 1, 0, fixture.owner, null);
        JournalColumn empty = fixture.lesson(today, 2, 0, fixture.owner, null);
        JournalColumn substituted = fixture.lesson(today, 3, 1, fixture.substitute, UUID.randomUUID());
        JournalColumn orphaned = fixture.lesson(today, 4, 0, fixture.owner, null);
        state(orphaned, ColumnState.ORPHANED);
        fixture.lesson(today.minusDays(1), 1, 0, fixture.owner, null);
        cell(marked.getId(), student, null, ABSENT);

        assertThat(queries.pendingAttendance(fixture.owner.getId(), today))
                .extracting(PendingAttendance::columnId, PendingAttendance::pair, PendingAttendance::fromChange)
                .containsExactly(tuple(empty.getId(), 2, false));
        assertThat(queries.pendingAttendanceOn(today))
                .extracting(PendingAttendance::columnId, PendingAttendance::teacherId,
                        PendingAttendance::subgroupNumber)
                .containsExactlyInAnyOrder(tuple(empty.getId(), fixture.owner.getId(), 0),
                        tuple(substituted.getId(), fixture.substitute.getId(), 1));
        assertThat(queries.pendingAttendance(fixture.stranger.getId(), today)).isEmpty();
    }

    @Test
    void fillStatsCountPairsWithCellsPerScope() {
        UUID student = fixture.students(1, fixture.semester.getStartsOn()).getFirst();
        JournalColumn filled = fixture.lesson(OCT_10, 1, 0, fixture.owner, null);
        fixture.lesson(OCT_10, 2, 0, fixture.owner, null);
        JournalColumn substituted = fixture.lesson(OCT_20, 1, 0, fixture.substitute, UUID.randomUUID());
        JournalColumn orphaned = fixture.lesson(OCT_20, 2, 0, fixture.owner, null);
        state(orphaned, ColumnState.ORPHANED);
        fixture.lesson(LocalDate.of(2026, 11, 2), 1, 0, fixture.owner, null);
        cell(filled.getId(), student, 5, null);
        cell(substituted.getId(), student, null, ABSENT);
        cell(orphaned.getId(), student, 3, null);

        assertThat(queries.fillStats(FillScope.gradebook(fixture.gradebookId), OCT_1, OCT_31)).singleElement()
                .satisfies(stats -> {
                    assertThat(stats.pairs()).isEqualTo(3);
                    assertThat(stats.filledPairs()).isEqualTo(2);
                    assertThat(stats.entries()).isEqualTo(2);
                    assertThat(stats.groupId()).isEqualTo(fixture.group.getId());
                    assertThat(stats.disciplineId()).isEqualTo(fixture.stp.getId());
                    assertThat(stats.fillRate()).isEqualTo(2.0 / 3);
                });
        assertThat(queries.fillStats(FillScope.teacher(fixture.substitute.getId()), OCT_1, OCT_31)).singleElement()
                .extracting(FillStats::pairs, FillStats::filledPairs).containsExactly(1, 1);
        assertThat(queries.fillStats(FillScope.group(fixture.group.getId()), OCT_1, OCT_31)).hasSize(1);
        assertThat(queries.fillStats(FillScope.college(), OCT_1, OCT_31)).hasSize(1);
        assertThat(queries.fillStats(FillScope.group(UUID.randomUUID()), OCT_1, OCT_31)).isEmpty();
        assertThat(queries.fillStats(FillScope.college(), LocalDate.of(2026, 12, 1), LocalDate.of(2026, 12, 2)))
                .isEmpty();
    }

    @Test
    void everyCallStaysWithinItsBudgetOnABigJournal() {
        List<UUID> students = fixture.students(30, fixture.semester.getStartsOn());
        for (int i = 1; i < 15; i++) {
            fixture.gradebook(fixture.schedule.discipline("Д" + i, "Дисципліна " + i));
        }
        jdbc.update("""
                INSERT INTO journal_column (id, gradebook_id, kind, subgroup_number, slot_date, slot_pair,
                                            lesson_origin, lesson_kind, teacher_id, online, state, position,
                                            counts_in_average, created_at, updated_at, version)
                SELECT gen_random_uuid(), g.id, 'LESSON', 0, DATE '2026-09-01' + (n / 8), n % 8 + 1, 'TEMPLATE',
                       'LECTURE', ?, false, 'ACTIVE', 0, true, now(), now(), 0
                FROM gradebook g CROSS JOIN generate_series(0, 199) n
                WHERE g.group_id = ?""", fixture.owner.getId(), fixture.group.getId());
        Timestamp now = Timestamp.from(JournalFixture.NOW);
        int cells = jdbc.update("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, mark_id, updated_by,
                                           created_at, updated_at, version)
                SELECT gen_random_uuid(), c.gradebook_id, c.id, s.id,
                       CASE WHEN (c.slot_pair + s.n) % 7 = 0 THEN NULL ELSE 1 + (c.slot_pair + s.n) % 5 END,
                       CASE WHEN (c.slot_pair + s.n) % 7 = 0 THEN ?::uuid END, 'Кренцін М.Д.', ?, ?, 0
                FROM journal_column c JOIN gradebook g ON g.id = c.gradebook_id
                     CROSS JOIN (SELECT id, row_number() OVER (ORDER BY id) AS n FROM unnest(?::uuid[]) AS id) s
                WHERE g.group_id = ?""", ABSENT.toString(), now, now, students.stream().map(UUID::toString).toArray(String[]::new),
                fixture.group.getId());
        assertThat(cells).isEqualTo(30 * 15 * 200);
        UUID group = fixture.group.getId();
        UUID semester = fixture.semester.getId();
        LocalDate from = fixture.semester.getStartsOn();
        LocalDate to = fixture.semester.getEndsOn();

        assertThat(withinBudget(() -> queries.gradebooksOfGroup(group, semester))).hasSize(15);
        assertThat(withinBudget(() -> queries.gradebooksVisibleTo(fixture.owner.getId(), semester))).hasSize(15);
        assertThat(withinBudget(() -> queries.gradeAggregates(group, semester))).hasSize(30 * 15);
        List<StudentAbsence> absences = withinBudget(() -> queries.absenceHours(group, from, to));
        assertThat(absences).isNotEmpty().allSatisfy(absence -> assertThat(absence.hours()).isEqualTo(2));
        assertThat(absences).extracting(a -> a.studentId() + "|" + a.date() + "|" + a.pair()).doesNotHaveDuplicates();
        assertThat(withinBudget(() -> queries.studentAbsences(students.getFirst(), from, to))).isNotEmpty();
        assertThat(withinBudget(() -> queries.pendingAttendance(fixture.owner.getId(), from))).isEmpty();
        assertThat(withinBudget(() -> queries.pendingAttendanceOn(from))).isEmpty();
        assertThat(withinBudget(() -> queries.fillStats(FillScope.college(), from, to))).hasSize(15)
                .allSatisfy(stats -> assertThat(stats.filledPairs()).isEqualTo(200));
        assertThat(withinBudget(() -> queries.readersOf(fixture.gradebookId))).contains(TestJwts.KRENTSIN_ID);
    }

    @Test
    void datePredicatesWithoutAGradebookHaveAnIndex() {
        List<String> plan = transaction.execute(status -> {
            jdbc.execute("SET LOCAL enable_seqscan = off");
            return jdbc.queryForList("""
                    EXPLAIN SELECT c.id FROM journal_column c
                    WHERE c.kind = 'LESSON' AND c.state = 'ACTIVE' AND c.slot_date BETWEEN ? AND ?""", String.class,
                    OCT_1, OCT_31);
        });

        assertThat(String.join(" ", plan)).contains("idx_journal_column_lesson_date");
    }

    private <T> T withinBudget(Supplier<T> call) {
        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean enabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        try {
            T result = call.get();
            assertThat(statistics.getPrepareStatementCount()).isLessThanOrEqualTo(BUDGET);
            return result;
        } finally {
            statistics.setStatisticsEnabled(enabled);
        }
    }

    private UUID lesson(UUID gradebookId, LocalDate date, int pair, int subgroup, Teacher teacher, UUID changeId) {
        return transaction.execute(status -> {
            JournalColumn column = JournalColumn.lesson(gradebookId, date, pair, subgroup,
                    new LessonLink(null, changeId == null ? LessonOrigin.TEMPLATE : LessonOrigin.CHANGE,
                            LessonKind.LECTURE, teacher.getId(), false, changeId));
            entityManager.persist(column);
            return column.getId();
        });
    }

    private UUID custom(ColumnKind kind, LocalDate date, boolean countsInAverage) {
        return transaction.execute(status -> {
            JournalColumn column = JournalColumn.custom(fixture.gradebookId, kind, 0, date, 101);
            column.describe(kind.name(), null, date, countsInAverage ? 102 : 101, 0, null, countsInAverage);
            entityManager.persist(column);
            return column.getId();
        });
    }

    private void state(JournalColumn column, ColumnState state) {
        jdbc.update("UPDATE journal_column SET state = ? WHERE id = ?", state.name(), column.getId());
    }

    private UUID mark(String code, int hours) {
        return transaction.execute(status -> {
            JournalMark mark = new JournalMark(fixture.owner.getId(), code, "Пропуск однієї години");
            mark.setAbsence(true, hours);
            mark.setPosition(50);
            entityManager.persist(mark);
            return mark.getId();
        });
    }

    private void endMembership(UUID student, LocalDate lastDay) {
        jdbc.update("UPDATE student_membership SET valid_to = ?, end_reason = 'TRANSFER' WHERE student_id = ?",
                lastDay, student);
    }

    private void cell(UUID columnId, UUID student, Integer grade, UUID markId) {
        UUID gradebookId = jdbc.queryForObject("SELECT gradebook_id FROM journal_column WHERE id = ?", UUID.class,
                columnId);
        Timestamp now = Timestamp.from(JournalFixture.NOW);
        jdbc.update("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, mark_id, updated_by,
                                           created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, ?, 'Кренцін М.Д.', ?, ?, 0)""", Ids.newId(), gradebookId, columnId, student,
                grade, markId, now, now);
    }
}
