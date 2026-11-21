package ua.vtc.rozklad.core.calendar.internal;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import jakarta.persistence.EntityManagerFactory;
import java.time.DayOfWeek;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.temporal.TemporalAdjusters;
import java.util.UUID;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.context.WebApplicationContext;
import ua.vtc.rozklad.core.calendar.CalendarQueries;
import ua.vtc.rozklad.core.catalog.ApiTestSupport;
import ua.vtc.rozklad.core.shared.time.TimeConfig;
import ua.vtc.rozklad.core.support.CoreIntegrationTest;
import ua.vtc.rozklad.core.support.TestClock;
import ua.vtc.rozklad.core.support.TestJwts;

/**
 * {@code GET /api/public/meta} reads the day once ({@link CalendarQueryService#moment}): the answer is the same as
 * the single-question methods give, and the request stays within its SQL budget. Meta opens every page of the
 * app (diploma PERFORMANCE.md), so a regression here slows down everything.
 */
@CoreIntegrationTest
class PublicMetaMomentIT {

    /**
     * Statements of one meta request (Hibernate statistics: repositories and the settings read). Measured 2026-11-21:
     * 23 with one lookup per question (lane 1f-3 baseline), 10 with one read of the day. Do not raise it to make the
     * test pass; find the extra query instead.
     */
    private static final long META_BUDGET = 10;

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private JdbcTemplate jdbc;

    @Autowired
    private CalendarQueryService queries;

    @Autowired
    private CalendarQueries calendar;

    @Autowired
    private TestClock clock;

    @Autowired
    private EntityManagerFactory entityManagerFactory;

    private MockMvc mvc;

    @BeforeEach
    void setUp() {
        mvc = ApiTestSupport.mockMvc(context);
    }

    @AfterEach
    void cleanUp() {
        clock.reset();
        ApiTestSupport.cleanDatabase(jdbc);
    }

    @Test
    void theMomentAnswersLikeTheSingleQuestions() throws Exception {
        LocalDate monday = LocalDate.now(TimeConfig.KYIV).with(TemporalAdjusters.next(DayOfWeek.MONDAY));
        UUID semester = semester(monday.minusDays(30), monday.plusDays(60));
        holiday(semester, monday.plusDays(7), monday.plusDays(8));

        // inside a pair, between pairs, before the first one, Saturday, holiday, outside every semester
        for (LocalDate date : new LocalDate[] {monday, monday.plusDays(5), monday.plusDays(7), monday.plusDays(90)}) {
            for (LocalTime time : new LocalTime[] {LocalTime.of(7, 0), LocalTime.of(9, 0), LocalTime.of(9, 35),
                    LocalTime.of(23, 0)}) {
                Instant instant = date.atTime(time).atZone(TimeConfig.KYIV).toInstant();
                CalendarQueryService.Moment moment = queries.moment(instant, date);
                String at = date + " " + time;
                assertThat(moment.semester()).as(at).isEqualTo(calendar.semesterOn(date).or(calendar::activeSemester));
                assertThat(moment.week()).as(at).isEqualTo(calendar.week(date));
                assertThat(moment.studyDay()).as(at).isEqualTo(calendar.isStudyDay(date));
                assertThat(moment.bellProfile()).as(at).isEqualTo(calendar.bellProfileOn(date));
                assertThat(moment.currentPair()).as(at).isEqualTo(calendar.currentPair(instant));
                assertThat(moment.nextPair()).as(at).isEqualTo(calendar.nextPair(instant));
            }
        }
        assertThat(queries.moment(monday.atTime(9, 0).atZone(TimeConfig.KYIV).toInstant(), monday).currentPair())
                .as("the fixture has a pair at 09:00 on a study Monday").isPresent();
    }

    @Test
    void anInstantOfAnotherDayStillGetsItsOwnPair() throws Exception {
        LocalDate monday = LocalDate.now(TimeConfig.KYIV).with(TemporalAdjusters.next(DayOfWeek.MONDAY));
        semester(monday.minusDays(30), monday.plusDays(60));
        Instant tuesdayMorning = monday.plusDays(1).atTime(9, 0).atZone(TimeConfig.KYIV).toInstant();

        CalendarQueryService.Moment moment = queries.moment(tuesdayMorning, monday);

        assertThat(moment.currentPair()).isEqualTo(calendar.currentPair(tuesdayMorning)).isPresent();
        assertThat(moment.week()).isEqualTo(calendar.week(monday));
    }

    @Test
    void metaStaysWithinItsQueryBudget() throws Exception {
        LocalDate monday = LocalDate.now(TimeConfig.KYIV).with(TemporalAdjusters.next(DayOfWeek.MONDAY));
        semester(monday.minusDays(30), monday.plusDays(60));
        clock.stopAt(monday.atTime(9, 0).atZone(TimeConfig.KYIV).toInstant());

        Statistics statistics = entityManagerFactory.unwrap(SessionFactory.class).getStatistics();
        boolean enabled = statistics.isStatisticsEnabled();
        statistics.setStatisticsEnabled(true);
        statistics.clear();
        try {
            mvc.perform(get("/api/public/meta"))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.today").value(monday.toString()))
                    .andExpect(jsonPath("$.studyDay").value(true))
                    .andExpect(jsonPath("$.currentPair.number").isNumber())
                    .andExpect(jsonPath("$.weekNumber").isNumber())
                    .andExpect(jsonPath("$.bellProfile.name").isString())
                    .andExpect(jsonPath("$.nextStudyDay.date").isString());
            assertThat(statistics.getPrepareStatementCount()).isLessThanOrEqualTo(META_BUDGET);
        } finally {
            statistics.setStatisticsEnabled(enabled);
        }
    }

    private UUID semester(LocalDate startsOn, LocalDate endsOn) throws Exception {
        return ApiTestSupport.id(mvc.perform(post("/api/admin/semesters").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"number":1,"startsOn":"%s","endsOn":"%s"}""".formatted(startsOn, endsOn)))
                .andExpect(status().isCreated())
                .andReturn());
    }

    private void holiday(UUID semester, LocalDate startsOn, LocalDate endsOn) throws Exception {
        mvc.perform(post("/api/admin/calendar-periods").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("""
                                {"semesterId":"%s","kind":"HOLIDAY","title":"Канікули","startsOn":"%s","endsOn":"%s",
                                 "scope":"ALL"}""".formatted(semester, startsOn, endsOn)))
                .andExpect(status().isCreated());
    }
}
