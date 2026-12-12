package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.awaitility.Awaitility.await;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.Parity;
import ua.vtc.rozklad.core.calendar.Semester;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.catalog.Subgroup;
import ua.vtc.rozklad.core.catalog.Teacher;
import ua.vtc.rozklad.core.journal.internal.ColumnSync;
import ua.vtc.rozklad.core.journal.internal.GradebookService;
import ua.vtc.rozklad.core.journal.internal.SyncSummary;
import ua.vtc.rozklad.core.order.internal.draft.OrderDrafts;
import ua.vtc.rozklad.core.order.internal.publish.OrderPublication;
import ua.vtc.rozklad.core.shared.domain.ReasonCode;
import ua.vtc.rozklad.core.substitution.fixture.Parallel;
import ua.vtc.rozklad.core.substitution.fixture.ScheduleFixture;
import ua.vtc.rozklad.core.substitution.internal.change.ChangeCommands;
import ua.vtc.rozklad.core.substitution.internal.change.CreateChangeRequest;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonRepository;
import ua.vtc.rozklad.core.timetable.TemplateLesson;
import ua.vtc.rozklad.core.timetable.TimetableVersion;
import ua.vtc.rozklad.core.timetable.VersionSource;
import ua.vtc.rozklad.core.timetable.internal.publication.PublicationService;

/**
 * The column sync on real data: a published timetable gives every pair of 4КІ1 a LESSON column, published orders
 * (a replaced teacher, a cancelled pair, merged subgroups, an extra pair, a swap) change them through the in-process
 * {@code schedule.changed} listener, a republication links the columns again by their slot, and two syncs of one group
 * at once neither duplicate columns nor deadlock.
 */
@CoreIntegrationTest
class JournalSyncIT {

    private static final LocalDate MONDAY = LocalDate.of(2026, 10, 19);
    private static final LocalDate TUESDAY = MONDAY.plusDays(1);
    private static final LocalDate REPUBLISHED_FROM = LocalDate.of(2026, 11, 2);
    private static final Duration WAIT = Duration.ofSeconds(30);
    /**
     * Advisory lock of the group, the gradebooks FOR UPDATE, the lessons, the columns, the control periods of the
     * group with their stored configurations (lane 1-1a, one statement); nothing to write.
     */
    private static final long UNCHANGED_SYNC_BUDGET = 5;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private TestClock clock;

    @Autowired
    private PublicationService publication;

    @Autowired
    private ChangeCommands changeCommands;

    @Autowired
    private OrderDrafts drafts;

    @Autowired
    private OrderPublication orders;

    @Autowired
    private LessonRepository lessons;

    @Autowired
    private ColumnSync columnSync;

    @Autowired
    private GradebookService gradebookService;

    private MockMvc mvc;
    private ScheduleFixture fixture;
    private Semester semester;
    private StudentGroup ki41;
    private Teacher krentsin;
    private Teacher nepyivoda;
    private Teacher krysak;
    private Teacher mozharovska;
    private Teacher hanza;
    private Teacher prokopchuk;
    private Teacher pohosian;
    private Discipline stp;
    private Discipline ndks;
    private Discipline english;
    private Discipline opcz;
    private Discipline bzh;
    private Room room6;
    private Room room12;
    private Room room110;

    @BeforeEach
    void timetable() {
        // 01.10.2026: жовтневі розпорядження ще попереду, а з 02.11 можна перепублікувати розклад
        clock.stopAt(Instant.parse("2026-10-01T06:00:00Z"));
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new ScheduleFixture(transaction, entityManager, jdbc);
        semester = fixture.semester();
        ki41 = fixture.group("4КІ1", 4);
        transaction.executeWithoutResult(status -> {
            entityManager.persist(new Subgroup(ki41.getId(), 1));
            entityManager.persist(new Subgroup(ki41.getId(), 2));
        });
        krentsin = fixture.teacher("Кренцін М.Д.", "Кренцін");
        nepyivoda = fixture.teacher("Непийвода М.В.", "Непийвода");
        krysak = fixture.teacher("Крисак Л.В.", "Крисак Л.");
        mozharovska = fixture.teacher("Можаровська І.В.", "Можаровська");
        hanza = fixture.teacher("Ганза І.П.", "Ганза");
        prokopchuk = fixture.teacher("Прокопчук О.В.", "Прокопчук");
        pohosian = fixture.teacher("Погосян А.Г.", "Погосян");
        stp = fixture.discipline("СТП", "Сучасні технології проєктування");
        ndks = fixture.discipline("НДКС", "Надійність, діагностика та експлуатація комп'ютерних систем і мереж");
        english = fixture.discipline("Ін. мова", "Іноземна мова");
        opcz = fixture.discipline("ОПЦЗ", "Охорона праці та цивільний захист");
        bzh = fixture.discipline("БЖ", "Безпека життєдіяльності");
        room6 = fixture.room("6");
        room12 = fixture.room("12");
        room110 = fixture.room("110");
        fixture.load(semester, ki41, stp, 64, krentsin);
        fixture.load(semester, ki41, ndks, 32, nepyivoda);
        fixture.splitLoad(semester, ki41, english, 32, krysak, mozharovska);
        fixture.load(semester, ki41, opcz, 32, hanza);
        fixture.setting("substitution.approvalMode", "AUTO");
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void publicationAndOrdersKeepTheColumnsInStep() throws Exception {
        mvc.perform(post("/api/admin/journal/semesters/{id}/gradebooks", semester.getId()).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.gradebooks").value(4))
                .andExpect(jsonPath("$.sync.gradebooksCreated").value(4))
                .andExpect(jsonPath("$.sync.inserted").value(0));

        publication.publish(draftVersion(), ScheduleFixture.SEMESTER_START, "admin");

        long scheduled = scheduledLessons();
        assertThat(scheduled).isPositive();
        await().atMost(WAIT).untilAsserted(() -> assertThat(columnCount()).isEqualTo(scheduled));
        Col stpMonday = columnAt(stp, MONDAY, 1, 0);
        assertThat(stpMonday.teacherId()).isEqualTo(krentsin.getId());
        assertThat(stpMonday.origin()).isEqualTo("TEMPLATE");
        assertThat(stpMonday.state()).isEqualTo("ACTIVE");
        Col englishFirst = columnAt(english, MONDAY, 3, 1);
        Col englishSecond = columnAt(english, MONDAY, 3, 2);
        assertThat(englishFirst.teacherId()).isEqualTo(krysak.getId());
        assertThat(englishSecond.teacherId()).isEqualTo(mozharovska.getId());
        Col stpTuesday = columnAt(stp, TUESDAY, 3, 0);
        long gradebookRevision = revision(stp);

        Lesson stpLesson = lessonAt(MONDAY, 1, 0);
        Lesson ndksLesson = lessonAt(MONDAY, 2, 0);
        changeCommands.create(change(ChangeKind.REPLACE_TEACHER, MONDAY, 1, null, stpLesson.getId(), null,
                prokopchuk.getId(), null, null), "admin");
        changeCommands.create(change(ChangeKind.CANCEL, MONDAY, 2, null, ndksLesson.getId(), null, null, null,
                null), "admin");
        changeCommands.create(change(ChangeKind.MERGE_SUBGROUPS, MONDAY, 3, null, lessonAt(MONDAY, 3, 1).getId(),
                null, null, null, lessonAt(MONDAY, 3, 2).getId()), "admin");
        changeCommands.create(change(ChangeKind.ADDITIONAL, MONDAY, 5, 0, null, bzh.getId(), pohosian.getId(),
                room12.getId(), null), "admin");
        orders.publish(drafts.draftFor(MONDAY).id(), "admin");

        await().atMost(WAIT).untilAsserted(() -> assertThat(columnAtOrNull(bzh, MONDAY, 5, 0)).isNotNull());
        Col replaced = columnAt(stp, MONDAY, 1, 0);
        assertThat(replaced.id()).as("the same column, data kept").isEqualTo(stpMonday.id());
        assertThat(replaced.teacherId()).isEqualTo(prokopchuk.getId());
        assertThat(replaced.origin()).isEqualTo("CHANGE");
        assertThat(replaced.changeId()).isNotNull();
        assertThat(replaced.lessonId()).isNotEqualTo(stpLesson.getId())
                .isEqualTo(lessonAt(MONDAY, 1, 0).getId());
        assertThat(revision(stp)).isGreaterThan(gradebookRevision);
        assertThat(columnAtOrNull(ndks, MONDAY, 2, 0)).as("cancelled without entries").isNull();
        assertThat(columnAtOrNull(english, MONDAY, 3, 1)).isNull();
        assertThat(columnAtOrNull(english, MONDAY, 3, 2)).isNull();
        Col merged = columnAt(english, MONDAY, 3, 0);
        assertThat(merged.teacherId()).as("the partner teaches the merged pair").isEqualTo(mozharovska.getId());
        assertThat(merged.changeId()).isNotNull();
        Col additional = columnAt(bzh, MONDAY, 5, 0);
        assertThat(additional.origin()).isEqualTo("ADDITIONAL");
        assertThat(additional.teacherId()).isEqualTo(pohosian.getId());

        changeCommands.create(change(ChangeKind.SWAP, TUESDAY, 1, null, lessonAt(TUESDAY, 1, 0).getId(), null, null,
                null, lessonAt(TUESDAY, 3, 0).getId()), "admin");
        orders.publish(drafts.draftFor(TUESDAY).id(), "admin");

        await().atMost(WAIT).untilAsserted(() -> assertThat(columnAtOrNull(stp, TUESDAY, 3, 0)).isNull());
        Col moved = columnAt(stp, TUESDAY, 1, 0);
        assertThat(moved.id()).as("the swapped pair's column moved with its data").isEqualTo(stpTuesday.id());
        assertThat(moved.movedFromPair()).isEqualTo(3);
        assertThat(moved.origin()).isEqualTo("CHANGE");
        assertThat(columnAtOrNull(opcz, TUESDAY, 1, 0)).isNull();

        UUID stpBook = gradebookOf(stp);
        mvc.perform(post("/api/admin/journal/gradebooks/{id}/sync", stpBook).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.groups").value(1))
                .andExpect(jsonPath("$.inserted").value(0))
                .andExpect(jsonPath("$.relinked").value(0))
                .andExpect(jsonPath("$.moved").value(0))
                .andExpect(jsonPath("$.deleted").value(0));
        assertThat(columnCount()).isEqualTo(scheduledLessons());
    }

    /**
     * The journal started after the publication takes the lessons already there; a republication from 02.11
     * recreates the later lessons and the columns follow them by slot, keeping their ids.
     */
    @Test
    void republicationRelinksTheColumnsBySlot() throws Exception {
        publication.publish(draftVersion(), ScheduleFixture.SEMESTER_START, "admin");
        assertThat(columnCount()).as("no journal before the admin starts it").isZero();

        mvc.perform(post("/api/admin/journal/semesters/{id}/gradebooks", semester.getId()).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.gradebooks").value(4))
                .andExpect(jsonPath("$.sync.inserted").value((int) scheduledLessons()));
        LocalDate later = REPUBLISHED_FROM.plusWeeks(1);
        Col before = columnAt(stp, later, 1, 0);
        int total = columnCount();

        publication.publish(draftVersion(), REPUBLISHED_FROM, "admin");

        await().atMost(WAIT).untilAsserted(() -> assertThat(columnAt(stp, later, 1, 0).lessonId())
                .isNotEqualTo(before.lessonId()).isNotNull());
        Col after = columnAt(stp, later, 1, 0);
        assertThat(after.id()).isEqualTo(before.id());
        assertThat(after.lessonId()).isEqualTo(lessonAt(later, 1, 0).getId());
        assertThat(columnCount()).isEqualTo(total);
        mvc.perform(post("/api/admin/journal/semesters/{id}/gradebooks", semester.getId()).with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.sync.gradebooksCreated").value(0))
                .andExpect(jsonPath("$.sync.inserted").value(0))
                .andExpect(jsonPath("$.sync.relinked").value(0));
    }

    @Test
    void twoSyncsOfOneGroupNeitherDuplicateNorDeadlock() throws Exception {
        publication.publish(draftVersion(), ScheduleFixture.SEMESTER_START, "admin");
        long scheduled = scheduledLessons();

        List<Object> creations = Parallel.run(() -> gradebookService.createForSemester(semester.getId()),
                () -> gradebookService.createForSemester(semester.getId()));

        assertThat(creations).allSatisfy(result -> assertThat(result)
                .isInstanceOf(GradebookService.GradebookCreation.class));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM gradebook", Long.class)).isEqualTo(4);
        assertThat(columnCount()).isEqualTo(scheduled);

        jdbc.update("DELETE FROM journal_column");
        List<Object> syncs = Parallel.run(this::fullSync, this::fullSync);

        assertThat(syncs).allSatisfy(result -> assertThat(result).isInstanceOf(SyncSummary.class));
        assertThat(syncs).extracting(result -> ((SyncSummary) result).inserted())
                .containsExactlyInAnyOrder((int) scheduled, 0);
        assertThat(columnCount()).isEqualTo(scheduled);
        assertThat(finalColumns()).as("one semester final per gradebook").isEqualTo(4);
    }

    @Test
    void syncOfAnUnchangedGroupOnlyReads() {
        publication.publish(draftVersion(), ScheduleFixture.SEMESTER_START, "admin");
        gradebookService.createForSemester(semester.getId());

        // counted on this thread only: the journal.changed relay of the creation reads readers on its own thread
        SyncSummary[] summary = new SyncSummary[1];
        long statements = StatementCounter.count(() -> summary[0] = fullSync());

        assertThat(summary[0].inserted() + summary[0].relinked() + summary[0].deleted()).isZero();
        assertThat(statements).isLessThanOrEqualTo(UNCHANGED_SYNC_BUDGET);
    }

    /**
     * The event path commits each group on its own: the listener's transaction (here an outer one that rolls back)
     * neither holds the groups' locks to its end nor takes their columns with it.
     */
    @Test
    void aScheduleChangeCommitsEachGroupOnItsOwn() {
        publication.publish(draftVersion(), ScheduleFixture.SEMESTER_START, "admin");
        // слухач публікації працює асинхронно: чекаємо, поки він завершиться, щоб не перетнутися з ним
        await().atMost(WAIT).untilAsserted(() -> assertThat(jdbc.queryForObject("SELECT count(*) FROM "
                + "event_publication WHERE listener_id LIKE 'ua.vtc.rozklad.core.journal.%' "
                + "AND completion_date IS NULL", Long.class)).isZero());
        gradebookService.createForSemester(semester.getId());
        jdbc.update("DELETE FROM journal_column WHERE slot_date = ?", MONDAY);

        transaction.executeWithoutResult(status -> {
            SyncSummary summary = gradebookService.scheduleChanged(List.of(MONDAY), List.of(ki41.getId()));
            assertThat(summary.inserted()).isPositive();
            status.setRollbackOnly();
        });

        assertThat(jdbc.queryForObject("SELECT count(*) FROM journal_column WHERE slot_date = ?", Long.class,
                MONDAY)).isEqualTo(jdbc.queryForObject(
                "SELECT count(*) FROM lesson WHERE group_id = ? AND status = 'SCHEDULED' AND date = ?", Long.class,
                ki41.getId(), MONDAY));
    }

    @Test
    void adminEndpointsAnswer404ForUnknownIdsAnd403ForTeachers() throws Exception {
        mvc.perform(post("/api/admin/journal/semesters/{id}/gradebooks", UUID.randomUUID()).with(TestJwts.admin()))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:not-found"));
        mvc.perform(post("/api/admin/journal/gradebooks/{id}/sync", UUID.randomUUID()).with(TestJwts.admin()))
                .andExpect(status().isNotFound());
        mvc.perform(post("/api/admin/journal/semesters/{id}/gradebooks", semester.getId()).with(TestJwts.teacher()))
                .andExpect(status().isForbidden());
        assertThat(jdbc.queryForObject("SELECT count(*) FROM gradebook", Long.class)).isZero();
    }

    private SyncSummary fullSync() {
        return columnSync.sync(semester.getId(), ki41.getId(), semester.getStartsOn(), semester.getEndsOn(), Set.of());
    }

    /**
     * A draft version of 4КІ1: Monday СТП, НДКС and English in two subgroups; Tuesday ОПЦЗ and СТП, every week.
     */
    private UUID draftVersion() {
        return transaction.execute(status -> {
            TimetableVersion version = new TimetableVersion(semester.getId(), "Розклад 4КІ1", VersionSource.MANUAL);
            entityManager.persist(version);
            template(version, 1, 1, 0, stp, krentsin, room6);
            template(version, 1, 2, 0, ndks, nepyivoda, room6);
            template(version, 1, 3, 1, english, krysak, room110);
            template(version, 1, 3, 2, english, mozharovska, room12);
            template(version, 2, 1, 0, opcz, hanza, room6);
            template(version, 2, 3, 0, stp, krentsin, room6);
            return version.getId();
        });
    }

    private void template(TimetableVersion version, int weekday, int pair, int subgroup, Discipline discipline,
                          Teacher teacher, Room room) {
        TemplateLesson lesson = new TemplateLesson(version.getId(), weekday, pair, Parity.BOTH, ki41.getId(), subgroup,
                discipline.getId());
        lesson.setTeacherId(teacher.getId());
        lesson.setRoomId(room.getId());
        entityManager.persist(lesson);
    }

    private CreateChangeRequest change(ChangeKind kind, LocalDate date, int pair, Integer subgroup, UUID original,
                                       UUID discipline, UUID teacher, UUID room, UUID swap) {
        return new CreateChangeRequest(kind, date, pair, null, ki41.getId(), subgroup, original, discipline, teacher,
                room, swap, kind == ChangeKind.ADDITIONAL ? ReasonCode.OTHER : ReasonCode.ABSENT, null, null);
    }

    private Lesson lessonAt(LocalDate date, int pair, int subgroup) {
        return lessons.findAllByGroupIdAndDateBetweenOrderByDateAscPairNumberAsc(ki41.getId(), date, date).stream()
                .filter(lesson -> lesson.isScheduled() && lesson.getPairNumber() == pair
                        && lesson.getSubgroupNumber() == subgroup)
                .findFirst().orElseThrow();
    }

    private long scheduledLessons() {
        return jdbc.queryForObject("SELECT count(*) FROM lesson WHERE group_id = ? AND status = 'SCHEDULED'",
                Long.class, ki41.getId());
    }

    /** The pairs' columns: the system ones (the semester final of every gradebook, lane 3-1a) are left out. */
    private int columnCount() {
        return jdbc.queryForObject("SELECT count(*) FROM journal_column WHERE kind = 'LESSON'", Integer.class);
    }

    private int finalColumns() {
        return jdbc.queryForObject("SELECT count(*) FROM journal_column WHERE kind = 'SEMESTER_FINAL'",
                Integer.class);
    }

    private UUID gradebookOf(Discipline discipline) {
        return jdbc.queryForObject("SELECT id FROM gradebook WHERE discipline_id = ?", UUID.class, discipline.getId());
    }

    private long revision(Discipline discipline) {
        return jdbc.queryForObject("SELECT revision FROM gradebook WHERE discipline_id = ?", Long.class,
                discipline.getId());
    }

    private Col columnAt(Discipline discipline, LocalDate date, int pair, int subgroup) {
        Col column = columnAtOrNull(discipline, date, pair, subgroup);
        assertThat(column).as("column of %s on %s pair %d subgroup %d", discipline.getShortName(), date, pair,
                subgroup).isNotNull();
        return column;
    }

    private Col columnAtOrNull(Discipline discipline, LocalDate date, int pair, int subgroup) {
        return jdbc.query("""
                        SELECT c.* FROM journal_column c JOIN gradebook g ON g.id = c.gradebook_id
                        WHERE g.discipline_id = ? AND c.slot_date = ? AND c.slot_pair = ? AND c.subgroup_number = ?
                        """, JournalSyncIT::col, discipline.getId(), date, pair, subgroup)
                .stream().findFirst().orElse(null);
    }

    private static Col col(ResultSet row, int index) throws SQLException {
        return new Col(row.getObject("id", UUID.class), row.getObject("lesson_id", UUID.class),
                row.getString("lesson_origin"), row.getObject("teacher_id", UUID.class),
                row.getObject("change_id", UUID.class), row.getString("state"),
                row.getObject("moved_from_pair", Integer.class));
    }

    private record Col(UUID id, UUID lessonId, String origin, UUID teacherId, UUID changeId, String state,
                       Integer movedFromPair) {
    }
}
