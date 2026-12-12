package ua.vtc.rozklad.core.curator;

import jakarta.persistence.EntityManager;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.transaction.support.TransactionTemplate;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.contingent.MembershipReason;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentMembership;
import ua.vtc.rozklad.core.journal.Gradebook;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.journal.JournalColumn.LessonLink;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * Two groups for the curator's integration tests: 4КІ1 curated by Кренцін (the default teacher token) with
 * gradebooks of СТП and НДКС, and 4КІ2 curated by Непийвода. A teacher without a group (Погосян) and the admin
 * complete the roles. Students get generated names only.
 */
public final class CuratorFixture {

    /** Friday 20.11.2026, 10:00 in Kyiv. */
    public static final Instant NOW = Instant.parse("2026-11-20T08:00:00Z");
    public static final LocalDate TODAY = LocalDate.of(2026, 11, 20);
    public static final UUID ABSENT = UUID.fromString("b1000000-0000-4000-8000-000000000001");
    public static final UUID STRANGER_ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-0000000000c3");

    private static final String[] SURNAMES = {"Тестенко", "Прикладний", "Зразкова", "Вигадан", "Модельна",
            "Пробний", "Умовна", "Шаблонний", "Фіктивна", "Макетний"};
    private static final String[] NAMES = {"Олег", "Марія", "Ігор", "Ніна", "Петро"};

    private final TransactionTemplate transaction;
    private final EntityManager entityManager;
    private final JdbcTemplate jdbc;
    public final ScheduleFixture schedule;

    public Semester semester;
    public StudentGroup group;
    public StudentGroup otherGroup;
    public Teacher curator;
    public Teacher otherCurator;
    public Teacher stranger;
    public Discipline stp;
    public Discipline ndks;
    public UUID stpBook;
    public UUID ndksBook;
    private int created;

    public CuratorFixture(TransactionTemplate transaction, EntityManager entityManager, JdbcTemplate jdbc) {
        this.transaction = transaction;
        this.entityManager = entityManager;
        this.jdbc = jdbc;
        this.schedule = new ScheduleFixture(transaction, entityManager, jdbc);
    }

    public CuratorFixture create() {
        semester = schedule.semester();
        group = schedule.group("4КІ1", 4);
        otherGroup = schedule.group("4КІ2", 4);
        curator = schedule.teacher("Кренцін М.Д.", "Кренцін", TestJwts.KRENTSIN_ID, null);
        otherCurator = schedule.teacher("Непийвода М.В.", "Непийвода", TestJwts.NEPYIVODA_ID, null);
        stranger = schedule.teacher("Погосян А.Г.", "Погосян", STRANGER_ACCOUNT, null);
        transaction.executeWithoutResult(status -> {
            entityManager.find(StudentGroup.class, group.getId()).setCuratorTeacherId(curator.getId());
            entityManager.find(StudentGroup.class, otherGroup.getId()).setCuratorTeacherId(otherCurator.getId());
        });
        stp = schedule.discipline("СТП", "Сучасні технології проєктування");
        ndks = schedule.discipline("НДКС", "Налагодження комп'ютерних систем");
        stpBook = gradebook(group, stp);
        ndksBook = gradebook(group, ndks);
        return this;
    }

    public UUID gradebook(StudentGroup of, Discipline discipline) {
        return transaction.execute(status -> {
            Gradebook gradebook = new Gradebook(semester.getId(), of.getId(), discipline.getId());
            entityManager.persist(gradebook);
            return gradebook.getId();
        });
    }

    /** {@code count} students with generated names in the group from the semester start. */
    public List<UUID> students(StudentGroup of, int count) {
        return transaction.execute(status -> {
            List<UUID> ids = new ArrayList<>();
            for (int i = 0; i < count; i++, created++) {
                Student student = new Student(SURNAMES[created % SURNAMES.length] + (created / SURNAMES.length + 1),
                        NAMES[created % NAMES.length], null);
                entityManager.persist(student);
                entityManager.persist(new StudentMembership(student.getId(), of.getId(), semester.getStartsOn(),
                        MembershipReason.ENROLL, null));
                ids.add(student.getId());
            }
            return ids;
        });
    }

    /** The pair of the gradebook (whole group) taught by the group's curator; made on first use. */
    public UUID lesson(UUID gradebookId, LocalDate date, int pair) {
        List<UUID> existing = jdbc.queryForList("""
                SELECT id FROM journal_column WHERE gradebook_id = ? AND kind = 'LESSON' AND slot_date = ?
                  AND slot_pair = ? AND subgroup_number = 0""", UUID.class, gradebookId, date, pair);
        if (!existing.isEmpty()) {
            return existing.getFirst();
        }
        return transaction.execute(status -> {
            JournalColumn column = JournalColumn.lesson(gradebookId, date, pair, 0,
                    new LessonLink(null, LessonOrigin.TEMPLATE, LessonKind.LECTURE, curator.getId(), false, null));
            entityManager.persist(column);
            return column.getId();
        });
    }

    /** «н» (two hours) of the student at a new pair of the gradebook. */
    public void absent(UUID gradebookId, UUID student, LocalDate date, int pair) {
        cell(lesson(gradebookId, date, pair), student, null, ABSENT);
    }

    public void cell(UUID columnId, UUID student, Integer grade, UUID markId) {
        UUID gradebookId = jdbc.queryForObject("SELECT gradebook_id FROM journal_column WHERE id = ?", UUID.class,
                columnId);
        Timestamp now = Timestamp.from(NOW);
        jdbc.update("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, mark_id, updated_by,
                                           created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, ?, 'Кренцін М.Д.', ?, ?, 0)""", Ids.newId(), gradebookId, columnId, student,
                grade, markId, now, now);
    }

    /** An active STUDENT label of the college ({@code owner} null) or of a teacher. */
    public UUID studentLabel(String name, UUID owner, boolean visibleToStudent) {
        UUID id = Ids.newId();
        Timestamp now = Timestamp.from(NOW);
        jdbc.update("""
                INSERT INTO journal_label (id, scope, owner_teacher_id, target, name, meaning, color_token,
                                           visible_to_student, active, position, created_at, updated_at, version)
                VALUES (?, ?, ?, 'STUDENT', ?, ?, 'accent', ?, true, 0, ?, ?, 0)""", id,
                owner == null ? "COLLEGE" : "TEACHER", owner, name, "Значення мітки «" + name + "»",
                visibleToStudent, now, now);
        return id;
    }

    /** Sets the gradebook's own scale (FIVE, TWELVE, HUNDRED). */
    public void scale(UUID gradebookId, String scale) {
        jdbc.update("UPDATE gradebook SET grade_scale = ? WHERE id = ?", scale, gradebookId);
    }

    public void leave(UUID student, LocalDate lastDay) {
        jdbc.update("UPDATE student_membership SET valid_to = ?, end_reason = 'TRANSFER' WHERE student_id = ?",
                lastDay, student);
    }

    public JwtRequestPostProcessor curatorJwt() {
        return TestJwts.teacher();
    }

    public JwtRequestPostProcessor otherCuratorJwt() {
        return TestJwts.user(TestJwts.NEPYIVODA_ID, "nepyivoda", "TEACHER");
    }

    public JwtRequestPostProcessor strangerJwt() {
        return TestJwts.user(STRANGER_ACCOUNT, "pohosian", "TEACHER");
    }

    public void cleanUp() {
        jdbc.execute("TRUNCATE curator_note, curator_excuse, journal_entry_audit, journal_client_op, student CASCADE");
        jdbc.update("""
                UPDATE curator_rule_set SET absence_warn_hours = 20, absence_critical_hours = 40,
                       threshold_scope = 'SEMESTER', risk_twos_min = 2, risk_not_certified_min = 1,
                       risk_average_below = 3.00, risk_absence_level = 'WARN', risk_debts_min = 1, updated_by = NULL,
                       version = 0""");
        schedule.cleanUp();
    }
}
