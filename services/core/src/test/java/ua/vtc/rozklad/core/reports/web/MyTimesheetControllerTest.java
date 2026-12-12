package ua.vtc.rozklad.core.reports.web;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.LocalDate;
import java.time.YearMonth;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import ua.vtc.rozklad.core.accounting.AccountingStatus;
import ua.vtc.rozklad.core.catalog.CatalogQueries;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.Employment;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.catalog.TeacherInfo;
import ua.vtc.rozklad.core.catalog.TeacherRef;
import ua.vtc.rozklad.core.reports.internal.ReportAccess;
import ua.vtc.rozklad.core.reports.internal.TeacherTimesheet;
import ua.vtc.rozklad.core.reports.internal.TeacherTimesheetBuilder;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/** HTTP contract of «Мій табель»: own timesheet by default, month validation, who may read whose timesheet. */
@WebMvcTest(MyTimesheetController.class)
@Import({WebSliceTestConfiguration.class, ReportAccess.class})
class MyTimesheetControllerTest {

    private static final UUID TEACHER = UUID.fromString("0190f0a0-0000-7000-8000-0000000000c1");
    private static final UUID OTHER = UUID.fromString("0190f0a0-0000-7000-8000-0000000000c2");
    private static final TeacherInfo OWN = new TeacherInfo(TEACHER, "Гнатюк", "Марта", null, "Гнатюк М.",
            "Гнатюк М.", null, Employment.STAFF, true, TestJwts.KRENTSIN_ID);

    @Autowired
    private MockMvc mvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private TeacherTimesheetBuilder timesheets;

    @MockitoBean
    private CatalogQueries catalog;

    @Test
    void aTeacherReadsTheirOwnTimesheetOfTheGivenMonth() throws Exception {
        when(catalog.teacherByAccount(TestJwts.KRENTSIN_ID)).thenReturn(Optional.of(OWN));
        when(timesheets.timesheet(eq(TEACHER), eq(YearMonth.of(2026, 10)), any())).thenReturn(sheet());

        mvc.perform(get("/api/me/reports/timesheet").param("month", "2026-10").with(TestJwts.teacher()))
                .andExpect(status().isOk())
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(jsonPath("$.month").value("2026-10"))
                .andExpect(jsonPath("$.teacher.shortName").value("Гнатюк М."))
                .andExpect(jsonPath("$.rows[0].group.code").value("4КІ1"))
                .andExpect(jsonPath("$.rows[0].days[0].pairs[0]").value(2))
                .andExpect(jsonPath("$.rows[0].totalHours").value(4))
                .andExpect(jsonPath("$.rows[0].progress.status").value("ON_TRACK"))
                .andExpect(jsonPath("$.totals.heldHours").value(2))
                .andExpect(jsonPath("$.totals.totalHours").value(4));
    }

    @Test
    void withoutAMonthTheCurrentOneIsRead() throws Exception {
        when(catalog.teacherByAccount(TestJwts.KRENTSIN_ID)).thenReturn(Optional.of(OWN));
        when(timesheets.timesheet(eq(TEACHER), any(), any())).thenReturn(sheet());

        mvc.perform(get("/api/me/reports/timesheet").with(TestJwts.teacher())).andExpect(status().isOk());

        verify(timesheets).timesheet(eq(TEACHER), eq(YearMonth.now(java.time.Clock.system(
                java.time.ZoneId.of("Europe/Kyiv")))), any());
    }

    @Test
    void aMalformedMonthIs400() throws Exception {
        when(catalog.teacherByAccount(TestJwts.KRENTSIN_ID)).thenReturn(Optional.of(OWN));

        mvc.perform(get("/api/me/reports/timesheet").param("month", "2026-13").with(TestJwts.teacher()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("month"));
        mvc.perform(get("/api/me/reports/timesheet").param("month", "1999-01").with(TestJwts.teacher()))
                .andExpect(status().isBadRequest());
        verifyNoInteractions(timesheets);
    }

    @Test
    void anAccountWithoutATeacherIs403() throws Exception {
        when(catalog.teacherByAccount(TestJwts.KRENTSIN_ID)).thenReturn(Optional.empty());

        mvc.perform(get("/api/me/reports/timesheet").with(TestJwts.teacher()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("ACCOUNT_NOT_LINKED_TO_TEACHER"));
        verifyNoInteractions(timesheets);
    }

    @Test
    void aTeacherCannotReadAColleaguesTimesheet() throws Exception {
        when(catalog.teacherByAccount(TestJwts.KRENTSIN_ID)).thenReturn(Optional.of(OWN));

        mvc.perform(get("/api/me/reports/timesheet").param("teacherId", OTHER.toString()).with(TestJwts.teacher()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("REPORT_FORBIDDEN"));
        verifyNoInteractions(timesheets);
    }

    @Test
    void anAdminReadsAnyTeacher() throws Exception {
        when(timesheets.timesheet(eq(OTHER), eq(YearMonth.of(2026, 11)), any())).thenReturn(sheet());

        mvc.perform(get("/api/me/reports/timesheet").param("teacherId", OTHER.toString()).param("month", "2026-11")
                        .with(TestJwts.admin()))
                .andExpect(status().isOk());
    }

    @Test
    void studentsAndGuestsAreRefused() throws Exception {
        mvc.perform(get("/api/me/reports/timesheet")).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/me/reports/timesheet")
                        .with(TestJwts.user(UUID.randomUUID(), "student1", "STUDENT")))
                .andExpect(status().isForbidden());
    }

    private static TeacherTimesheet sheet() {
        var day = new TeacherTimesheet.Day(5, 2, 2, List.of(2, 3));
        var row = new TeacherTimesheet.Row(new GroupRef(UUID.randomUUID(), "4КІ1", 4),
                new DisciplineRef(UUID.randomUUID(), "ОП", "Основи програмування", null), 0, List.of(day), 2, 2, 2,
                0, 0, false, new TeacherTimesheet.Progress(60, 30, 60, AccountingStatus.ON_TRACK));
        return new TeacherTimesheet("2026-10", LocalDate.of(2026, 10, 5), new TeacherRef(TEACHER, "Гнатюк М.",
                "Гнатюк М."), 31, 2, List.of(row), new TeacherTimesheet.Totals(2, 2, 2, 0, 0, List.of(day)));
    }
}
