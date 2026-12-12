package ua.vtc.rozklad.core.cabinet;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.nio.charset.StandardCharsets;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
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
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.ChangeKind;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.core.cabinet.internal.notify.BotSummaryService;
import ua.vtc.rozklad.core.cabinet.internal.notify.StudentDigestService;
import ua.vtc.rozklad.core.cabinet.internal.notify.SubstitutionAudienceService;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleService;
import ua.vtc.rozklad.core.cabinet.internal.seen.CabinetNewsService;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.Discipline;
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
 * The student cabinet over HTTP on a real database (lane 2-3b): the own subgroup by date, substitutions and «нове»,
 * the calendar feed and its rotation, the digest that holds the visibility rules, the bot summary, the audience of a
 * published change and the SQL budgets. Students have generated names only.
 */
@CoreIntegrationTest
class CabinetScheduleIT {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final LocalDate MONDAY = LocalDate.of(2026, 11, 16);
    private static final LocalDate WEDNESDAY = MONDAY.plusDays(2);
    private static final LocalDate FRIDAY = CuratorFixture.TODAY;
    private static final UUID ACCOUNT_1 = UUID.fromString("ac000000-0000-4000-8000-0000000000b1");
    private static final UUID ACCOUNT_2 = UUID.fromString("ac000000-0000-4000-8000-0000000000b2");
    private static final UUID ACCOUNT_3 = UUID.fromString("ac000000-0000-4000-8000-0000000000b3");
    /**
     * The student's schedule of one week: one statement of the cabinet (timeline, change stamps, seen mark) plus the
     * group schedule of {@code ScheduleQueries} (owner, calendar, bells, lessons: five).
     */
    private static final long WEEK_BUDGET = 6;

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
    private StudentScheduleService schedules;

    @Autowired
    private StudentDigestService digests;

    @Autowired
    private BotSummaryService summaries;

    @Autowired
    private SubstitutionAudienceService audiences;

    @Autowired
    private CabinetNewsService news;

    private MockMvc mvc;
    private CuratorFixture fixture;
    private Discipline math;
    private Room room;
    private Room secondRoom;
    private ua.vtc.rozklad.core.catalog.Teacher secondTeacher;
    /** In subgroup 1 by default; for НДКС in subgroup 2 until Tuesday, then 1. Account 1. */
    private UUID first;
    /** In subgroup 2. Account 2. */
    private UUID second;
    /** In subgroup 1, without an account. */
    private UUID third;

    @BeforeEach
    void setUp() {
        clock.stopAt(CuratorFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
        math = fixture.schedule.discipline("ВМ", "Вища математика");
        room = fixture.schedule.room("204");
        secondRoom = fixture.schedule.room("205");
        secondTeacher = fixture.schedule.teacher("Зразковий І.В.", "Зразковий Іван");
        List<UUID> students = fixture.students(fixture.group, 3);
        first = students.get(0);
        second = students.get(1);
        third = students.get(2);
        account(first, ACCOUNT_1);
        account(second, ACCOUNT_2);
        LocalDate start = fixture.semester.getStartsOn();
        subgroup(first, null, 1, start, null);
        subgroup(first, fixture.ndks.getId(), 2, start, MONDAY.plusDays(1));
        subgroup(first, fixture.ndks.getId(), 1, WEDNESDAY, null);
        subgroup(second, null, 2, start, null);
        subgroup(third, null, 1, start, null);
        for (LocalDate date : List.of(MONDAY, WEDNESDAY, FRIDAY)) {
            lesson(date, 1, 0, math);
            lesson(date, 2, 1, fixture.stp);
            lesson(date, 2, 2, fixture.stp);
            lesson(date, 3, 1, fixture.ndks);
            lesson(date, 3, 2, fixture.ndks);
        }
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void theStudentSeesTheOwnSubgroupByDateAndTheSubstitution() throws Exception {
        UUID change = substitute(FRIDAY, 2, 1, fixture.stp, ChangeStatus.APPLIED);

        JsonNode week = json(mvc.perform(get("/api/student/me/schedule").with(student(ACCOUNT_1)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.from").value("2026-11-16"))
                .andExpect(jsonPath("$.days", hasSize(5)))
                .andExpect(jsonPath("$.unseenChanges").value(1))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8));

        JsonNode monday = week.path("days").get(0);
        assertThat(monday.path("group").path("code").asString()).isEqualTo("4КІ1");
        assertThat(lessons(monday)).containsExactly("1:ВМ:0", "2:СТП:1", "3:НДКС:2");
        assertThat(lessons(week.path("days").get(2))).containsExactly("1:ВМ:0", "2:СТП:1", "3:НДКС:1");
        JsonNode friday = week.path("days").get(4);
        JsonNode substituted = friday.path("lessons").valueStream()
                .filter(lesson -> "SUBSTITUTED".equals(lesson.path("kind").asString())).findFirst().orElseThrow();
        assertThat(substituted.path("kind").asString()).isEqualTo("SUBSTITUTED");
        assertThat(substituted.path("changed").asBoolean()).isTrue();
        assertThat(substituted.path("unseen").asBoolean()).isTrue();
        assertThat(substituted.path("changeId").asString()).isEqualTo(change.toString());
        assertThat(substituted.path("teacher").path("shortName").asString()).isEqualTo("Непийвода М.В.");

        // інша підгрупа заміни не бачить, а пару своєї підгрупи має як завжди
        JsonNode secondWeek = json(mvc.perform(get("/api/student/me/schedule").with(student(ACCOUNT_2)))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8));
        assertThat(lessons(secondWeek.path("days").get(4))).containsExactly("1:ВМ:0", "2:СТП:2", "3:НДКС:2");
        assertThat(secondWeek.path("unseenChanges").asInt()).isZero();

        mvc.perform(post("/api/student/me/seen/schedule").with(student(ACCOUNT_1)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(0));
        clock.stopAt(CuratorFixture.NOW.plusSeconds(60));
        mvc.perform(get("/api/student/me/schedule").with(student(ACCOUNT_1)))
                .andExpect(jsonPath("$.unseenChanges").value(0))
                .andExpect(jsonPath("$.seenAt").value("2026-11-20T08:00:00Z"))
                .andExpect(jsonPath("$.days[4].lessons[1].changed").value(true))
                .andExpect(jsonPath("$.days[4].lessons[1].unseen").value(false));
    }

    @Test
    void aTransferMidWeekSwitchesTheGroup() throws Exception {
        jdbc.update("UPDATE student_membership SET valid_to = ?, end_reason = 'TRANSFER' WHERE student_id = ?",
                MONDAY.plusDays(1), first);
        jdbc.update("""
                INSERT INTO student_membership (id, student_id, group_id, valid_from, reason, created_at, updated_at,
                                                version)
                VALUES (?, ?, ?, ?, 'TRANSFER', now(), now(), 0)""", Ids.newId(), first, fixture.otherGroup.getId(),
                WEDNESDAY);
        fixture.schedule.lesson(fixture.semester, WEDNESDAY, 4, fixture.otherGroup, 0, math, fixture.otherCurator,
                room);

        JsonNode week = json(mvc.perform(get("/api/student/me/schedule").with(student(ACCOUNT_1)))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8));

        assertThat(week.path("days").get(0).path("group").path("code").asString()).isEqualTo("4КІ1");
        assertThat(week.path("days").get(2).path("group").path("code").asString()).isEqualTo("4КІ2");
        assertThat(lessons(week.path("days").get(2))).containsExactly("4:ВМ:0");
    }

    @Test
    void theWeekStaysWithinItsStatementBudget() {
        substitute(FRIDAY, 2, 1, fixture.stp, ChangeStatus.APPLIED);
        long week = StatementCounter.count(() -> schedules.schedule(first, MONDAY, MONDAY.plusDays(6)));
        long month = StatementCounter.count(() -> schedules.schedule(first, MONDAY.minusDays(14),
                MONDAY.plusDays(16)));
        assertThat(week).as("statements of one week").isLessThanOrEqualTo(WEEK_BUDGET);
        assertThat(month).as("statements of a month vs a week (%d)", week).isEqualTo(week);
    }

    @Test
    void theCalendarFeedRotatesAndRevokes() throws Exception {
        JsonNode issued = json(mvc.perform(post("/api/student/me/calendar-token").with(student(ACCOUNT_1)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ETAG, "\"0\""))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8));
        String path = issued.path("path").asString();
        assertThat(jdbc.queryForObject("SELECT token_hash FROM cabinet_feed_token WHERE student_id = ?",
                String.class, first)).doesNotContain(issued.path("token").asString());

        String calendar = mvc.perform(get(path))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, "text/calendar;charset=UTF-8"))
                .andExpect(header().string("X-Robots-Tag", "noindex, nofollow"))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(calendar).contains("BEGIN:VCALENDAR", "X-WR-CALNAME:Мій розклад 4КІ1 — ВТФК",
                "SUMMARY:СТП (підгр. 1)", "SUMMARY:НДКС (підгр. 2)").doesNotContain("СТП (підгр. 2)", "BEGIN:VALARM");
        assertThat(calendar.split("BEGIN:VEVENT", -1)).hasSize(1 + 3 * 3);

        mvc.perform(get("/api/student/me/calendar-token").with(student(ACCOUNT_1)))
                .andExpect(jsonPath("$.active").value(true))
                .andExpect(jsonPath("$.version").value(0));
        mvc.perform(post("/api/student/me/calendar-token").header(HttpHeaders.IF_MATCH, "\"7\"")
                        .with(student(ACCOUNT_1)))
                .andExpect(status().isConflict());
        String rotated = json(mvc.perform(post("/api/student/me/calendar-token").header(HttpHeaders.IF_MATCH, "\"0\"")
                        .with(student(ACCOUNT_1)))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ETAG, "\"1\""))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8)).path("path").asString();

        mvc.perform(get(path)).andExpect(status().isNotFound());
        mvc.perform(get(rotated)).andExpect(status().isOk());

        jdbc.update("UPDATE student SET account_disabled_by = 'ADMIN', account_disabled_at = now() WHERE id = ?",
                first);
        mvc.perform(get(rotated)).andExpect(status().isNotFound());
        jdbc.update("UPDATE student SET account_disabled_by = NULL, account_disabled_at = NULL WHERE id = ?", first);

        mvc.perform(delete("/api/student/me/calendar-token").with(student(ACCOUNT_1)))
                .andExpect(status().isNoContent());
        mvc.perform(get(rotated)).andExpect(status().isNotFound());
        mvc.perform(get("/api/public/ics/not-a-token.ics")).andExpect(status().isNotFound());
        mvc.perform(get("/api/student/me/calendar-token").with(student(ACCOUNT_1)))
                .andExpect(jsonPath("$.active").value(false));
    }

    @Test
    void theDigestHoldsTheVisibilityRules() throws Exception {
        UUID column = fixture.lesson(fixture.stpBook, FRIDAY, 2);
        UUID hiddenColumn = fixture.lesson(fixture.stpBook, WEDNESDAY, 2);
        fixture.cell(column, first, 5, null);
        fixture.cell(hiddenColumn, first, 4, null);
        fixture.cell(column, second, 2, null);
        jdbc.update("UPDATE journal_entry SET comment = 'Приватна нотатка' WHERE column_id = ? AND student_id = ?",
                hiddenColumn, first);
        jdbc.update("UPDATE journal_entry SET comment = 'Добре оформлений звіт', comment_public = true "
                + "WHERE column_id = ? AND student_id = ?", column, first);
        Instant since = CuratorFixture.NOW.minusSeconds(3600);

        String body = mvc.perform(get("/api/internal/notify/students/{id}/digest", first)
                        .param("since", since.toString()).with(TestJwts.service()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accountId").value(ACCOUNT_1.toString()))
                .andExpect(jsonPath("$.entryCount").value(2))
                .andExpect(jsonPath("$.gradebooks", hasSize(1)))
                .andExpect(jsonPath("$.gradebooks[0].discipline.shortName").value("СТП"))
                .andExpect(jsonPath("$.gradebooks[0].group.code").value("4КІ1"))
                .andExpect(jsonPath("$.gradebooks[0].entries[0].grade").value(4))
                .andExpect(jsonPath("$.gradebooks[0].entries[0].comment").isEmpty())
                .andExpect(jsonPath("$.gradebooks[0].entries[1].grade").value(5))
                .andExpect(jsonPath("$.gradebooks[0].entries[1].comment").value("Добре оформлений звіт"))
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);
        assertThat(body).doesNotContain("Приватна нотатка", second.toString(), "Тестенко", "Прикладний");

        mvc.perform(get("/api/internal/notify/students/{id}/digest", first)
                        .param("since", CuratorFixture.NOW.toString()).with(TestJwts.service()))
                .andExpect(jsonPath("$.entryCount").value(0));
        mvc.perform(get("/api/internal/notify/students/{id}/digest", first)
                        .param("since", since.toString()).param("gradebookId", fixture.ndksBook.toString())
                        .with(TestJwts.service()))
                .andExpect(jsonPath("$.entryCount").value(0));
        mvc.perform(get("/api/internal/notify/students/{id}/digest", UUID.randomUUID())
                        .param("since", since.toString()).with(TestJwts.service()))
                .andExpect(status().isNotFound());

        long statements = StatementCounter.count(() -> digests.digest(first, since, List.of()));
        // студент, активний семестр, журнали семестру, по ≤ 4 на кожен із двох журналів, назви груп і дисциплін
        assertThat(statements).as("digest of two gradebooks").isLessThanOrEqualTo(1 + 1 + 4 + 2 * 4 + 2);
    }

    @Test
    void theBotSummaryAndTheNewsBadges() throws Exception {
        UUID column = fixture.lesson(fixture.stpBook, FRIDAY, 2);
        fixture.cell(column, first, 4, null);
        fixture.absent(fixture.ndksBook, first, WEDNESDAY, 3);

        mvc.perform(get("/api/internal/notify/students/{id}/bot-summary", first).with(TestJwts.service()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.date").value("2026-11-20"))
                .andExpect(jsonPath("$.group.code").value("4КІ1"))
                .andExpect(jsonPath("$.today.lessons", hasSize(3)))
                .andExpect(jsonPath("$.today.lessons[1].discipline").value("СТП"))
                .andExpect(jsonPath("$.today.lessons[1].subgroup").value(1))
                .andExpect(jsonPath("$.grades", hasSize(2)))
                .andExpect(jsonPath("$.grades[1].discipline").value("СТП"))
                .andExpect(jsonPath("$.grades[1].average").value(4))
                .andExpect(jsonPath("$.absences.hours").value(2))
                .andExpect(jsonPath("$.absences.unexcusedHours").value(2));
        mvc.perform(get("/api/internal/notify/students/{id}/bot-summary", UUID.randomUUID())
                        .with(TestJwts.service()))
                .andExpect(status().isNotFound());

        mvc.perform(get("/api/student/me/news").with(student(ACCOUNT_1)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.grades.unseen").value(1))
                .andExpect(jsonPath("$.absences.unseen").value(1))
                .andExpect(jsonPath("$.schedule.unseen").value(0))
                .andExpect(jsonPath("$.grades.seenAt").isEmpty());
        mvc.perform(post("/api/student/me/seen/grades").with(student(ACCOUNT_1))).andExpect(status().isOk());
        clock.stopAt(CuratorFixture.NOW.plusSeconds(60));
        mvc.perform(get("/api/student/me/news").with(student(ACCOUNT_1)))
                .andExpect(jsonPath("$.grades.unseen").value(0))
                .andExpect(jsonPath("$.absences.unseen").value(1));

        long statements = StatementCounter.count(() -> summaries.summary(first));
        assertThat(statements).as("bot summary").isLessThanOrEqualTo(20);
        // позначки, тиждень розкладу і дайджест двох журналів
        long newsStatements = StatementCounter.count(() -> news.news(first));
        assertThat(newsStatements).as("news of two gradebooks").isLessThanOrEqualTo(1 + WEEK_BUDGET + (1 + 1 + 4 + 2 * 4 + 2));
    }

    @Test
    void aPublishedChangeReachesOnlyItsSubgroupWithAccounts() throws Exception {
        UUID change = substitute(FRIDAY, 2, 1, fixture.stp, ChangeStatus.APPLIED);
        account(third, ACCOUNT_3);
        jdbc.update("UPDATE student SET account_disabled_by = 'LIFECYCLE', account_disabled_at = now() WHERE id = ?",
                third);

        mvc.perform(get("/api/internal/notify/substitutions/{id}/students", change).with(TestJwts.service()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("APPLIED"))
                .andExpect(jsonPath("$.group.code").value("4КІ1"))
                .andExpect(jsonPath("$.subgroupNumber").value(1))
                .andExpect(jsonPath("$.students", hasSize(1)))
                .andExpect(jsonPath("$.students[0].studentId").value(first.toString()))
                .andExpect(jsonPath("$.students[0].accountId").value(ACCOUNT_1.toString()));

        UUID wholeGroup = substitute(WEDNESDAY, 1, 0, math, ChangeStatus.APPLIED);
        assertThat(audiences.students(wholeGroup).students()).extracting(student -> student.accountId())
                .containsExactlyInAnyOrder(ACCOUNT_1, ACCOUNT_2);

        UUID draft = substitute(MONDAY, 1, 0, math, ChangeStatus.CONFIRMED);
        mvc.perform(get("/api/internal/notify/substitutions/{id}/students", draft).with(TestJwts.service()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status").value("CONFIRMED"))
                .andExpect(jsonPath("$.students").isEmpty());
        mvc.perform(get("/api/internal/notify/substitutions/{id}/students", UUID.randomUUID())
                        .with(TestJwts.service()))
                .andExpect(status().isNotFound());
    }

    private void account(UUID student, UUID account) {
        jdbc.update("UPDATE student SET account_id = ? WHERE id = ?", account, student);
    }

    private void subgroup(UUID student, UUID discipline, int number, LocalDate from, LocalDate to) {
        Timestamp now = Timestamp.from(CuratorFixture.NOW);
        jdbc.update("""
                INSERT INTO student_subgroup (id, student_id, semester_id, group_id, discipline_id, subgroup_number,
                                              valid_from, valid_to, created_at, updated_at, version)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)""", Ids.newId(), student, fixture.semester.getId(),
                fixture.group.getId(), discipline, number, from, to, now, now);
    }

    private Lesson lesson(LocalDate date, int pair, int subgroup, Discipline discipline) {
        // друга підгрупа в іншого викладача й в іншій аудиторії: слоти не перетинаються
        return fixture.schedule.lesson(fixture.semester, date, pair, fixture.group, subgroup, discipline,
                subgroup == 2 ? secondTeacher : fixture.curator, subgroup == 2 ? secondRoom : room);
    }

    /** What publishing an order does: the original is cancelled, a replacement by Непийвода takes its slot. */
    private UUID substitute(LocalDate date, int pair, int subgroup, Discipline discipline, ChangeStatus status) {
        UUID originalId = jdbc.queryForObject("""
                SELECT id FROM lesson WHERE group_id = ? AND date = ? AND pair_number = ? AND subgroup_number = ?
                  AND status = 'SCHEDULED'""", UUID.class, fixture.group.getId(), date, pair, subgroup);
        return transaction.execute(tx -> {
            Lesson original = entityManager.find(Lesson.class, originalId);
            Change change = new Change(ChangeKind.REPLACE_TEACHER, date, pair, pair, fixture.group.getId(), subgroup,
                    "admin");
            change.setOriginal(original.getId(), discipline.getId(), original.getTeacherId(), original.getRoomId());
            change.setReplacement(discipline.getId(), fixture.otherCurator.getId(), original.getRoomId());
            change.setReason(ReasonCode.ABSENT, null);
            change.setStatus(status);
            entityManager.persist(change);
            if (status == ChangeStatus.APPLIED) {
                original.cancel();
                Lesson replacement = new Lesson(fixture.semester.getId(), date, pair, fixture.group.getId(), subgroup,
                        discipline.getId(), LessonOrigin.CHANGE);
                replacement.setTeacherId(fixture.otherCurator.getId());
                replacement.setRoom(original.getRoomId(), true);
                replacement.setChangeId(change.getId());
                entityManager.persist(replacement);
            }
            return change.getId();
        });
    }

    /** {@code pair:discipline:subgroup} of the day's lessons that are not cancelled. */
    private static List<String> lessons(JsonNode day) {
        return day.path("lessons").valueStream()
                .filter(lesson -> !"CANCELLED".equals(lesson.path("kind").asString()))
                .map(lesson -> lesson.path("pair").asInt() + ":" + lesson.path("discipline").path("shortName")
                        .asString() + ":" + lesson.path("subgroup").asInt())
                .toList();
    }

    private static JsonNode json(String body) {
        return JSON.readTree(body);
    }

    private static JwtRequestPostProcessor student(UUID account) {
        return TestJwts.user(account, "student", "STUDENT");
    }
}
