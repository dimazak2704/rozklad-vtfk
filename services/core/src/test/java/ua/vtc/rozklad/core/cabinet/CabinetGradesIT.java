package ua.vtc.rozklad.core.cabinet;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.hasSize;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManager;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.sql.Timestamp;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors.JwtRequestPostProcessor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.WebApplicationContext;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.catalog.Discipline;
import ua.vtc.rozklad.core.contingent.StudentSubgroup;
import ua.vtc.rozklad.core.curator.CuratorFixture;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.GradeAverages;
import ua.vtc.rozklad.core.journal.JournalColumn;
import ua.vtc.rozklad.core.shared.domain.Ids;
import ua.vtc.rozklad.core.shared.security.Roles;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.StatementCounter;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.timetable.LessonOrigin;

/**
 * The student's own grades and absences over HTTP (ROADMAP 2-3a, S-05, S-06): only the signed-in student's cells,
 * never a classmate, a private comment or a hidden label; КП values and «як вийшла оцінка» as the grid computes
 * them; averages equal to the shared fixture {@code testdata/journal-averages.json}; another group's gradebook and a
 * column the student does not see are 404; absences in hours with excuses; a fixed SQL budget on a big journal.
 * Students have generated names only.
 */
@CoreIntegrationTest
class CabinetGradesIT {

    private static final long GRADES_BUDGET = 6;
    private static final long GRADEBOOK_BUDGET = 5;
    private static final long EXPLAIN_BUDGET = 3;
    private static final long ABSENCES_BUDGET = 7;
    private static final UUID ACCOUNT = UUID.fromString("a0000000-0000-4000-8000-0000000002a1");
    private static final UUID HALF_POINT = UUID.fromString("c2000000-0000-4000-8000-000000000001");
    private static final LocalDate OCT_5 = LocalDate.of(2026, 10, 5);
    private static final LocalDate OCT_6 = LocalDate.of(2026, 10, 6);
    private static final LocalDate OCT_12 = LocalDate.of(2026, 10, 12);
    private static final LocalDate OCT_19 = LocalDate.of(2026, 10, 19);
    private static final LocalDate NOV_2 = LocalDate.of(2026, 11, 2);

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

    private MockMvc mvc;
    private CuratorFixture fixture;
    private UUID me;
    private UUID classmate;
    private int customColumns;

    @BeforeEach
    void group() {
        clock.stopAt(CuratorFixture.NOW);
        mvc = ApiTestSupport.mockMvc(context);
        fixture = new CuratorFixture(transaction, entityManager, jdbc).create();
        List<UUID> students = fixture.students(fixture.group, 2);
        me = students.get(0);
        classmate = students.get(1);
        jdbc.update("UPDATE student SET account_id = ? WHERE id = ?", ACCOUNT, me);
        subgroup(me, 1);
        subgroup(classmate, 2);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        fixture.cleanUp();
        jdbc.update("DELETE FROM journal_mark WHERE id = ?", HALF_POINT);
    }

    @Test
    void theGradesListShowsOwnAveragesAndControlPeriodsOnly() throws Exception {
        UUID graded = fixture.lesson(fixture.stpBook, OCT_5, 1);
        UUID praised = fixture.lesson(fixture.stpBook, OCT_12, 1);
        UUID secret = fixture.lesson(fixture.stpBook, OCT_19, 1);
        UUID theirs = lesson(fixture.stpBook, NOV_2, 2, 2);
        UUID kp = controlPeriod(fixture.stpBook, 1, LocalDate.of(2026, 9, 1), LocalDate.of(2026, 10, 31));
        cell(graded, me, 5, null, null, false, null);
        cell(praised, me, 4, null, "Молодець, гарна відповідь", true, null);
        cell(secret, me, 3, null, "Приватна примітка викладача", false, null);
        cell(graded, classmate, 1, null, "Чужий коментар", true, null);
        cell(theirs, classmate, 2, null, null, false, null);
        cell(fixture.lesson(fixture.ndksBook, NOV_2, 1), me, 2, null, null, false, null);

        String body = within(GRADES_BUDGET, "/api/student/me/grades", jwt());
        JsonNode grades = json(body);

        assertThat(grades.at("/semester/id").asString()).isEqualTo(fixture.semester.getId().toString());
        assertThat(grades.at("/asOf").asString()).isEqualTo("2026-11-20");
        JsonNode disciplines = grades.get("disciplines");
        assertThat(disciplines).hasSize(2);
        // за назвою: «Налагодження…» перед «Сучасні…»
        assertThat(disciplines.get(0).at("/discipline/shortName").asString()).isEqualTo("НДКС");
        assertThat(disciplines.get(0).at("/summary/average").decimalValue()).isEqualByComparingTo("2");
        assertThat(disciplines.get(0).at("/summary/twos").asInt()).isEqualTo(1);
        JsonNode stp = disciplines.get(1);
        assertThat(stp.at("/gradebookId").asString()).isEqualTo(fixture.stpBook.toString());
        assertThat(stp.at("/group/code").asString()).isEqualTo("4КІ1");
        assertThat(stp.at("/scale/name").asString()).isEqualTo("FIVE");
        assertThat(stp.at("/summary/average").decimalValue()).isEqualByComparingTo("4.00");
        assertThat(stp.at("/summary/gradedCount").asInt()).isEqualTo(3);
        assertThat(stp.at("/summary/lastControlPeriod").decimalValue()).isEqualByComparingTo("4");
        assertThat(stp.at("/controlPeriods/0/columnId").asString()).isEqualTo(kp.toString());
        assertThat(stp.at("/controlPeriods/0/title").asString()).isEqualTo("КП1");
        assertThat(stp.at("/controlPeriods/0/value").decimalValue()).isEqualByComparingTo("4");
        assertThat(stp.at("/controlPeriods/0/status").asString()).isEqualTo("COMPUTED");
        assertThat(body).doesNotContain(classmate.toString(), "Приватна", "Чужий", "Молодець", "Прикладний",
                "Кренцін");
    }

    @Test
    void oneGradebookShowsVisibleColumnsPublicCommentsAndTheComputedControlPeriod() throws Exception {
        UUID graded = fixture.lesson(fixture.stpBook, OCT_5, 1);
        UUID praised = fixture.lesson(fixture.stpBook, OCT_12, 1);
        UUID secret = fixture.lesson(fixture.stpBook, OCT_19, 1);
        UUID theirs = lesson(fixture.stpBook, NOV_2, 2, 2);
        UUID hidden = fixture.lesson(fixture.stpBook, NOV_2, 3);
        UUID future = fixture.lesson(fixture.stpBook, LocalDate.of(2026, 11, 23), 1);
        UUID kp = controlPeriod(fixture.stpBook, 1, LocalDate.of(2026, 9, 1), LocalDate.of(2026, 10, 31));
        jdbc.update("UPDATE journal_column SET state = 'HIDDEN' WHERE id = ?", hidden);
        cell(graded, me, 5, null, null, false, null);
        cell(praised, me, 4, null, "Молодець, гарна відповідь", true, null);
        cell(secret, me, 3, null, "Приватна примітка викладача", false, null);
        cell(hidden, me, 1, null, null, false, null);
        cell(future, me, 2, null, null, false, null);
        cell(theirs, classmate, 2, null, null, false, null);

        String body = within(GRADEBOOK_BUDGET, "/api/student/me/grades/" + fixture.stpBook, jwt());
        JsonNode book = json(body);

        assertThat(book.at("/discipline/name").asString()).isEqualTo("Сучасні технології проєктування");
        List<String> ids = new ArrayList<>();
        book.get("columns").forEach(column -> ids.add(column.get("id").asString()));
        assertThat(ids).containsExactly(graded.toString(), praised.toString(), secret.toString(), kp.toString());
        assertThat(book.at("/columns/1/cell/comment").asString()).isEqualTo("Молодець, гарна відповідь");
        assertThat(book.at("/columns/2/cell/grade").asInt()).isEqualTo(3);
        assertThat(book.at("/columns/2/cell/comment").isNull()).isTrue();
        assertThat(book.at("/columns/3/kind").asString()).isEqualTo("CONTROL_PERIOD");
        assertThat(book.at("/columns/3/cell").isNull()).isTrue();
        assertThat(book.at("/columns/3/controlPeriod/value").decimalValue()).isEqualByComparingTo("4");
        assertThat(book.at("/columns/0/controlPeriod").isNull()).isTrue();
        assertThat(book.at("/summary/average").decimalValue()).isEqualByComparingTo("4.00");
        assertThat(body).doesNotContain("Приватна", classmate.toString(), theirs.toString(), hidden.toString(),
                future.toString());
    }

    @Test
    void howTheControlPeriodCameOutListsOwnSourcesTheRuleAndAHandSetValue() throws Exception {
        UUID five = fixture.lesson(fixture.stpBook, OCT_5, 1);
        UUID four = fixture.lesson(fixture.stpBook, OCT_12, 1);
        UUID absent = fixture.lesson(fixture.stpBook, OCT_19, 1);
        UUID extra = custom(fixture.stpBook, ColumnKind.MODULE, LocalDate.of(2026, 10, 20), false);
        UUID kp = controlPeriod(fixture.stpBook, 1, LocalDate.of(2026, 9, 1), LocalDate.of(2026, 10, 31));
        cell(five, me, 5, null, null, false, null);
        cell(four, me, 4, null, null, false, null);
        cell(absent, me, null, CuratorFixture.ABSENT, null, false, null);
        cell(extra, me, 2, null, null, false, null);
        cell(five, classmate, 1, null, null, false, null);

        String body = within(EXPLAIN_BUDGET, "/api/student/me/grades/%s/columns/%s/explain"
                .formatted(fixture.stpBook, kp), jwt());
        JsonNode explain = json(body);

        assertThat(explain.at("/counting").asString()).isEqualTo("CONTROL_PERIOD");
        JsonNode breakdown = explain.get("controlPeriod");
        assertThat(breakdown.at("/title").asString()).isEqualTo("КП1");
        assertThat(breakdown.at("/mode").asString()).isEqualTo("PERIOD_AUTO");
        assertThat(breakdown.at("/rounding").asString()).isEqualTo("HALF_UP");
        assertThat(breakdown.at("/status").asString()).isEqualTo("COMPUTED");
        assertThat(breakdown.at("/value").decimalValue()).isEqualByComparingTo("5");
        assertThat(breakdown.at("/formula").asString()).isEqualTo("(5 + 4) / 2 = 4,50 → 5");
        assertThat(breakdown.get("used")).hasSize(2);
        assertThat(breakdown.at("/skipped/0/columnId").asString()).isEqualTo(absent.toString());
        assertThat(breakdown.at("/skipped/0/note").asString()).isEqualTo("MARK_IGNORED");
        assertThat(breakdown.at("/excluded/0/columnId").asString()).isEqualTo(extra.toString());
        assertThat(breakdown.at("/excluded/0/note").asString()).isEqualTo("NOT_COUNTED");
        assertThat(body).doesNotContain(classmate.toString());

        cell(kp, me, 3, null, null, false, "Перескладання теми після хвороби");
        mvc.perform(get("/api/student/me/grades/%s/columns/%s/explain".formatted(fixture.stpBook, kp)).with(jwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.controlPeriod.status").value("OVERRIDDEN"))
                .andExpect(jsonPath("$.controlPeriod.overridden").value(true))
                .andExpect(jsonPath("$.controlPeriod.value").value(3))
                .andExpect(jsonPath("$.controlPeriod.computed").value(5))
                .andExpect(jsonPath("$.controlPeriod.overrideReason").value("Перескладання теми після хвороби"))
                .andExpect(jsonPath("$.column.controlPeriod.overridden").value(true));
        mvc.perform(get("/api/student/me/grades").with(jwt()))
                .andExpect(jsonPath("$.disciplines[1].summary.lastControlPeriod").value(3));

        mvc.perform(get("/api/student/me/grades/%s/columns/%s/explain".formatted(fixture.stpBook, five)).with(jwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.counting").value("COUNTED"))
                .andExpect(jsonPath("$.countedValue").value(5))
                .andExpect(jsonPath("$.controlPeriod").doesNotExist());
        mvc.perform(get("/api/student/me/grades/%s/columns/%s/explain".formatted(fixture.stpBook, absent))
                        .with(jwt()))
                .andExpect(jsonPath("$.counting").value("MARK_IGNORED"))
                .andExpect(jsonPath("$.mark.code").value("н"));
        mvc.perform(get("/api/student/me/grades/%s/columns/%s/explain".formatted(fixture.stpBook, extra)).with(jwt()))
                .andExpect(jsonPath("$.counting").value("COLUMN_NOT_COUNTED"));
    }

    @Test
    void anotherGroupsGradebookAndColumnsTheStudentDoesNotSeeAre404() throws Exception {
        UUID foreignBook = fixture.gradebook(fixture.otherGroup, fixture.stp);
        UUID foreignColumn = fixture.lesson(foreignBook, OCT_5, 1);
        UUID theirs = lesson(fixture.stpBook, NOV_2, 2, 2);
        UUID future = fixture.lesson(fixture.stpBook, LocalDate.of(2026, 11, 23), 1);
        UUID hidden = fixture.lesson(fixture.stpBook, NOV_2, 3);
        jdbc.update("UPDATE journal_column SET state = 'HIDDEN' WHERE id = ?", hidden);

        mvc.perform(get("/api/student/me/grades/" + foreignBook).with(jwt())).andExpect(status().isNotFound());
        mvc.perform(get("/api/student/me/grades/" + UUID.randomUUID()).with(jwt())).andExpect(status().isNotFound());
        for (String path : List.of(foreignBook + "/columns/" + foreignColumn,
                fixture.stpBook + "/columns/" + foreignColumn, fixture.stpBook + "/columns/" + theirs,
                fixture.stpBook + "/columns/" + future, fixture.stpBook + "/columns/" + hidden,
                fixture.stpBook + "/columns/" + UUID.randomUUID())) {
            mvc.perform(get("/api/student/me/grades/" + path + "/explain").with(jwt()))
                    .andExpect(status().isNotFound());
        }
    }

    @Test
    void absencesAreInHoursAndExcusedByTheMarkOrTheCuratorsExcuse() throws Exception {
        fixture.absent(fixture.stpBook, me, OCT_5, 1);
        fixture.absent(fixture.ndksBook, me, OCT_6, 1);
        fixture.absent(fixture.ndksBook, me, OCT_6, 2);
        fixture.absent(fixture.stpBook, classmate, OCT_5, 2);
        mvc.perform(post("/api/me/curator/groups/%s/excuses".formatted(fixture.group.getId()))
                        .with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"studentId": "%s", "from": "2026-10-06", "to": "2026-10-07", "reason": "MEDICAL",
                                 "note": "Особиста примітка куратора"}""".formatted(me)))
                .andExpect(status().isCreated());

        String body = within(ABSENCES_BUDGET, "/api/student/me/absences", jwt());
        JsonNode absences = json(body);

        assertThat(absences.at("/total/hours").asInt()).isEqualTo(6);
        assertThat(absences.at("/total/excusedHours").asInt()).isEqualTo(4);
        assertThat(absences.at("/total/unexcusedHours").asInt()).isEqualTo(2);
        assertThat(absences.at("/total/pairs").asInt()).isEqualTo(3);
        assertThat(absences.at("/byDiscipline/0/discipline/shortName").asString()).isEqualTo("НДКС");
        assertThat(absences.at("/byDiscipline/0/hours/excusedHours").asInt()).isEqualTo(4);
        assertThat(absences.at("/byMonth/0/month").asString()).isEqualTo("2026-10");
        assertThat(absences.get("items")).hasSize(3);
        assertThat(absences.at("/items/0/date").asString()).isEqualTo("2026-10-06");
        assertThat(absences.at("/items/0/pair").asInt()).isEqualTo(2);
        assertThat(absences.at("/items/0/excusedBy").asString()).isEqualTo("EXCUSE");
        assertThat(absences.at("/items/2/excusedBy").isNull()).isTrue();
        assertThat(absences.at("/excuses/0/reason").asString()).isEqualTo("MEDICAL");
        assertThat(body).doesNotContain("Особиста", classmate.toString());
    }

    @Test
    void noAbsencesIsAnEmptyPage() throws Exception {
        within(3, "/api/student/me/absences", jwt());
        mvc.perform(get("/api/student/me/absences").with(jwt()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.total.hours").value(0))
                .andExpect(jsonPath("$.items", hasSize(0)));
    }

    @Test
    void semestersAndAccountsAreChecked() throws Exception {
        mvc.perform(get("/api/student/me/grades").param("semesterId", UUID.randomUUID().toString()).with(jwt()))
                .andExpect(status().isNotFound());
        mvc.perform(get("/api/student/me/grades").param("semesterId", fixture.semester.getId().toString())
                        .with(jwt()))
                .andExpect(status().isOk());
        mvc.perform(get("/api/student/me/absences").with(TestJwts.user(UUID.randomUUID(), "student9",
                        Roles.STUDENT)))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCOUNT_NOT_LINKED_TO_STUDENT"));
        mvc.perform(get("/api/student/me/grades").with(fixture.curatorJwt())).andExpect(status().isForbidden());
        jdbc.update("UPDATE semester SET active = false");
        mvc.perform(get("/api/student/me/grades").with(jwt()))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("CABINET_NO_SEMESTER"));
        mvc.perform(get("/api/student/me/absences").with(jwt()))
                .andExpect(jsonPath("$.code").value("CABINET_NO_SEMESTER"));
    }

    /**
     * Every case of the shared fixture as one discipline of the student: the cabinet's summary equals the expected
     * numbers the teacher's grid and {@code GradeAverages} are tested against.
     */
    @Test
    void averagesEqualTheSharedTeacherFixture() throws Exception {
        clock.stopAt(Instant.parse("2026-12-25T08:00:00Z"));     // the fixture's latest КП is on 20.12
        jdbc.update("""
                INSERT INTO journal_mark (id, scope, code, meaning, average_mode, numeric_value, position, created_at,
                                          updated_at)
                VALUES (?, 'COLLEGE', 'зп', 'Половина балу', 'VALUE', 3.5, 90, now(), now())""", HALF_POINT);
        JsonNode averages = averagesFixture();
        JsonNode marks = averages.get("marks");
        List<String> names = new ArrayList<>();
        int index = 0;
        for (JsonNode testCase : averages.get("cases")) {
            index++;
            Discipline discipline = fixture.schedule.discipline("Ф" + index, "Фікстура %02d".formatted(index));
            UUID book = fixture.gradebook(fixture.group, discipline);
            int pair = 0;
            for (JsonNode cell : testCase.get("cells")) {
                pair++;
                ColumnKind kind = ColumnKind.valueOf(text(cell, "kind", "LESSON"));
                LocalDate date = LocalDate.parse(text(cell, "date", "2026-09-01"));
                boolean counts = !cell.has("countsInAverage") || cell.get("countsInAverage").asBoolean();
                UUID column = kind == ColumnKind.LESSON ? lesson(book, date, pair, 0)
                        : custom(book, kind, date, counts, cell.has("position") ? cell.get("position").asInt()
                        : 100 + pair);
                String state = text(cell, "state", "ACTIVE");
                if (!"ACTIVE".equals(state)) {
                    jdbc.update("UPDATE journal_column SET state = ? WHERE id = ?", state, column);
                }
                UUID mark = cell.hasNonNull("mark")
                        ? UUID.fromString(marks.get(cell.get("mark").asString()).get("id").asString()) : null;
                cell(column, me, cell.hasNonNull("grade") ? cell.get("grade").asInt() : null, mark,
                        text(cell, "comment", null), false, null);
            }
            names.add(testCase.get("name").asString());
        }

        JsonNode disciplines = json(within(GRADES_BUDGET, "/api/student/me/grades", jwt())).get("disciplines");
        // дисципліни «Фікстура NN» ідуть за абеткою після СТП і НДКС
        int caseIndex = 0;
        for (JsonNode testCase : averages.get("cases")) {
            caseIndex++;
            String name = "Фікстура %02d".formatted(caseIndex);
            JsonNode actual = null;
            for (JsonNode discipline : disciplines) {
                if (discipline.at("/discipline/name").asString().equals(name)) {
                    actual = discipline.get("summary");
                }
            }
            JsonNode expected = testCase.get("expected");
            String label = names.get(caseIndex - 1);
            assertThat(actual).as(label).isNotNull();
            if (expected.get("average").isNull()) {
                assertThat(actual.get("average").isNull()).as(label).isTrue();
            } else {
                assertThat(actual.get("average").decimalValue()).as(label)
                        .isEqualByComparingTo(new BigDecimal(expected.get("average").asString()));
            }
            assertThat(actual.get("gradedCount").asInt()).as(label).isEqualTo(expected.get("gradedCount").asInt());
            assertThat(actual.get("twos").asInt()).as(label).isEqualTo(expected.get("twos").asInt());
            assertThat(actual.get("notCertified").asInt()).as(label).isEqualTo(expected.get("notCertified").asInt());
            if (expected.get("lastControlPeriod").isNull()) {
                assertThat(actual.get("lastControlPeriod").isNull()).as(label).isTrue();
            } else {
                assertThat(actual.get("lastControlPeriod").decimalValue()).as(label)
                        .isEqualByComparingTo(new BigDecimal(expected.get("lastControlPeriod").asString()));
            }
        }
    }

    @Test
    void everyReadStaysWithinItsBudgetOnABigJournal() throws Exception {
        List<UUID> students = fixture.students(fixture.group, 28);
        students.add(me);
        students.add(classmate);
        jdbc.update("""
                INSERT INTO journal_column (id, gradebook_id, kind, subgroup_number, slot_date, slot_pair,
                                            lesson_origin, lesson_kind, teacher_id, online, state, position,
                                            counts_in_average, created_at, updated_at, version)
                SELECT gen_random_uuid(), g.id, 'LESSON', n % 3, DATE '2026-09-01' + (n / 8), n % 8 + 1, 'TEMPLATE',
                       'LECTURE', ?, false, 'ACTIVE', 0, true, now(), now(), 0
                FROM gradebook g CROSS JOIN generate_series(0, 199) n
                WHERE g.group_id = ?""", fixture.curator.getId(), fixture.group.getId());
        Timestamp now = Timestamp.from(CuratorFixture.NOW);
        jdbc.update("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, mark_id, comment,
                                           comment_public, updated_by, created_at, updated_at, version)
                SELECT gen_random_uuid(), c.gradebook_id, c.id, s.id,
                       CASE WHEN c.slot_pair % 4 = 0 THEN NULL ELSE 1 + c.slot_pair % 5 END,
                       CASE WHEN c.slot_pair % 4 = 0 THEN ?::uuid END, 'Коментар', c.slot_pair % 2 = 0,
                       'Кренцін М.Д.', ?, ?, 0
                FROM journal_column c JOIN gradebook g ON g.id = c.gradebook_id
                     CROSS JOIN unnest(?::uuid[]) AS s(id)
                WHERE g.group_id = ?""", CuratorFixture.ABSENT.toString(), now, now,
                students.stream().map(UUID::toString).toArray(String[]::new), fixture.group.getId());
        UUID kp = controlPeriod(fixture.stpBook, 1, LocalDate.of(2026, 9, 1), LocalDate.of(2026, 10, 31));
        controlPeriod(fixture.ndksBook, 1, LocalDate.of(2026, 9, 1), LocalDate.of(2026, 10, 31));
        mvc.perform(post("/api/me/curator/groups/%s/excuses".formatted(fixture.group.getId()))
                        .with(fixture.curatorJwt()).contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"studentId": "%s", "from": "2026-09-07", "to": "2026-09-09", "reason": "FAMILY"}"""
                                .formatted(me)))
                .andExpect(status().isCreated());

        JsonNode grades = json(within(GRADES_BUDGET, "/api/student/me/grades", jwt()));
        assertThat(grades.get("disciplines")).hasSize(2);
        assertThat(grades.at("/disciplines/1/controlPeriods/0/value").isNull()).isFalse();
        JsonNode book = json(within(GRADEBOOK_BUDGET, "/api/student/me/grades/" + fixture.stpBook, jwt()));
        book.get("columns").forEach(column -> assertThat(column.get("subgroupNumber").asInt()).isIn(0, 1));
        JsonNode explain = json(within(EXPLAIN_BUDGET, "/api/student/me/grades/%s/columns/%s/explain"
                .formatted(fixture.stpBook, kp), jwt()));
        assertThat(explain.at("/controlPeriod/used").size()).isPositive();
        JsonNode absences = json(within(ABSENCES_BUDGET, "/api/student/me/absences", jwt()));
        assertThat(absences.at("/total/excusedHours").asInt()).isPositive();
        assertThat(absences.at("/total/unexcusedHours").asInt()).isPositive();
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
        return JsonMapper.builder().build().readTree(body);
    }

    private static JwtRequestPostProcessor jwt() {
        return TestJwts.user(ACCOUNT, "student-test", Roles.STUDENT);
    }

    private void subgroup(UUID student, int number) {
        transaction.executeWithoutResult(status -> entityManager.persist(new StudentSubgroup(student,
                fixture.semester.getId(), fixture.group.getId(), null, number, fixture.semester.getStartsOn())));
    }

    private UUID lesson(UUID gradebookId, LocalDate date, int pair, int subgroup) {
        return transaction.execute(status -> {
            JournalColumn column = JournalColumn.lesson(gradebookId, date, pair, subgroup,
                    new JournalColumn.LessonLink(null, LessonOrigin.TEMPLATE, LessonKind.LECTURE,
                            fixture.curator.getId(), false, null));
            entityManager.persist(column);
            return column.getId();
        });
    }

    private UUID custom(UUID gradebookId, ColumnKind kind, LocalDate date, boolean counts) {
        return custom(gradebookId, kind, date, counts, 101 + customColumns++);
    }

    private UUID custom(UUID gradebookId, ColumnKind kind, LocalDate date, boolean counts, int position) {
        return transaction.execute(status -> {
            JournalColumn column = JournalColumn.custom(gradebookId, kind, 0, date, position);
            column.describe(kind.name(), null, date, position, 0, null, counts);
            entityManager.persist(column);
            return column.getId();
        });
    }

    /** A КП column at the period's end with the default configuration (every kind, half up, one grade). */
    private UUID controlPeriod(UUID gradebookId, int number, LocalDate from, LocalDate to) {
        UUID column = custom(gradebookId, ColumnKind.CONTROL_PERIOD, to, true, 200 + number);
        jdbc.update("""
                INSERT INTO control_period_config (column_id, gradebook_id, period_id, number, period_title, starts_on,
                                                   ends_on, created_at, updated_at)
                VALUES (?, ?, ?, ?, 'Контрольний період', ?, ?, now(), now())""", column, gradebookId, Ids.newId(),
                number, from, to);
        return column;
    }

    @SuppressWarnings("java:S107")
    private void cell(UUID columnId, UUID student, Integer grade, UUID markId, String comment, boolean commentPublic,
                      String overrideReason) {
        UUID gradebookId = jdbc.queryForObject("SELECT gradebook_id FROM journal_column WHERE id = ?", UUID.class,
                columnId);
        Timestamp now = Timestamp.from(CuratorFixture.NOW);
        jdbc.update("""
                INSERT INTO journal_entry (id, gradebook_id, column_id, student_id, grade, mark_id, comment,
                                           comment_public, override_reason, updated_by, created_at, updated_at,
                                           version)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Кренцін М.Д.', ?, ?, 0)""", Ids.newId(), gradebookId, columnId,
                student, grade, markId, comment, commentPublic, overrideReason, now, now);
    }

    private static String text(JsonNode node, String field, String fallback) {
        return node.hasNonNull(field) ? node.get(field).asString() : fallback;
    }

    /** The fixture at the repository root, found from the module directory Maven runs in. */
    private static JsonNode averagesFixture() throws Exception {
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve("testdata/journal-averages.json"))) {
            dir = dir.getParent();
        }
        assertThat(dir).as("testdata/journal-averages.json above the working directory").isNotNull();
        return json(Files.readString(dir.resolve("testdata/journal-averages.json"), StandardCharsets.UTF_8));
    }
}
