package ua.vtc.rozklad.core.journal;

import jakarta.persistence.EntityManager;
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
import ua.vtc.rozklad.core.catalog.Subgroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.contingent.MembershipReason;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentMembership;
import ua.vtc.rozklad.core.contingent.StudentSubgroup;
import ua.vtc.rozklad.core.journal.JournalColumn.LessonLink;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * A gradebook of 4КІ1 × СТП for the journal's integration tests, with every role of §11.2: the owner from the load
 * (Кренцін), a scheduled teacher without a load item, a substitute on a changed pair, the group's curator and a
 * teacher who has nothing to do with the group. Students get generated names, never a real list (§11.10). Columns
 * are made directly (a pair's snapshot), not through the timetable: these tests are about cells and access.
 */
final class JournalFixture {

    /** Friday 20.11.2026, 10:00 in Kyiv: pairs 1 and 2 of the day have started, pair 3 (11:00) has not. */
    static final Instant NOW = Instant.parse("2026-11-20T08:00:00Z");
    static final LocalDate TODAY = LocalDate.of(2026, 11, 20);
    static final UUID SCHEDULED_ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-0000000000c1");
    static final UUID CURATOR_ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-0000000000c2");
    static final UUID STRANGER_ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-0000000000c3");

    private static final String[] SURNAMES = {"Тестенко", "Прикладний", "Зразкова", "Вигадан", "Модельна",
            "Пробний", "Умовна", "Шаблонний", "Демченко-Тест", "Фіктивна"};
    private static final String[] NAMES = {"Олег", "Марія", "Ігор", "Ніна", "Петро"};

    private final TransactionTemplate transaction;
    private final EntityManager entityManager;
    private final JdbcTemplate jdbc;
    final ScheduleFixture schedule;

    Semester semester;
    StudentGroup group;
    Discipline stp;
    Teacher owner;
    Teacher scheduled;
    Teacher substitute;
    Teacher curator;
    Teacher stranger;
    UUID gradebookId;

    JournalFixture(TransactionTemplate transaction, EntityManager entityManager, JdbcTemplate jdbc) {
        this.transaction = transaction;
        this.entityManager = entityManager;
        this.jdbc = jdbc;
        this.schedule = new ScheduleFixture(transaction, entityManager, jdbc);
    }

    /** Semester, 4КІ1 with subgroups 1 and 2 and a curator, СТП in the load of the owner, its gradebook. */
    JournalFixture create() {
        semester = schedule.semester();
        group = schedule.group("4КІ1", 4);
        owner = schedule.teacher("Кренцін М.Д.", "Кренцін", TestJwts.KRENTSIN_ID, null);
        substitute = schedule.teacher("Непийвода М.В.", "Непийвода", TestJwts.NEPYIVODA_ID, null);
        scheduled = schedule.teacher("Прокопчук О.В.", "Прокопчук", SCHEDULED_ACCOUNT, null);
        curator = schedule.teacher("Ганза І.П.", "Ганза", CURATOR_ACCOUNT, null);
        stranger = schedule.teacher("Погосян А.Г.", "Погосян", STRANGER_ACCOUNT, null);
        transaction.executeWithoutResult(status -> {
            entityManager.persist(new Subgroup(group.getId(), 1));
            entityManager.persist(new Subgroup(group.getId(), 2));
            entityManager.find(StudentGroup.class, group.getId()).setCuratorTeacherId(curator.getId());
        });
        stp = schedule.discipline("СТП", "Сучасні технології проєктування");
        schedule.load(semester, group, stp, 64, owner);
        gradebookId = gradebook(stp);
        return this;
    }

    /**
     * A gradebook of the discipline on the 12-point scale (its own setting): the journal's tests write grades up to
     * 12, while the college default is 5 (OWNER-FEEDBACK D-F1; the scale tests set their own).
     */
    UUID gradebook(Discipline discipline) {
        UUID id = transaction.execute(status -> {
            Gradebook gradebook = new Gradebook(semester.getId(), group.getId(), discipline.getId());
            entityManager.persist(gradebook);
            return gradebook.getId();
        });
        jdbc.update("UPDATE gradebook SET grade_scale = 'TWELVE' WHERE id = ?", id);
        return id;
    }

    /** A pair of the gradebook taught by {@code teacher}; {@code changeId} non-null: made by a change. */
    JournalColumn lesson(LocalDate date, int pair, int subgroup, Teacher teacher, UUID changeId) {
        return transaction.execute(status -> {
            JournalColumn column = JournalColumn.lesson(gradebookId, date, pair, subgroup,
                    new LessonLink(null, changeId == null ? LessonOrigin.TEMPLATE : LessonOrigin.CHANGE,
                            LessonKind.LECTURE, teacher.getId(), false, changeId));
            entityManager.persist(column);
            return column;
        });
    }

    /** {@code count} students with generated names in the group from {@code from}, in creation order. */
    List<UUID> students(int count, LocalDate from) {
        return transaction.execute(status -> {
            List<UUID> ids = new ArrayList<>();
            for (int i = 0; i < count; i++) {
                Student student = new Student(SURNAMES[i % SURNAMES.length] + (i / SURNAMES.length + 1),
                        NAMES[i % NAMES.length], null);
                entityManager.persist(student);
                entityManager.persist(new StudentMembership(student.getId(), group.getId(), from,
                        MembershipReason.ENROLL, null));
                ids.add(student.getId());
            }
            return ids;
        });
    }

    /** The student's default subgroup in the semester from its start. */
    void subgroup(UUID studentId, int number) {
        transaction.executeWithoutResult(status -> entityManager.persist(new StudentSubgroup(studentId,
                semester.getId(), group.getId(), null, number, semester.getStartsOn())));
    }

    JwtRequestPostProcessor ownerJwt() {
        return TestJwts.teacher();
    }

    JwtRequestPostProcessor substituteJwt() {
        return TestJwts.user(TestJwts.NEPYIVODA_ID, "nepyivoda", "TEACHER");
    }

    JwtRequestPostProcessor scheduledJwt() {
        return TestJwts.user(SCHEDULED_ACCOUNT, "prokopchuk", "TEACHER");
    }

    JwtRequestPostProcessor curatorJwt() {
        return TestJwts.user(CURATOR_ACCOUNT, "hanza", "TEACHER");
    }

    JwtRequestPostProcessor strangerJwt() {
        return TestJwts.user(STRANGER_ACCOUNT, "pohosian", "TEACHER");
    }

    long auditRows() {
        return jdbc.queryForObject("SELECT count(*) FROM journal_entry_audit WHERE gradebook_id = ?", Long.class,
                gradebookId);
    }

    long entries() {
        return jdbc.queryForObject("SELECT count(*) FROM journal_entry WHERE gradebook_id = ?", Long.class,
                gradebookId);
    }

    long revision() {
        return jdbc.queryForObject("SELECT revision FROM gradebook WHERE id = ?", Long.class, gradebookId);
    }

    void cleanUp() {
        jdbc.execute("TRUNCATE journal_entry_audit, journal_client_op, student CASCADE");
        schedule.cleanUp();
    }
}
