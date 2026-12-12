package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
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
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.Cell;
import ua.vtc.rozklad.core.journal.StudentGradebookEntries.Column;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;

/**
 * {@link StudentJournalQueries} on PostgreSQL (ROADMAP 1-9, DEC-16): a student reads only their own cells, never a
 * hidden comment or a hidden label, only shown columns of their group and subgroup up to today, with excused
 * absences from the mark; every call stays within four statements on a big journal. Names are generated.
 */
@CoreIntegrationTest
class StudentJournalQueriesIT {

    private static final long BUDGET = 4;
    private static final UUID ABSENT = UUID.fromString("b1000000-0000-4000-8000-000000000001");
    private static final LocalDate OCT_5 = LocalDate.of(2026, 10, 5);
    private static final LocalDate OCT_12 = LocalDate.of(2026, 10, 12);
    private static final LocalDate NOV_2 = LocalDate.of(2026, 11, 2);
    private static final LocalDate NOV_19 = LocalDate.of(2026, 11, 19);
    private static final LocalDate NOV_23 = LocalDate.of(2026, 11, 23);

    @Autowired
    private StudentJournalQueries queries;

    @Autowired
    private JournalQueries journalQueries;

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
    private UUID me;
    private UUID classmate;
    private int customColumns;

    @BeforeEach
    void journal() {
        clock.stopAt(JournalFixture.NOW);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        List<UUID> students = fixture.students(2, fixture.semester.getStartsOn());
        me = students.get(0);
        classmate = students.get(1);
        fixture.subgroup(me, 1);
        fixture.subgroup(classmate, 2);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void aStudentSeesOnlyOwnVisibleCellsInShownPastColumnsOfTheirSubgroup() {
        UUID shownCell = label("Перездача", LabelTarget.CELL, true);
        UUID hiddenCell = label("Списав", LabelTarget.CELL, false);
        UUID shownColumn = label("Контрольна", LabelTarget.COLUMN, true);
        UUID hiddenColumn = label("Чернетка", LabelTarget.COLUMN, false);
        JournalColumn graded = fixture.lesson(OCT_5, 1, 0, fixture.owner, null);
        JournalColumn commented = fixture.lesson(OCT_5, 2, 0, fixture.owner, null);
        JournalColumn secret = fixture.lesson(OCT_12, 1, 0, fixture.owner, null);
        JournalColumn tagged = fixture.lesson(OCT_12, 2, 0, fixture.owner, null);
        JournalColumn badge = fixture.lesson(OCT_12, 3, 0, fixture.owner, null);
        JournalColumn mySubgroup = fixture.lesson(NOV_2, 1, 1, fixture.owner, null);
        JournalColumn otherSubgroup = fixture.lesson(NOV_2, 2, 2, fixture.owner, null);
        JournalColumn hidden = fixture.lesson(NOV_2, 3, 0, fixture.owner, null);
        JournalColumn future = fixture.lesson(NOV_23, 1, 0, fixture.owner, null);
        UUID module = custom(ColumnKind.MODULE, NOV_19, shownColumn);
        UUID test = custom(ColumnKind.CONTROL, NOV_19, hiddenColumn);
        UUID futureModule = custom(ColumnKind.MODULE, NOV_23, null);
        jdbc.update("UPDATE journal_column SET state = 'HIDDEN' WHERE id = ?", hidden.getId());
        topic(graded.getId(), "Вступ до проєктування");

        cell(graded.getId(), me, 5, null, "Добре відповідав", false, null);
        cell(commented.getId(), me, 4, null, "Зверніть увагу на оформлення", true, null);
        cell(secret.getId(), me, null, null, "Підозра на списування", false, null);   // nothing left to show
        cell(tagged.getId(), me, null, null, null, false, hiddenCell);                 // nothing left to show
        cell(badge.getId(), me, 3, null, null, false, shownCell);
        cell(mySubgroup.getId(), me, null, ABSENT, null, false, null);
        cell(hidden.getId(), me, 2, null, null, false, null);
        cell(future.getId(), me, 9, null, null, false, null);
        cell(module, me, 10, null, null, false, null);
        cell(futureModule, me, 1, null, null, false, null);
        cell(graded.getId(), classmate, 12, null, "Чужий коментар", true, shownCell);
        cell(otherSubgroup.getId(), classmate, 7, null, null, false, null);
        studentLabel(me, label("Староста", LabelTarget.STUDENT, true));
        studentLabel(me, label("Під наглядом", LabelTarget.STUDENT, false));

        StudentGradebookEntries view = queries.studentEntries(me, fixture.gradebookId).orElseThrow();

        assertThat(view.gradebook().id()).isEqualTo(fixture.gradebookId);
        assertThat(view.columns()).extracting(Column::id).containsExactly(graded.getId(), commented.getId(),
                secret.getId(), tagged.getId(), badge.getId(), mySubgroup.getId(), module, test);
        assertThat(view.columns()).filteredOn(c -> c.id().equals(graded.getId())).singleElement()
                .extracting(Column::topic, Column::pair).containsExactly("Вступ до проєктування", 1);
        assertThat(view.columns()).filteredOn(c -> c.id().equals(module)).singleElement()
                .extracting(Column::labelId, Column::title).containsExactly(shownColumn, "MODULE");
        assertThat(view.columns()).filteredOn(c -> c.id().equals(test)).singleElement()
                .extracting(Column::labelId).isNull();
        assertThat(view.cells()).extracting(Cell::columnId, Cell::grade, Cell::markId, Cell::comment, Cell::labelId)
                .containsExactly(
                        tuple(graded.getId(), 5, null, null, null),
                        tuple(commented.getId(), 4, null, "Зверніть увагу на оформлення", null),
                        tuple(badge.getId(), 3, null, null, shownCell),
                        tuple(mySubgroup.getId(), null, ABSENT, null, null),
                        tuple(module, 10, null, null, null));
        assertThat(view.marks()).singleElement().satisfies(mark -> {
            assertThat(mark.code()).isEqualTo("н");
            assertThat(mark.absence()).isTrue();
            assertThat(mark.excused()).isFalse();
        });
        assertThat(view.labels()).extracting(StudentGradebookEntries.Label::id)
                .containsExactlyInAnyOrder(shownCell, shownColumn, labelId("Староста"));
        assertThat(view.studentLabels()).singleElement()
                .extracting(StudentGradebookEntries.StudentLabel::labelId).isEqualTo(labelId("Староста"));
        assertThat(view.toString()).doesNotContain("Добре відповідав", "Підозра", "Списав", "Чужий", "Під наглядом",
                "Чернетка", classmate.toString());

        StudentGradebookEntries theirs = queries.studentEntries(classmate, fixture.gradebookId).orElseThrow();
        assertThat(theirs.columns()).extracting(Column::id).contains(otherSubgroup.getId())
                .doesNotContain(mySubgroup.getId());
        assertThat(theirs.cells()).extracting(Cell::columnId).containsExactly(graded.getId(), otherSubgroup.getId());
    }

    @Test
    void theSemesterSummaryCountsOnlyWhatTheStudentSees() {
        JournalColumn first = fixture.lesson(OCT_5, 1, 0, fixture.owner, null);
        JournalColumn second = fixture.lesson(OCT_12, 1, 0, fixture.owner, null);
        JournalColumn otherSubgroup = fixture.lesson(OCT_12, 2, 2, fixture.owner, null);
        JournalColumn future = fixture.lesson(NOV_23, 1, 0, fixture.owner, null);
        cell(first.getId(), me, 5, null, null, false, null);
        cell(second.getId(), me, 2, null, null, false, null);
        cell(otherSubgroup.getId(), me, 12, null, null, false, null);  // a stray cell of another subgroup
        cell(future.getId(), me, 12, null, null, false, null);
        cell(first.getId(), classmate, 12, null, null, false, null);
        Discipline other = fixture.schedule.discipline("ОКМ", "Основи комп'ютерного моделювання");
        UUID otherBook = fixture.gradebook(other);

        List<StudentGradebook> books = queries.studentGradebooks(me, fixture.semester.getId());

        assertThat(books).extracting(b -> b.gradebook().id()).containsExactlyInAnyOrder(fixture.gradebookId,
                otherBook);
        StudentGradebook stp = books.stream().filter(b -> b.gradebook().id().equals(fixture.gradebookId))
                .findFirst().orElseThrow();
        assertThat(stp.average()).isEqualByComparingTo(new BigDecimal("3.50"));
        assertThat(stp.gradedCount()).isEqualTo(2);
        assertThat(stp.twos()).isEqualTo(1);
        assertThat(stp.memberFrom()).isEqualTo(fixture.semester.getStartsOn());
        assertThat(stp.memberTo()).isEqualTo(fixture.semester.getEndsOn());
        assertThat(books).filteredOn(b -> b.gradebook().id().equals(otherBook)).singleElement()
                .satisfies(b -> {
                    assertThat(b.average()).isNull();
                    assertThat(b.gradedCount()).isZero();
                });
        assertThat(queries.studentGradebooks(me, UUID.randomUUID())).isEmpty();
        assertThat(queries.studentGradebooks(UUID.randomUUID(), fixture.semester.getId())).isEmpty();
    }

    @Test
    void aStudentWhoLeftSeesTheGradebookOnlyUpToTheLastDayAndStrangersSeeNothing() {
        UUID leaver = fixture.students(1, fixture.semester.getStartsOn()).getFirst();
        jdbc.update("UPDATE student_membership SET valid_to = ?, end_reason = 'TRANSFER' WHERE student_id = ?",
                LocalDate.of(2026, 10, 10), leaver);
        JournalColumn before = fixture.lesson(OCT_5, 1, 0, fixture.owner, null);
        JournalColumn after = fixture.lesson(OCT_12, 1, 0, fixture.owner, null);
        cell(before.getId(), leaver, 6, null, null, false, null);
        cell(after.getId(), leaver, 8, null, null, false, null);
        StudentGroup elsewhere = fixture.schedule.group("3КІ1", 3);
        UUID stranger = transaction.execute(status -> {
            ua.vtc.rozklad.core.contingent.Student student =
                    new ua.vtc.rozklad.core.contingent.Student("Сторонній", "Тест", null);
            entityManager.persist(student);
            entityManager.persist(new ua.vtc.rozklad.core.contingent.StudentMembership(student.getId(),
                    elsewhere.getId(), fixture.semester.getStartsOn(),
                    ua.vtc.rozklad.core.contingent.MembershipReason.ENROLL, null));
            return student.getId();
        });

        StudentGradebookEntries view = queries.studentEntries(leaver, fixture.gradebookId).orElseThrow();

        assertThat(view.columns()).extracting(Column::id).containsExactly(before.getId());
        assertThat(view.cells()).extracting(Cell::grade).containsExactly(6);
        assertThat(queries.studentGradebooks(leaver, fixture.semester.getId())).singleElement()
                .satisfies(b -> {
                    assertThat(b.memberTo()).isEqualTo(LocalDate.of(2026, 10, 10));
                    assertThat(b.average()).isEqualByComparingTo("6");
                });
        assertThat(queries.studentEntries(stranger, fixture.gradebookId)).isEmpty();
        assertThat(queries.studentEntries(me, UUID.randomUUID())).isEmpty();
        assertThat(queries.studentGradebooks(stranger, fixture.semester.getId())).isEmpty();
    }

    @Test
    void absencesCarryTheExcusedFlagOfTheMarkAndAPairIsExcusedWhenAnyColumnSaysSo() {
        UUID excused = excusedMark("нп");
        JournalColumn plain = fixture.lesson(OCT_5, 1, 0, fixture.owner, null);
        JournalColumn reason = fixture.lesson(OCT_5, 2, 0, fixture.owner, null);
        JournalColumn stream = fixture.lesson(OCT_12, 1, 0, fixture.owner, null);
        Discipline other = fixture.schedule.discipline("ОКМ", "Основи комп'ютерного моделювання");
        UUID otherBook = fixture.gradebook(other);
        UUID sameSlot = transaction.execute(status -> {
            JournalColumn column = JournalColumn.lesson(otherBook, OCT_12, 1, 0,
                    new JournalColumn.LessonLink(null, ua.vtc.rozklad.core.timetable.LessonOrigin.TEMPLATE,
                            ua.vtc.rozklad.contracts.LessonKind.LECTURE, fixture.owner.getId(), false, null));
            entityManager.persist(column);
            return column.getId();
        });
        JournalColumn future = fixture.lesson(NOV_23, 1, 0, fixture.owner, null);
        cell(plain.getId(), me, null, ABSENT, null, false, null);
        cell(reason.getId(), me, null, excused, null, false, null);
        cell(stream.getId(), me, null, ABSENT, null, false, null);
        cell(sameSlot, me, null, excused, null, false, null);
        cell(future.getId(), me, null, ABSENT, null, false, null);
        cell(plain.getId(), classmate, null, ABSENT, null, false, null);

        List<StudentAbsence> absences = queries.studentAbsences(me, fixture.semester.getId());

        assertThat(absences).extracting(StudentAbsence::studentId, StudentAbsence::date, StudentAbsence::pair,
                        StudentAbsence::hours, StudentAbsence::excused)
                .containsExactly(
                        tuple(me, OCT_5, 1, 2, false),
                        tuple(me, OCT_5, 2, 2, true),
                        tuple(me, OCT_12, 1, 2, true));
        assertThat(journalQueries.absenceHours(fixture.group.getId(), OCT_5, OCT_5))
                .extracting(StudentAbsence::studentId, StudentAbsence::pair, StudentAbsence::excused)
                .containsExactlyInAnyOrder(tuple(me, 1, false), tuple(me, 2, true), tuple(classmate, 1, false));
        assertThat(queries.studentAbsences(me, UUID.randomUUID())).isEmpty();
        StudentGradebookEntries view = queries.studentEntries(me, fixture.gradebookId).orElseThrow();
        assertThat(view.marks()).filteredOn(m -> m.id().equals(excused)).singleElement()
                .satisfies(m -> assertThat(m.excused()).isTrue());
    }

    @Test
    void nothingBeforeTheSemesterStarts() {
        fixture.lesson(OCT_5, 1, 0, fixture.owner, null);
        clock.stopAt(java.time.Instant.parse("2026-08-20T08:00:00Z"));

        assertThat(queries.studentAbsences(me, fixture.semester.getId())).isEmpty();
        assertThat(queries.studentEntries(me, fixture.gradebookId).orElseThrow().columns()).isEmpty();
    }

    @Test
    void everyCallStaysWithinItsBudgetOnABigJournal() {
        List<UUID> students = fixture.students(28, fixture.semester.getStartsOn());
        for (int i = 1; i < 15; i++) {
            fixture.gradebook(fixture.schedule.discipline("Д" + i, "Дисципліна " + i));
        }
        UUID shown = label("Видима", LabelTarget.CELL, true);
        jdbc.update("""
                INSERT INTO journal_column (id, gradebook_id, kind, subgroup_number, slot_date, slot_pair,
                                            lesson_origin, lesson_kind, teacher_id, online, state, position,
                                            counts_in_average, created_at, updated_at, version)
                SELECT gen_random_uuid(), g.id, 'LESSON', n % 3, DATE '2026-09-01' + (n / 8), n % 8 + 1, 'TEMPLATE',
                       'LECTURE', ?, false, 'ACTIVE', 0, true, now(), now(), 0
                FROM gradebook g CROSS JOIN generate_series(0, 199) n
                WHERE g.group_id = ?""", fixture.owner.getId(), fixture.group.getId());
        Timestamp now = Timestamp.from(JournalFixture.NOW);
        jdbc.update("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, mark_id, comment,
                                           comment_public, label_id, updated_by, created_at, updated_at, version)
                SELECT gen_random_uuid(), c.gradebook_id, c.id, s.id,
                       CASE WHEN c.slot_pair % 4 = 0 THEN NULL ELSE 1 + c.slot_pair % 5 END,
                       CASE WHEN c.slot_pair % 4 = 0 THEN ?::uuid END, 'Коментар', c.slot_pair % 2 = 0,
                       CASE WHEN c.slot_pair % 3 = 0 THEN ?::uuid END, 'Кренцін М.Д.', ?, ?, 0
                FROM journal_column c JOIN gradebook g ON g.id = c.gradebook_id
                     CROSS JOIN unnest(?::uuid[]) AS s(id)
                WHERE g.group_id = ?""", ABSENT.toString(), shown.toString(), now, now,
                students.stream().map(UUID::toString).toArray(String[]::new), fixture.group.getId());
        UUID student = students.getFirst();
        fixture.subgroup(student, 1);
        UUID semester = fixture.semester.getId();

        assertThat(withinBudget(() -> queries.studentGradebooks(student, semester))).hasSize(15)
                .allSatisfy(book -> assertThat(book.gradedCount()).isPositive());
        StudentGradebookEntries view = withinBudget(() -> queries.studentEntries(student, fixture.gradebookId))
                .orElseThrow();
        assertThat(view.columns()).isNotEmpty()
                .allSatisfy(column -> assertThat(column.subgroupNumber()).isIn(0, 1));
        assertThat(view.cells()).hasSize(view.columns().size());
        assertThat(withinBudget(() -> queries.studentAbsences(student, semester))).isNotEmpty();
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

    /** An own column after the pairs of the day; each next one stands further right. */
    private UUID custom(ColumnKind kind, LocalDate date, UUID labelId) {
        int position = 101 + customColumns++;
        return transaction.execute(status -> {
            JournalColumn column = JournalColumn.custom(fixture.gradebookId, kind, 0, date, position);
            column.describe(kind.name(), null, date, position, 0, labelId, true);
            entityManager.persist(column);
            return column.getId();
        });
    }

    private UUID label(String name, LabelTarget target, boolean visible) {
        return transaction.execute(status -> {
            JournalLabel label = new JournalLabel(fixture.owner.getId(), target, name, "Пояснення: " + name);
            label.setVisibleToStudent(visible);
            entityManager.persist(label);
            return label.getId();
        });
    }

    private UUID labelId(String name) {
        return jdbc.queryForObject("SELECT id FROM journal_label WHERE name = ?", UUID.class, name);
    }

    private UUID excusedMark(String code) {
        return transaction.execute(status -> {
            JournalMark mark = new JournalMark(fixture.owner.getId(), code, "Відсутній з поважної причини");
            mark.setAbsence(true, null);
            mark.setExcused(true);
            mark.setPosition(60);
            entityManager.persist(mark);
            return mark.getId();
        });
    }

    private void topic(UUID columnId, String topic) {
        jdbc.update("""
                INSERT INTO lesson_log (id, gradebook_id, column_id, topic, updated_by, created_at, updated_at,
                                        version)
                VALUES (?, ?, ?, ?, 'Кренцін М.Д.', now(), now(), 0)""", Ids.newId(), fixture.gradebookId, columnId,
                topic);
    }

    private void studentLabel(UUID student, UUID labelId) {
        jdbc.update("""
                INSERT INTO journal_student_label (id, student_id, group_id, label_id, gradebook_id, valid_from,
                                                   created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, ?, now(), now(), 0)""", Ids.newId(), student, fixture.group.getId(), labelId,
                fixture.gradebookId, fixture.semester.getStartsOn());
    }

    @SuppressWarnings("java:S107")
    private void cell(UUID columnId, UUID student, Integer grade, UUID markId, String comment, boolean commentPublic,
                      UUID labelId) {
        UUID gradebookId = jdbc.queryForObject("SELECT gradebook_id FROM journal_column WHERE id = ?", UUID.class,
                columnId);
        Timestamp now = Timestamp.from(JournalFixture.NOW);
        jdbc.update("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, mark_id, comment,
                                           comment_public, label_id, updated_by, created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Кренцін М.Д.', ?, ?, 0)""", Ids.newId(), gradebookId, columnId,
                student, grade, markId, comment, commentPublic, labelId, now, now);
    }
}
