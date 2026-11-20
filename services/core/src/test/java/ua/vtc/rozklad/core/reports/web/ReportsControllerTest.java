package ua.vtc.rozklad.core.reports.web;

import static org.hamcrest.Matchers.containsString;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyMap;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import ua.vtc.rozklad.core.reports.ReportChannel;
import ua.vtc.rozklad.core.reports.ReportFormat;
import ua.vtc.rozklad.core.reports.ReportJobStatus;
import ua.vtc.rozklad.core.reports.ReportKind;
import ua.vtc.rozklad.core.reports.ReportParamType;
import ua.vtc.rozklad.core.reports.ReportScope;
import ua.vtc.rozklad.core.reports.internal.DocumentJobService;
import ua.vtc.rozklad.core.reports.internal.DocumentJobService.DownloadedFile;
import ua.vtc.rozklad.core.reports.internal.DocumentJobService.PreviewPage;
import ua.vtc.rozklad.core.reports.internal.DocumentJobService.Submission;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.CatalogEntryDto;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.JobDto;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.ParamDto;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.SignatoriesDto;
import ua.vtc.rozklad.core.reports.internal.ReportDtos.SignatoryDto;
import ua.vtc.rozklad.core.reports.internal.ReportProblems;
import ua.vtc.rozklad.core.reports.internal.SignatoryService;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/** HTTP contract of the three report families and the signatories: statuses, headers, JSON, validation. */
@WebMvcTest({AdminReportsController.class, MyReportsController.class, StudentDocumentsController.class,
        ReportSignatoriesController.class})
@Import(WebSliceTestConfiguration.class)
class ReportsControllerTest {

    private static final UUID JOB = UUID.fromString("0190f0a0-0000-7000-8000-00000000f001");
    private static final byte[] DOCX = {'P', 'K', 3, 4};

    @Autowired
    private MockMvc mvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private DocumentJobService jobs;

    @MockitoBean
    private SignatoryService signatories;

    @Test
    void theCatalogListsKindsWithTheirParameters() throws Exception {
        when(jobs.catalog(ReportChannel.ADMIN)).thenReturn(List.of(new CatalogEntryDto(ReportKind.of("group-roster"),
                "Список групи", "Опис.", ReportScope.GROUP, List.of(ReportFormat.DOCX, ReportFormat.PDF),
                List.of(new ParamDto("groupId", ReportParamType.GROUP, true, "Група")), false)));

        mvc.perform(get("/api/admin/reports/catalog").with(TestJwts.admin()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].kind").value("group-roster"))
                .andExpect(jsonPath("$[0].formats[1]").value("pdf"))
                .andExpect(jsonPath("$[0].scope").value("GROUP"))
                .andExpect(jsonPath("$[0].params[0].type").value("GROUP"))
                .andExpect(jsonPath("$[0].async").value(false));
    }

    @Test
    void aReadyReportIsTheFileWithItsJobId() throws Exception {
        when(jobs.submit(eq(ReportChannel.STAFF), any(), eq("group-roster"), eq("docx"), anyMap()))
                .thenReturn(new Submission(job(ReportJobStatus.DONE),
                        new DownloadedFile("Список групи 4КІ1.docx", ReportFormat.DOCX.mediaType(), DOCX)));

        mvc.perform(post("/api/me/reports/group-roster").param("format", "docx").with(TestJwts.teacher())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"groupId\":\"" + UUID.randomUUID() + "\"}"))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", ReportFormat.DOCX.mediaType()))
                .andExpect(header().string("Content-Disposition", containsString("attachment")))
                .andExpect(header().string("Content-Disposition", containsString("filename*=UTF-8''")))
                .andExpect(header().string(ReportEndpoints.JOB_ID_HEADER, JOB.toString()))
                .andExpect(header().string("Cache-Control", "no-store"))
                .andExpect(content().bytes(DOCX));
    }

    @Test
    void aBackgroundReportIs202WithTheJobAndItsLocation() throws Exception {
        when(jobs.submit(eq(ReportChannel.ADMIN), any(), eq("group-roster"), eq("pdf"), isNull()))
                .thenReturn(new Submission(job(ReportJobStatus.PENDING), null));

        mvc.perform(post("/api/admin/reports/group-roster").param("format", "pdf").with(TestJwts.admin()))
                .andExpect(status().isAccepted())
                .andExpect(header().string("Location", containsString("/api/admin/reports/jobs/" + JOB)))
                .andExpect(jsonPath("$.status").value("PENDING"))
                .andExpect(jsonPath("$.format").value("pdf"))
                .andExpect(jsonPath("$.kind").value("group-roster"));
    }

    @Test
    void theFormatIsRequiredAndAProblemKeepsItsCode() throws Exception {
        mvc.perform(post("/api/admin/reports/group-roster").with(TestJwts.admin()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("format"));

        when(jobs.submit(any(), any(), anyString(), anyString(), any()))
                .thenThrow(ReportProblems.converterUnavailable(null));
        mvc.perform(post("/api/admin/reports/group-roster").param("format", "pdf").with(TestJwts.admin()))
                .andExpect(status().isServiceUnavailable())
                .andExpect(jsonPath("$.code").value("CONVERTER_UNAVAILABLE"))
                .andExpect(jsonPath("$.detail", containsString("DOCX")));
    }

    @Test
    void jobsFilesAndPreviewsOfTheStudentFamily() throws Exception {
        when(jobs.job(eq(ReportChannel.STUDENT), any(), eq(JOB))).thenReturn(job(ReportJobStatus.DONE));
        when(jobs.file(eq(ReportChannel.STUDENT), any(), eq(JOB)))
                .thenReturn(new DownloadedFile("Довідка.pdf", ReportFormat.PDF.mediaType(), new byte[] {1}));
        when(jobs.preview(eq(ReportChannel.STUDENT), any(), eq(JOB), anyInt()))
                .thenReturn(new PreviewPage(new byte[] {(byte) 0x89, 'P'}, 4));
        var student = TestJwts.user(UUID.randomUUID(), "student1", "STUDENT");

        mvc.perform(get("/api/student/me/documents/jobs/{id}", JOB).with(student))
                .andExpect(status().isOk()).andExpect(jsonPath("$.id").value(JOB.toString()));
        mvc.perform(get("/api/student/me/documents/jobs/{id}/file", JOB).with(student))
                .andExpect(status().isOk()).andExpect(header().string("Content-Type", "application/pdf"));
        mvc.perform(get("/api/student/me/documents/jobs/{id}/preview.png", JOB).param("page", "2").with(student))
                .andExpect(status().isOk())
                .andExpect(header().string("Content-Type", "image/png"))
                .andExpect(header().string(ReportEndpoints.PAGE_COUNT_HEADER, "4"));
        verify(jobs).preview(eq(ReportChannel.STUDENT), any(), eq(JOB), eq(2));
    }

    @Test
    void familiesAreClosedToOtherRoles() throws Exception {
        mvc.perform(get("/api/admin/reports/catalog").with(TestJwts.teacher())).andExpect(status().isForbidden());
        mvc.perform(get("/api/student/me/documents/catalog").with(TestJwts.teacher()))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/me/reports/catalog")).andExpect(status().isUnauthorized());
        verifyNoInteractions(jobs);
    }

    @Test
    void signatoriesAreReadAndReplacedWithValidation() throws Exception {
        when(signatories.get("group-roster")).thenReturn(new SignatoriesDto(ReportKind.of("group-roster"), null,
                List.of()));
        when(signatories.replace(eq("group-roster"), any(), eq("admin"))).thenReturn(new SignatoriesDto(
                ReportKind.of("group-roster"), 0L, List.of(new SignatoryDto("Завідувач відділення", "П. Тестовий"))));

        mvc.perform(get("/api/admin/reports/signatories/group-roster").with(TestJwts.admin()))
                .andExpect(status().isOk()).andExpect(jsonPath("$.version").doesNotExist());
        mvc.perform(put("/api/admin/reports/signatories/group-roster").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":null,\"signatories\":[{\"title\":\"Завідувач відділення\","
                                + "\"fullName\":\"П. Тестовий\"}]}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.version").value(0))
                .andExpect(jsonPath("$.signatories[0].title").value("Завідувач відділення"));
        mvc.perform(put("/api/admin/reports/signatories/group-roster").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"version\":3,\"signatories\":[{\"title\":\" \"}]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field", containsString("title")));
        mvc.perform(put("/api/admin/reports/signatories/group-roster").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"version\":3}"))
                .andExpect(status().isBadRequest());
        mvc.perform(put("/api/admin/reports/signatories/group-roster").with(TestJwts.teacher())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"signatories\":[]}"))
                .andExpect(status().isForbidden());
    }

    @Test
    void aStaleSignatoryListIs409() throws Exception {
        when(signatories.replace(any(), any(), any())).thenThrow(ReportProblems.signatoriesChanged());

        mvc.perform(put("/api/admin/reports/signatories/group-roster").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON).content("{\"version\":1,\"signatories\":[]}"))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("SIGNATORIES_CHANGED"));
    }

    private static JobDto job(ReportJobStatus status) {
        Instant at = Instant.parse("2026-11-20T08:00:00Z");
        return new JobDto(JOB, ReportKind.of("group-roster"), "Список групи",
                status == ReportJobStatus.PENDING ? ReportFormat.PDF : ReportFormat.DOCX, status,
                status == ReportJobStatus.DONE ? "Список групи 4КІ1.docx" : null, null, null, null, at, null,
                at.plusSeconds(7 * 24 * 3600), null);
    }
}
