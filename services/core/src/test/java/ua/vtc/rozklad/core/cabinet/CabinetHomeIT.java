package ua.vtc.rozklad.core.cabinet;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.cabinet.internal.home.HomeService;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.Room;
import ua.vtc.rozklad.core.curator.CuratorFixture;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.shared.domain.ReasonCode;
import ua.vtc.rozklad.core.substitution.Change;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.Lesson;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * The role homes over HTTP on a real database (lane 3-6b): the teacher's day with the substitution, unmarked pairs
 * and the last day's journal, the curator's groups, the student's day and semester absences, the admin journal
 * overview, the error paths and the SQL budgets. The clock stands on Friday 2026-11-20 at 10:00 Kyiv: the first pair
 * (08:30–09:30) is over, the second (09:40–10:40) goes on. Students have generated names only.
 */
@CoreIntegrationTest
class CabinetHomeIT {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final LocalDate FRIDAY = CuratorFixture.TODAY;
    private static final LocalDate THURSDAY = FRIDAY.minusDays(1);
    private static final UUID STUDENT_ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-0000000000d1");
    private static final UUID LONELY_ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-0000000000d2");
    /**
     * The staff home: the caller's teacher (1); the teacher section (the schedule of a week: owner, calendar, bells,
     * lessons, change rows; the unmarked columns; the last day's fill) and the curator section (the curated groups,
     * the group's absences with the hours per pair, its excuses).
     */
    private static final long STAFF_BUDGET = 13;
    private static final long TEACHER_SECTION_BUDGET = 8;
    private static final long CURATOR_SECTION_BUDGET = 4;
    /** The student home: the student, the day's timeline and group schedule; the semester, absences, rule set. */
    private static final long STUDENT_BUDGET = 13;
    /** The overview: two fills, the unmarked columns, the bells, the groups, disciplines and teachers. */
    private static final long OVERVIEW_BUDGET = 9;

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private EntityManager entityManager;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private TestClock clock;

    @Autowired
    private HomeService homes;

    private MockMvc mvc;
    private CuratorFixture fixture;
    private Room room;
    private List<UUID> students;

    @BeforeEach
    void setUp() {
        clock.stopAt(CuratorFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
        room = fixture.schedule.room("204");
        students = fixture.students(fixture.group, 3);
        jdbc.update("UPDATE student SET account_id = ? WHERE id = ?", STUDENT_ACCOUNT, students.getFirst());
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void theTeacherHomeSaysTodaysPairsTheSubstitutionUnmarkedPairsAndYesterdaysJournal() throws Exception {
        teacherDay();

        JsonNode home = json(within(STAFF_BUDGET, "/api/me/home", fixture.curatorJwt()));

        assertThat(home.path("date").asString()).isEqualTo("2026-11-20");
        JsonNode teacher = home.path("teacher");
        assertThat(teacher.path("teacherId").asString()).isEqualTo(fixture.curator.getId().toString());
        assertThat(teacher.path("pairs").asInt()).isEqualTo(3);
        assertThat(teacher.path("changes").asInt()).isEqualTo(1);
        assertThat(teacher.path("unmarked").asInt()).isEqualTo(1);
        assertThat(teacher.path("next").path("pair").asInt()).isEqualTo(2);
        assertThat(teacher.path("next").path("ongoing").asBoolean()).isTrue();
        assertThat(teacher.path("next").path("startsAt").asString()).isEqualTo("09:40");
        assertThat(teacher.path("next").path("groups").get(0).asString()).isEqualTo("4КІ1");
        assertThat(teacher.path("next").path("room").asString()).isEqualTo("204");
        assertThat(teacher.path("lastDay").path("date").asString()).isEqualTo("2026-11-19");
        assertThat(teacher.path("lastDay").path("pairs").asInt()).isEqualTo(1);
        assertThat(teacher.path("lastDay").path("filledPairs").asInt()).isEqualTo(1);

        JsonNode group = home.path("curator").get(0);
        assertThat(home.path("curator")).hasSize(1);
        assertThat(group.path("code").asString()).isEqualTo("4КІ1");
        assertThat(group.path("absentStudents").asInt()).isEqualTo(2);
        assertThat(group.path("absentHours").asInt()).isEqualTo(4);
        assertThat(group.path("unexcusedStudents").asInt()).isEqualTo(1);

        long teacherStatements = StatementCounter.count(() -> homes.teacherSection(fixture.curator.getId(), FRIDAY,
                LocalTime.of(10, 0)));
        long curatorStatements = StatementCounter.count(() -> homes.curatorSection(fixture.curator.getId(), FRIDAY));
        assertThat(teacherStatements).as("teacher section").isLessThanOrEqualTo(TEACHER_SECTION_BUDGET);
        assertThat(curatorStatements).as("curator section").isLessThanOrEqualTo(CURATOR_SECTION_BUDGET);
    }

    @Test
    void aTeacherWhoCuratesNothingGetsNoCuratorSectionAndAnAdminWithoutTeacherAnEmptyHome() throws Exception {
        mvc.perform(get("/api/me/home").with(fixture.strangerJwt()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.teacher.pairs").value(0))
                .andExpect(jsonPath("$.teacher.next").doesNotExist())
                .andExpect(jsonPath("$.teacher.lastDay").doesNotExist())
                .andExpect(jsonPath("$.curator").isEmpty());

        mvc.perform(get("/api/me/home").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.date").value("2026-11-20"))
                .andExpect(jsonPath("$.teacher").doesNotExist())
                .andExpect(jsonPath("$.curator").isEmpty());

        mvc.perform(get("/api/me/home").with(student(STUDENT_ACCOUNT))).andExpect(status().isForbidden());
        mvc.perform(get("/api/me/home")).andExpect(status().isUnauthorized());
    }

    @Test
    void theStudentHomeSaysTodaysPairsAndTheSemesterAbsencesAgainstTheThresholds() throws Exception {
        UUID student = students.getFirst();
        fixture.schedule.lesson(fixture.semester, FRIDAY, 1, fixture.group, 0, fixture.stp, fixture.curator, room);
        fixture.schedule.lesson(fixture.semester, FRIDAY, 3, fixture.group, 0, fixture.ndks, fixture.curator, room);
        substitute(FRIDAY, 3, fixture.otherCurator.getId());
        // 22 години без поважної причини — поріг 20 перейдено; ще 2 години покриває довідка
        for (int i = 0; i < 11; i++) {
            fixture.absent(fixture.stpBook, student, LocalDate.of(2026, 10, 1).plusDays(i), 1);
        }
        fixture.absent(fixture.stpBook, student, LocalDate.of(2026, 11, 2), 1);
        excuse(student, LocalDate.of(2026, 11, 2));

        JsonNode home = json(within(STUDENT_BUDGET, "/api/student/me/home", student(STUDENT_ACCOUNT)));

        assertThat(home.path("date").asString()).isEqualTo("2026-11-20");
        assertThat(home.path("studyDay").asBoolean()).isTrue();
        assertThat(home.path("pairs").asInt()).isEqualTo(2);
        assertThat(home.path("changes").asInt()).isEqualTo(1);
        assertThat(home.path("unseenChanges").asInt()).isEqualTo(1);
        assertThat(home.path("firstStartsAt").asString()).isEqualTo("08:30");
        assertThat(home.path("lastEndsAt").asString()).isEqualTo("12:00");
        JsonNode absences = home.path("absences");
        assertThat(absences.path("from").asString()).isEqualTo("2026-09-01");
        assertThat(absences.path("to").asString()).isEqualTo("2026-11-20");
        assertThat(absences.path("hours").asInt()).isEqualTo(24);
        assertThat(absences.path("unexcusedHours").asInt()).isEqualTo(22);
        assertThat(absences.path("level").asString()).isEqualTo("WARN");
        assertThat(absences.path("warnHours").asInt()).isEqualTo(20);
        assertThat(absences.path("criticalHours").asInt()).isEqualTo(40);
    }

    @Test
    void aStudentWithoutPairsOrAbsencesGetsZerosAndAnUnlinkedStudentA403() throws Exception {
        mvc.perform(get("/api/student/me/home").with(student(STUDENT_ACCOUNT)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.pairs").value(0))
                .andExpect(jsonPath("$.firstStartsAt").doesNotExist())
                .andExpect(jsonPath("$.absences.hours").value(0))
                .andExpect(jsonPath("$.absences.level").value("NONE"));

        mvc.perform(get("/api/student/me/home").with(student(LONELY_ACCOUNT)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCOUNT_NOT_LINKED_TO_STUDENT"));
        mvc.perform(get("/api/student/me/home").with(fixture.curatorJwt())).andExpect(status().isForbidden());
    }

    @Test
    void theAdminOverviewShowsTheFillAndThePairsNobodyMarkedOnceTheyAreOver() throws Exception {
        teacherDay();
        // друга група: середа заповнена наполовину
        UUID otherBook = fixture.gradebook(fixture.otherGroup, fixture.stp);
        UUID otherStudent = fixture.students(fixture.otherGroup, 1).getFirst();
        fixture.cell(fixture.lesson(otherBook, FRIDAY.minusDays(2), 1), otherStudent, 5, null);
        fixture.lesson(otherBook, FRIDAY.minusDays(2), 2);

        JsonNode overview = json(within(OVERVIEW_BUDGET, "/api/admin/journal/overview", TestJwts.admin()));

        assertThat(overview.path("date").asString()).isEqualTo("2026-11-20");
        // сьогодні: 1 пара (порожня), 2 пара (порожня, ще йде), 3 пара з пропусками
        assertThat(overview.path("day").path("pairs").asInt()).isEqualTo(3);
        assertThat(overview.path("day").path("filledPairs").asInt()).isEqualTo(1);
        // тиждень — 13–19 листопада: четвер 4КІ1 (заповнено) і середа 4КІ2 (одна з двох)
        assertThat(overview.path("week").path("from").asString()).isEqualTo("2026-11-13");
        assertThat(overview.path("week").path("to").asString()).isEqualTo("2026-11-19");
        assertThat(overview.path("week").path("pairs").asInt()).isEqualTo(3);
        assertThat(overview.path("week").path("filledPairs").asInt()).isEqualTo(2);
        assertThat(overview.path("unmarkedTotal").asInt()).isEqualTo(1);
        JsonNode unmarked = overview.path("unmarked").get(0);
        assertThat(unmarked.path("pair").asInt()).isEqualTo(1);
        assertThat(unmarked.path("startsAt").asString()).isEqualTo("08:30");
        assertThat(unmarked.path("group").path("label").asString()).isEqualTo("4КІ1");
        assertThat(unmarked.path("discipline").path("label").asString()).isEqualTo("СТП");
        assertThat(unmarked.path("teacher").path("label").asString()).isEqualTo("Кренцін М.Д.");
        // 4КІ1 за тиждень заповнена повністю — її в списку немає
        JsonNode lowest = overview.path("lowestGroups");
        assertThat(lowest).hasSize(1);
        assertThat(lowest.get(0).path("group").path("label").asString()).isEqualTo("4КІ2");
        assertThat(lowest.get(0).path("filledPairs").asInt()).isEqualTo(1);

        // учора все, що не позначено, — без відмітки; завтра — нічого
        mvc.perform(get("/api/admin/journal/overview").param("date", "2026-11-18").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.unmarkedTotal").value(1))
                .andExpect(jsonPath("$.unmarked[0].group.label").value("4КІ2"));
        mvc.perform(get("/api/admin/journal/overview").param("date", "2026-11-23").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.day.pairs").value(0))
                .andExpect(jsonPath("$.unmarkedTotal").value(0));
    }

    @Test
    void theOverviewRefusesABadOrFarDateAndNonAdmins() throws Exception {
        mvc.perform(get("/api/admin/journal/overview").param("date", "2030-01-01").with(TestJwts.admin()))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/admin/journal/overview").param("date", "20-11-2026").with(TestJwts.admin()))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/admin/journal/overview").with(fixture.curatorJwt())).andExpect(status().isForbidden());
    }

    /**
     * Кренцін's schedule today: pairs 1 and 2 in 4КІ1 and pair 4 in 4КІ2 as a substitute for Непийвода; Thursday
     * pair 1. His journal columns: today pairs 1 and 2 empty, pair 3 with the absences of two students (one excused
     * by a curator's excuse); Thursday pair 1 filled.
     */
    private void teacherDay() {
        fixture.schedule.lesson(fixture.semester, THURSDAY, 1, fixture.group, 0, fixture.stp, fixture.curator, room);
        fixture.schedule.lesson(fixture.semester, FRIDAY, 1, fixture.group, 0, fixture.stp, fixture.curator, room);
        fixture.schedule.lesson(fixture.semester, FRIDAY, 2, fixture.group, 0, fixture.ndks, fixture.curator, room);
        fixture.schedule.lesson(fixture.semester, FRIDAY, 4, fixture.otherGroup, 0, fixture.stp, fixture.otherCurator,
                fixture.schedule.room("301"));
        substitute(FRIDAY, 4, fixture.curator.getId());

        fixture.cell(fixture.lesson(fixture.stpBook, THURSDAY, 1), students.get(0), 4, null);
        fixture.lesson(fixture.stpBook, FRIDAY, 1);
        fixture.lesson(fixture.ndksBook, FRIDAY, 2);
        fixture.absent(fixture.stpBook, students.get(0), FRIDAY, 3);
        fixture.absent(fixture.stpBook, students.get(1), FRIDAY, 3);
        excuse(students.get(1), FRIDAY);
    }

    /** What publishing an order does: the original lesson is cancelled, the new teacher's replacement takes its slot. */
    private void substitute(LocalDate date, int pair, UUID teacherId) {
        UUID originalId = jdbc.queryForObject("""
                SELECT id FROM lesson WHERE date = ? AND pair_number = ? AND status = 'SCHEDULED'""", UUID.class,
                date, pair);
        transaction.executeWithoutResult(tx -> {
            Lesson original = entityManager.find(Lesson.class, originalId);
            Change change = new Change(ChangeKind.REPLACE_TEACHER, date, pair, pair, original.getGroupId(), 0,
                    "admin");
            change.setOriginal(original.getId(), original.getDisciplineId(), original.getTeacherId(),
                    original.getRoomId());
            change.setReplacement(original.getDisciplineId(), teacherId, original.getRoomId());
            change.setReason(ReasonCode.ABSENT, null);
            change.setStatus(ChangeStatus.APPLIED);
            entityManager.persist(change);
            original.cancel();
            Lesson replacement = new Lesson(fixture.semester.getId(), date, pair, original.getGroupId(), 0,
                    original.getDisciplineId(), LessonOrigin.CHANGE);
            replacement.setTeacherId(teacherId);
            replacement.setRoom(original.getRoomId(), true);
            replacement.setChangeId(change.getId());
            entityManager.persist(replacement);
        });
    }

    private void excuse(UUID student, LocalDate date) {
        Timestamp now = Timestamp.from(CuratorFixture.NOW);
        jdbc.update("""
                INSERT INTO curator_excuse (id, student_id, group_id, date_from, date_to, reason, created_by, updated_by,
                                            created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, 'MEDICAL', 'Кренцін М.Д.', 'Кренцін М.Д.', ?, ?, 0)""", Ids.newId(), student, fixture.group.getId(), date, date,
                now, now);
    }

    private String within(long budget, String path, JwtRequestPostProcessor token) throws Exception {
        MvcResult[] result = new MvcResult[1];
        long statements = StatementCounter.count(() -> {
            try {
                result[0] = mvc.perform(get(path).with(token)).andExpect(status().isOk()).andReturn();
            } catch (Exception e) {
                throw new IllegalStateException(e);
            }
        });
        assertThat(statements).as("statements of %s", path).isLessThanOrEqualTo(budget);
        return result[0].getResponse().getContentAsString(StandardCharsets.UTF_8);
    }

    private static JsonNode json(String body) {
        return JSON.readTree(body);
    }

    private static JwtRequestPostProcessor student(UUID account) {
        return TestJwts.user(account, "student", "STUDENT");
    }
}
