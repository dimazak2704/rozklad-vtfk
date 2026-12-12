package ua.vtc.rozklad.core.cabinet.web;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ProblemDetail;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.convention.TestBean;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.ErrorResponseException;
import ua.vtc.rozklad.core.cabinet.internal.CabinetProblems;
import ua.vtc.rozklad.core.cabinet.internal.ics.CalendarTokenService;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleDtos.StudentScheduleDto;
import ua.vtc.rozklad.core.cabinet.internal.schedule.StudentScheduleService;
import ua.vtc.rozklad.core.cabinet.internal.seen.CabinetNewsService;
import ua.vtc.rozklad.core.cabinet.internal.seen.CabinetSeenStore;
import ua.vtc.rozklad.core.cabinet.internal.seen.SeenArea;
import ua.vtc.rozklad.core.contingent.CurrentStudent;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/**
 * The student's schedule endpoints over MockMvc: the default week and the range rules, the scoping to the signed-in
 * student, the seen areas, and the calendar address with its version.
 */
@WebMvcTest(StudentScheduleController.class)
@Import(WebSliceTestConfiguration.class)
class StudentScheduleControllerTest {

    private static final UUID ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-000000000001");
    private static final UUID STUDENT = UUID.fromString("5a1d0000-0000-4000-8000-000000000001");

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private CurrentStudent currentStudent;

    @MockitoBean
    private StudentScheduleService schedules;

    @MockitoBean
    private CabinetNewsService news;

    @MockitoBean
    private CabinetSeenStore seen;

    @MockitoBean
    private CalendarTokenService tokens;

    @TestBean
    private Clock clock;

    /** Friday 20.11.2026, 10:00 in Kyiv. */
    static Clock clock() {
        return Clock.fixed(Instant.parse("2026-11-20T08:00:00Z"), ZoneId.of("Europe/Kyiv"));
    }

    @Test
    void withoutDatesItIsTheCurrentWeekOfTheSignedInStudent() throws Exception {
        given(currentStudent.requireStudentId()).willReturn(STUDENT);
        LocalDate monday = LocalDate.of(2026, 11, 16);
        given(schedules.schedule(STUDENT, monday, monday.plusDays(6)))
                .willReturn(new StudentScheduleDto(monday, monday.plusDays(6), null, 0, List.of()));

        mockMvc.perform(get("/api/student/me/schedule").with(student()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache, private"))
                .andExpect(jsonPath("$.from").value("2026-11-16"))
                .andExpect(jsonPath("$.to").value("2026-11-22"));
    }

    @Test
    void theRangeIsValidated() throws Exception {
        given(currentStudent.requireStudentId()).willReturn(STUDENT);
        mockMvc.perform(get("/api/student/me/schedule").param("from", "2026-11-20").param("to", "2026-11-19")
                        .with(student()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("to"));
        mockMvc.perform(get("/api/student/me/schedule").param("from", "2026-11-01").param("to", "2026-12-02")
                        .with(student()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("to"));
        mockMvc.perform(get("/api/student/me/schedule").param("from", "завтра").with(student()))
                .andExpect(status().isBadRequest());
        then(schedules).shouldHaveNoInteractions();
    }

    @Test
    void aStudentAccountWithoutAStudentIs403() throws Exception {
        ProblemDetail body = ProblemDetail.forStatusAndDetail(HttpStatus.FORBIDDEN, "Обліковий запис не пов'язано");
        body.setProperty("code", CurrentStudent.NOT_LINKED);
        given(currentStudent.requireStudentId())
                .willThrow(new ErrorResponseException(HttpStatus.FORBIDDEN, body, null));

        mockMvc.perform(get("/api/student/me/schedule").with(student()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value(CurrentStudent.NOT_LINKED));
        then(schedules).shouldHaveNoInteractions();
    }

    @Test
    void staffAndGuestsAreRefused() throws Exception {
        mockMvc.perform(get("/api/student/me/schedule")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/student/me/schedule").with(TestJwts.teacher())).andExpect(status().isForbidden());
        mockMvc.perform(post("/api/student/me/calendar-token").with(TestJwts.admin()))
                .andExpect(status().isForbidden());
        then(currentStudent).shouldHaveNoInteractions();
    }

    @Test
    void anAreaIsMarkedSeenAndAnUnknownOneIs404() throws Exception {
        given(currentStudent.requireStudentId()).willReturn(STUDENT);
        given(seen.markSeen(STUDENT, SeenArea.GRADES))
                .willReturn(new CabinetSeenStore.Mark(Instant.parse("2026-11-20T08:00:00Z"), 2));

        mockMvc.perform(post("/api/student/me/seen/grades").with(student()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.area").value("GRADES"))
                .andExpect(jsonPath("$.seenAt").value("2026-11-20T08:00:00Z"))
                .andExpect(jsonPath("$.version").value(2));
        mockMvc.perform(post("/api/student/me/seen/rating").with(student()))
                .andExpect(status().isNotFound());
    }

    @Test
    void theCalendarAddressIsIssuedOnceWithItsVersion() throws Exception {
        given(currentStudent.requireStudentId()).willReturn(STUDENT);
        given(tokens.issue(STUDENT, null)).willReturn(new CalendarTokenService.IssuedToken("t".repeat(43),
                "/api/public/ics/" + "t".repeat(43) + ".ics", Instant.parse("2026-11-20T08:00:00Z"), 0));
        given(tokens.state(STUDENT)).willReturn(new CalendarTokenService.TokenState(true,
                Instant.parse("2026-11-20T08:00:00Z"), 0L));

        mockMvc.perform(post("/api/student/me/calendar-token").with(student()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ETAG, "\"0\""))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-store"))
                .andExpect(jsonPath("$.path").value("/api/public/ics/" + "t".repeat(43) + ".ics"));
        mockMvc.perform(get("/api/student/me/calendar-token").with(student()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ETAG, "\"0\""))
                .andExpect(jsonPath("$.active").value(true))
                .andExpect(jsonPath("$.token").doesNotExist());
    }

    @Test
    void aStaleVersionIs409AndABadOneIs400() throws Exception {
        given(currentStudent.requireStudentId()).willReturn(STUDENT);
        given(tokens.issue(STUDENT, 3L)).willThrow(CabinetProblems.calendarTokenChanged());

        mockMvc.perform(post("/api/student/me/calendar-token").header(HttpHeaders.IF_MATCH, "\"3\"")
                        .with(student()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value(CabinetProblems.CALENDAR_TOKEN_CHANGED));
        mockMvc.perform(delete("/api/student/me/calendar-token").header(HttpHeaders.IF_MATCH, "нова")
                        .with(student()))
                .andExpect(status().isBadRequest());
        then(tokens).should(org.mockito.Mockito.never()).revoke(any(), any());
    }

    @Test
    void revokingAnswers204() throws Exception {
        given(currentStudent.requireStudentId()).willReturn(STUDENT);
        mockMvc.perform(delete("/api/student/me/calendar-token").with(student()))
                .andExpect(status().isNoContent());
        then(tokens).should().revoke(STUDENT, null);
    }

    private static org.springframework.security.test.web.servlet.request.SecurityMockMvcRequestPostProcessors
            .JwtRequestPostProcessor student() {
        return TestJwts.user(ACCOUNT, "student1", "STUDENT");
    }
}
