package ua.vtc.rozklad.core.journal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.nullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import jakarta.persistence.EntityManagerFactory;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.StudentGroup;
import ua.vtc.rozklad.core.contingent.MembershipReason;
import ua.vtc.rozklad.core.contingent.Student;
import ua.vtc.rozklad.core.contingent.StudentMembership;
import ua.vtc.rozklad.core.journal.JournalColumn.LessonLink;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * {@code GET /api/me/journal/now} and {@code /today} on PostgreSQL (ROADMAP 1-2a, J-05): the current pair during a
 * pair, the next one between pairs, a stream of two groups and subgroups as one merged roster, the substitute's
 * scope, a fixed number of statements, and the round trip of the roll call through the batch endpoint. Friday
 * 20.11.2026, bells «2 зміни, 60 хв»: pair 2 is 09:40–10:40, pair 3 11:00–12:00.
 */
@CoreIntegrationTest
class NowServiceIT {

    /** Teacher, default bell profile, slots, roster with cells, marks (+ slack for the settings read). */
    private static final long NOW_BUDGET = 8;
    private static final Instant BETWEEN_PAIRS = Instant.parse("2026-11-20T08:50:00Z");
    private static final Instant EVENING = Instant.parse("2026-11-20T17:00:00Z");
    private static final LocalDate MONDAY = LocalDate.of(2026, 11, 23);
    private static final String ABSENT_MARK = "b1000000-0000-4000-8000-000000000001";
    private static final String LATE_MARK = "b1000000-0000-4000-8000-000000000002";

    @Autowired
    private WebApplicationContext context;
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
    @Autowired
    private JsonMapper json;

    private MockMvc mvc;
    private JournalFixture fixture;
    private List<UUID> students;
    private JournalColumn second;
    private JournalColumn third;

    @BeforeEach
    void pairs() {
        clock.stopAt(JournalFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new JournalFixture(transaction, entityManager, jdbc).create();
        students = fixture.students(3, fixture.semester.getStartsOn());
        second = fixture.lesson(JournalFixture.TODAY, 2, 0, fixture.owner, null);
        third = fixture.lesson(JournalFixture.TODAY, 3, 0, fixture.owner, null);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
    }

    @Test
    void duringAPairNowIsThatPairWithItsRosterAndCellsAndWritable() throws Exception {
        cell(second, students.get(1));

        now(fixture.ownerJwt(), null).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.date").value("2026-11-20"))
                .andExpect(jsonPath("$.pair.number").value(2))
                .andExpect(jsonPath("$.pair.state").value("CURRENT"))
                .andExpect(jsonPath("$.pair.startsAt").value("09:40"))
                .andExpect(jsonPath("$.pair.endsAt").value("10:40"))
                .andExpect(jsonPath("$.pair.lessons", hasSize(1)))
                .andExpect(jsonPath("$.pair.lessons[0].columnId").value(second.getId().toString()))
                .andExpect(jsonPath("$.pair.lessons[0].gradebookId").value(fixture.gradebookId.toString()))
                .andExpect(jsonPath("$.pair.lessons[0].role").value("OWNER"))
                .andExpect(jsonPath("$.pair.lessons[0].writable").value(true))
                .andExpect(jsonPath("$.pair.lessons[0].readOnlyReason").value(nullValue()))
                .andExpect(jsonPath("$.pair.lessons[0].group.code").value("4КІ1"))
                .andExpect(jsonPath("$.pair.lessons[0].discipline.shortName").value("СТП"))
                .andExpect(jsonPath("$.pair.lessons[0].entryCount").value(1))
                .andExpect(jsonPath("$.pair.students", hasSize(3)))
                .andExpect(jsonPath("$.pair.students[*].position", contains(1, 2, 3)))
                .andExpect(jsonPath("$.pair.students[*].student.id", contains(students.get(2).toString(),
                        students.get(1).toString(), students.get(0).toString())))
                .andExpect(jsonPath("$.pair.students[1].student.id").value(students.get(1).toString()))
                .andExpect(jsonPath("$.pair.students[1].entry.markId").value(ABSENT_MARK))
                .andExpect(jsonPath("$.pair.students[1].entry.version").value(0))
                .andExpect(jsonPath("$.pair.students[0].entry").value(nullValue()))
                .andExpect(jsonPath("$.pair.students[1].entry.columnId").value(second.getId().toString()))
                .andExpect(jsonPath("$.pair.students[1].group.code").value("4КІ1"))
                .andExpect(jsonPath("$.state").value("CURRENT"))
                .andExpect(jsonPath("$.pair.discipline.shortName").value("СТП"))
                .andExpect(jsonPath("$.pair.lessonKind").value("LECTURE"))
                .andExpect(jsonPath("$.pair.marks[?(@.code == 'н')].absence", contains(true)))
                .andExpect(jsonPath("$.pair.marks[?(@.code == 'н')].foreign", contains(false)));
    }

    @Test
    void betweenPairsNowIsTheNextPairNotYetWritable() throws Exception {
        clock.stopAt(BETWEEN_PAIRS);

        now(fixture.ownerJwt(), null).andExpect(status().isOk())
                .andExpect(jsonPath("$.pair.number").value(3))
                .andExpect(jsonPath("$.state").value("NEXT"))
                .andExpect(jsonPath("$.pair.state").value("NEXT"))
                .andExpect(jsonPath("$.pair.lessons[0].writable").value(false))
                .andExpect(jsonPath("$.pair.lessons[0].readOnlyReason").value("PAIR_NOT_STARTED"))
                .andExpect(jsonPath("$.pair.students", hasSize(3)));
    }

    @Test
    void afterTheLastPairNowLooksAheadAndWithNothingAheadThereIsNoPair() throws Exception {
        clock.stopAt(EVENING);
        now(fixture.ownerJwt(), null).andExpect(jsonPath("$.pair").value(nullValue()))
                .andExpect(jsonPath("$.state").value("NONE"));

        fixture.lesson(MONDAY, 1, 0, fixture.owner, null);
        now(fixture.ownerJwt(), null).andExpect(jsonPath("$.pair.date").value("2026-11-23"))
                .andExpect(jsonPath("$.pair.state").value("NEXT"));
    }

    @Test
    void aStreamOfTwoGroupsIsOneMergedRosterByGroupAndSubgroupColumnsListOnlyTheirStudents() throws Exception {
        StudentGroup other = fixture.schedule.group("4КІ2", 4);
        UUID otherGradebook = transaction.execute(status -> {
            Gradebook gradebook = new Gradebook(fixture.semester.getId(), other.getId(), fixture.stp.getId());
            entityManager.persist(gradebook);
            return gradebook.getId();
        });
        UUID guest = student(other, "Вигаданенко", "Ліна");
        JournalColumn streamed = lesson(otherGradebook, JournalFixture.TODAY, 2, 0, fixture.owner);
        // у своїй групі власник веде цю пару лише для підгрупи 1
        jdbc.update("UPDATE journal_column SET subgroup_number = 1 WHERE id = ?", second.getId());
        fixture.subgroup(students.get(0), 1);
        fixture.subgroup(students.get(1), 2);
        fixture.subgroup(students.get(2), 1);

        now(fixture.ownerJwt(), null).andExpect(status().isOk())
                .andExpect(jsonPath("$.pair.lessons", hasSize(2)))
                .andExpect(jsonPath("$.pair.lessons[*].group.code", contains("4КІ1", "4КІ2")))
                .andExpect(jsonPath("$.pair.lessons[0].subgroupNumber").value(1))
                .andExpect(jsonPath("$.pair.students[*].group.code", contains("4КІ1", "4КІ1", "4КІ2")))
                // номер у журналі групи за весь семестр: Зразкова 1, (Прикладний 2 — інша підгрупа), Тестенко 3
                .andExpect(jsonPath("$.pair.students[*].position", contains(1, 3, 1)))
                .andExpect(jsonPath("$.pair.students[*].subgroupNumber", contains(1, 1, null)))
                .andExpect(jsonPath("$.pair.students[2].student.id").value(guest.toString()))
                .andExpect(jsonPath("$.pair.students[2].columnId").value(streamed.getId().toString()))
                .andExpect(jsonPath("$.pair.students[2].gradebookId").value(otherGradebook.toString()))
                .andExpect(jsonPath("$.pair.students[?(@.student.id == '%s')]".formatted(students.get(1)))
                        .isEmpty());
    }

    @Test
    void aStudentWhoLeftBeforeThePairIsNotOnItsRoster() throws Exception {
        jdbc.update("""
                UPDATE student_membership SET valid_to = ?, end_reason = 'EXPEL' WHERE student_id = ?""",
                JournalFixture.TODAY.minusDays(1), students.get(0));

        now(fixture.ownerJwt(), null).andExpect(jsonPath("$.pair.students", hasSize(2)))
                .andExpect(jsonPath("$.pair.students[?(@.student.id == '%s')]".formatted(students.get(0)))
                        .isEmpty());
    }

    @Test
    void aSubstituteSeesOnlyTheirOwnPairAndNobodyElsesColumnIsRevealed() throws Exception {
        JournalColumn substituted = fixture.lesson(JournalFixture.TODAY, 1, 0, fixture.substitute, Ids.newId());

        // пара 1 (08:30–09:30) уже минула, тож заміна бачить лише її, відкриту за columnId
        now(fixture.substituteJwt(), null).andExpect(status().isOk())
                .andExpect(jsonPath("$.pair").value(nullValue()));
        now(fixture.substituteJwt(), substituted.getId()).andExpect(status().isOk())
                .andExpect(jsonPath("$.state").value("CURRENT"))
                .andExpect(jsonPath("$.pair.state").value("PAST"))
                .andExpect(jsonPath("$.pair.lessons", hasSize(1)))
                .andExpect(jsonPath("$.pair.lessons[0].role").value("SUBSTITUTE"))
                .andExpect(jsonPath("$.pair.lessons[0].writable").value(true))
                .andExpect(jsonPath("$.pair.students", hasSize(3)));

        // чужа пара не видна ні заміні, ні власнику, ні сторонньому: 404, а не 403
        now(fixture.substituteJwt(), second.getId()).andExpect(status().isNotFound());
        now(fixture.ownerJwt(), substituted.getId()).andExpect(status().isNotFound());
        now(fixture.strangerJwt(), second.getId()).andExpect(status().isNotFound());
        now(fixture.strangerJwt(), null).andExpect(jsonPath("$.pair").value(nullValue()));
        // власник не бачить пари, яку веде заміна
        today(fixture.ownerJwt()).andExpect(jsonPath("$.pairs[*].number", contains(2, 3)));
    }

    @Test
    void anotherTeachersMarkInARosterCellIsListedAsForeign() throws Exception {
        JournalColumn substituted = fixture.lesson(JournalFixture.TODAY, 1, 0, fixture.substitute, Ids.newId());
        UUID ownMark = Ids.newId();
        Timestamp at = Timestamp.from(JournalFixture.NOW);
        jdbc.update("""
                INSERT INTO journal_mark (id, scope, owner_teacher_id, code, meaning, average_mode, position,
                                          created_at, updated_at)
                VALUES (?, 'TEACHER', ?, 'хв', 'Хворів', 'IGNORE', 100, ?, ?)""", ownMark, fixture.owner.getId(),
                at, at);
        try {
            jdbc.update("""
                    INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, mark_id, updated_by,
                                               created_at, updated_at, version)
                    VALUES (?, ?, ?, ?, ?, 'Вигаданко О.П.', ?, ?, 0)""", Ids.newId(), fixture.gradebookId,
                    substituted.getId(), students.get(0), ownMark, at, at);

            now(fixture.substituteJwt(), substituted.getId()).andExpect(status().isOk())
                    .andExpect(jsonPath("$.pair.marks[?(@.code == 'хв')].foreign", contains(true)))
                    .andExpect(jsonPath("$.pair.marks[?(@.code == 'н')].foreign", contains(false)));
            // власник бачить свою позначку як свою
            now(fixture.ownerJwt(), null)
                    .andExpect(jsonPath("$.pair.marks[?(@.code == 'хв')].foreign", contains(false)));
        } finally {
            jdbc.update("DELETE FROM journal_entry WHERE mark_id = ?", ownMark);
            jdbc.update("DELETE FROM journal_mark WHERE id = ?", ownMark);
        }
    }

    @Test
    void aSubstitutesExpiredPairIsGone() throws Exception {
        JournalColumn old = fixture.lesson(JournalFixture.TODAY.minusDays(15), 1, 0, fixture.substitute,
                Ids.newId());

        now(fixture.substituteJwt(), old.getId()).andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").isNotEmpty());
    }

    @Test
    void anAccountWithoutATeacherHasNoPairs() throws Exception {
        now(TestJwts.admin(), null).andExpect(status().isOk())
                .andExpect(jsonPath("$.pair").value(nullValue()))
                .andExpect(jsonPath("$.state").value("NONE"));
        today(TestJwts.admin()).andExpect(jsonPath("$.pairs").isEmpty());
        now(TestJwts.admin(), second.getId()).andExpect(status().isNotFound());
    }

    @Test
    void anOrphanedOrHiddenColumnIsNoPair() throws Exception {
        jdbc.update("UPDATE journal_column SET state = 'HIDDEN' WHERE id = ?", second.getId());

        now(fixture.ownerJwt(), null).andExpect(jsonPath("$.pair.number").value(3));
        now(fixture.ownerJwt(), second.getId()).andExpect(status().isNotFound());
    }

    @Test
    void todayListsThePairsWithTheirStateAndWhetherAttendanceIsTaken() throws Exception {
        JournalColumn first = fixture.lesson(JournalFixture.TODAY, 1, 0, fixture.owner, null);
        cell(first, students.get(0));
        fixture.lesson(MONDAY, 1, 0, fixture.owner, null);

        today(fixture.ownerJwt()).andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.pairs[*].number", contains(1, 2, 3)))
                .andExpect(jsonPath("$.pairs[*].state", contains("PAST", "CURRENT", "NEXT")))
                .andExpect(jsonPath("$.pairs[*].attendanceTaken", contains(true, false, false)))
                .andExpect(jsonPath("$.pairs[*].studentCount", contains(3, 3, 3)))
                .andExpect(jsonPath("$.pairs[*].absentCount", contains(1, 0, 0)))
                .andExpect(jsonPath("$.pairs[0].discipline.shortName").value("СТП"))
                .andExpect(jsonPath("$.pairs[2].lessons[0].readOnlyReason").value("PAIR_NOT_STARTED"))
                .andExpect(jsonPath("$.pairs[0].lessons[0].entryCount").value(1));
    }

    @Test
    void aStreamWithManyStudentsReadsWithinTheStatementBudget() throws Exception {
        fixture.students(30, fixture.semester.getStartsOn());
        StudentGroup other = fixture.schedule.group("4КІ2", 4);
        UUID otherGradebook = transaction.execute(status -> {
            Gradebook gradebook = new Gradebook(fixture.semester.getId(), other.getId(), fixture.stp.getId());
            entityManager.persist(gradebook);
            return gradebook.getId();
        });
        for (int i = 0; i < 25; i++) {
            student(other, "Пробненко" + i, "Олег");
        }
        lesson(otherGradebook, JournalFixture.TODAY, 2, 0, fixture.owner);
        for (UUID student : students) {
            cell(second, student);
        }

        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean enabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        try {
            now(fixture.ownerJwt(), null).andExpect(status().isOk())
                    .andExpect(jsonPath("$.pair.students", hasSize(58)));
            assertThat(statistics.getPrepareStatementCount()).isLessThanOrEqualTo(NOW_BUDGET);
            statistics.clear();
            today(fixture.ownerJwt()).andExpect(status().isOk());
            assertThat(statistics.getPrepareStatementCount()).isLessThanOrEqualTo(NOW_BUDGET);
        } finally {
            statistics.setStatisticsEnabled(enabled);
        }
    }

    @Test
    void theRollCallRoundTripsThroughTheBatchEndpointWithTheVersionsItRead() throws Exception {
        // у списку пари студенти за прізвищем: Зразкова (2), Прикладний (1), Тестенко (0)
        cell(second, students.get(2));
        JsonNode pair = json.readTree(now(fixture.ownerJwt(), null).andReturn().getResponse()
                .getContentAsString()).get("pair");
        JsonNode target = pair.get("lessons").get(0);
        JsonNode marked = pair.get("students").get(0);
        JsonNode empty = pair.get("students").get(1);
        String ops = """
                {"opId":"%s","columnId":"%s","studentId":"%s","baseVersion":%d,"markCode":"в"},
                {"opId":"%s","columnId":"%s","studentId":"%s","markCode":"н"}""".formatted(
                Ids.newId(), marked.get("columnId").asString(), marked.get("student").get("id").asString(),
                marked.get("entry").get("version").asLong(),
                Ids.newId(), empty.get("columnId").asString(), empty.get("student").get("id").asString());

        mvc.perform(post("/api/me/journal/gradebooks/{id}/entries/batch", target.get("gradebookId").asString())
                        .with(fixture.ownerJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":false,\"source\":\"PHONE\",\"ops\":[%s]}".formatted(ops)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.results[*].status", contains("APPLIED", "APPLIED")));

        now(fixture.ownerJwt(), null)
                .andExpect(jsonPath("$.pair.students[0].entry.markId").value(LATE_MARK))
                .andExpect(jsonPath("$.pair.students[0].entry.version").value(1))
                .andExpect(jsonPath("$.pair.students[1].entry.markId").value(ABSENT_MARK))
                .andExpect(jsonPath("$.pair.lessons[0].revision").value(target.get("revision").asLong() + 1))
                .andExpect(jsonPath("$.pair.lessons[0].entryCount").value(2));
    }

    private ResultActions now(JwtRequestPostProcessor jwt, UUID columnId) throws Exception {
        var request = get("/api/me/journal/now").with(jwt);
        if (columnId != null) {
            request.param("columnId", columnId.toString());
        }
        return mvc.perform(request);
    }

    private ResultActions today(JwtRequestPostProcessor jwt) throws Exception {
        return mvc.perform(get("/api/me/journal/today").with(jwt));
    }

    private JournalColumn lesson(UUID gradebookId, LocalDate date, int pair, int subgroup,
                                 ua.vtc.rozklad.core.catalog.Teacher teacher) {
        return transaction.execute(status -> {
            JournalColumn column = JournalColumn.lesson(gradebookId, date, pair, subgroup,
                    new LessonLink(null, LessonOrigin.TEMPLATE, LessonKind.LECTURE, teacher.getId(), false, null));
            entityManager.persist(column);
            return column;
        });
    }

    private UUID student(StudentGroup group, String lastName, String firstName) {
        return transaction.execute(status -> {
            Student student = new Student(lastName, firstName, null);
            entityManager.persist(student);
            entityManager.persist(new StudentMembership(student.getId(), group.getId(),
                    fixture.semester.getStartsOn(), MembershipReason.ENROLL, null));
            return student.getId();
        });
    }

    /** An «н» in the student's cell of the column (version 0). */
    private void cell(JournalColumn column, UUID student) {
        Timestamp at = Timestamp.from(JournalFixture.NOW);
        jdbc.update("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, mark_id, updated_by, created_at,
                                           updated_at, version)
                VALUES (?, ?, ?, ?, ?::uuid, 'Вигаданко О.П.', ?, ?, 0)""", Ids.newId(), column.getGradebookId(),
                column.getId(), student, ABSENT_MARK, at, at);
    }
}
