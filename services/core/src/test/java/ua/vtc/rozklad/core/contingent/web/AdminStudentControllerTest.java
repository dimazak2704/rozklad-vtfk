package ua.vtc.rozklad.core.contingent.web;

import static org.hamcrest.Matchers.endsWith;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.mockito.Mockito.never;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.time.LocalDate;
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
import ua.vtc.rozklad.core.contingent.StudentStatus;
import ua.vtc.rozklad.core.contingent.internal.MembershipRules;
import ua.vtc.rozklad.core.contingent.internal.StudentBulkService;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.BulkResult;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDetailDto;
import ua.vtc.rozklad.core.contingent.internal.StudentDtos.StudentDto;
import ua.vtc.rozklad.core.contingent.internal.StudentService;
import ua.vtc.rozklad.core.contingent.internal.SubgroupAssignmentService;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/** HTTP contract of {@code /api/admin/students} and {@code /api/admin/groups/{id}/students}: validation, statuses, security. */
@WebMvcTest({AdminStudentController.class, AdminGroupStudentController.class})
@Import(WebSliceTestConfiguration.class)
class AdminStudentControllerTest {

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private StudentService students;

    @MockitoBean
    private StudentBulkService bulk;

    @MockitoBean
    private SubgroupAssignmentService subgroups;

    @Test
    void invalidStudentIs400WithUkrainianFieldMessages() throws Exception {
        mockMvc.perform(post("/api/admin/students").with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"lastName\":\" \",\"email\":\"не пошта\",\"recordBookNo\":\"%s\"}"
                                .formatted("1".repeat(33))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:validation"))
                .andExpect(jsonPath("$.errors[0].field").value("email"))
                .andExpect(jsonPath("$.errors[0].message").value("Некоректна адреса e-mail."))
                .andExpect(jsonPath("$.errors[1].field").value("firstName"))
                .andExpect(jsonPath("$.errors[1].message").value("не може бути пустим"))
                .andExpect(jsonPath("$.errors[2].field").value("lastName"))
                .andExpect(jsonPath("$.errors[3].field").value("recordBookNo"));
        then(students).should(never()).create(any());
    }

    @Test
    void createdStudentIs201WithLocation() throws Exception {
        UUID id = UUID.randomUUID();
        given(students.create(any())).willReturn(detail(id));

        mockMvc.perform(post("/api/admin/students").with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"lastName\":\"Тестенко\",\"firstName\":\"Марія\"}"))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", endsWith("/api/admin/students/" + id)))
                .andExpect(jsonPath("$.student.shortName").value("Тестенко М."))
                .andExpect(jsonPath("$.student.status").value("NOT_ENROLLED"));
    }

    @Test
    void studentCreatedInAGroupPointsToTheStudent() throws Exception {
        UUID group = UUID.randomUUID();
        UUID id = UUID.randomUUID();
        given(students.createInGroup(eq(group), any())).willReturn(detail(id));

        mockMvc.perform(post("/api/admin/groups/{id}/students", group).with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"lastName\":\"Тестенко\",\"firstName\":\"Марія\",\"enrolledOn\":\"2026-09-01\","
                                + "\"funding\":\"CONTRACT\"}"))
                .andExpect(status().isCreated())
                .andExpect(header().string("Location", endsWith("/api/admin/students/" + id)));

        mockMvc.perform(post("/api/admin/groups/{id}/students", group).with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"lastName\":\"Тестенко\",\"firstName\":\"Марія\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("enrolledOn"));
    }

    @Test
    void membershipRuleViolationIs422WithItsCode() throws Exception {
        UUID id = UUID.randomUUID();
        given(students.changeMembership(eq(id), any())).willThrow(new BusinessRuleException(
                MembershipRules.NOT_STUDYING, "На 01.02.2027 студент не навчається в жодній групі."));

        mockMvc.perform(post("/api/admin/students/{id}/memberships", id).with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"EXPEL\",\"date\":\"2027-02-01\",\"orderRef\":\"№ 12-к\"}"))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:business-rule"))
                .andExpect(jsonPath("$.code").value("STUDENT_NOT_STUDYING"))
                .andExpect(jsonPath("$.detail").value("На 01.02.2027 студент не навчається в жодній групі."));
    }

    @Test
    void membershipChangeNeedsAnActionAndADate() throws Exception {
        mockMvc.perform(post("/api/admin/students/{id}/memberships", UUID.randomUUID()).with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"GRADUATE\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("action"));
        mockMvc.perform(post("/api/admin/students/{id}/memberships", UUID.randomUUID()).with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"LEAVE\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("date"));
    }

    @Test
    void bulkDryRunGoesToThePreview() throws Exception {
        UUID group = UUID.randomUUID();
        given(bulk.preview(any())).willReturn(new BulkResult(true, true, null, LocalDate.of(2026, 9, 1), 1, 0, 0, 0,
                List.of()));

        mockMvc.perform(post("/api/admin/students/bulk").param("dryRun", "true").with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"groupId\":\"%s\",\"enrolledOn\":\"2026-09-01\",\"text\":\"Тестенко Марія\"}"
                                .formatted(group)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.dryRun").value(true))
                .andExpect(jsonPath("$.created").value(1));
        then(bulk).should(never()).apply(any());
    }

    @Test
    void bulkWithRowErrorsIs422WithTheRows() throws Exception {
        given(bulk.apply(any())).willThrow(new BusinessRuleException(StudentBulkService.PASTE_INVALID,
                "У вставці є помилки (рядків: 1). Нічого не збережено.",
                Map.of("rows", List.of(Map.of("line", 1, "action", "ERROR")))));

        mockMvc.perform(post("/api/admin/students/bulk").with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"groupId\":\"%s\",\"enrolledOn\":\"2026-09-01\",\"text\":\"x\"}"
                                .formatted(UUID.randomUUID())))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.code").value("STUDENT_PASTE_INVALID"))
                .andExpect(jsonPath("$.rows[0].action").value("ERROR"));
    }

    @Test
    void bulkNeedsAGroupADateAndText() throws Exception {
        mockMvc.perform(post("/api/admin/students/bulk").with(TestJwts.admin()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"text\":\"\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("enrolledOn"))
                .andExpect(jsonPath("$.errors[1].field").value("groupId"))
                .andExpect(jsonPath("$.errors[2].field").value("text"));
    }

    @Test
    void subgroupAssignmentValidatesItems() throws Exception {
        mockMvc.perform(put("/api/admin/groups/{id}/student-subgroups", UUID.randomUUID())
                        .param("semesterId", UUID.randomUUID().toString()).with(TestJwts.admin())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"items\":[{\"subgroupNumber\":0}]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("items[0].studentId"))
                .andExpect(jsonPath("$.errors[1].field").value("items[0].subgroupNumber"));
        mockMvc.perform(get("/api/admin/groups/{id}/student-subgroups", UUID.randomUUID()).with(TestJwts.admin()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("semesterId"));
    }

    @Test
    void unknownStudentIs404() throws Exception {
        UUID id = UUID.randomUUID();
        given(students.get(eq(id), any())).willThrow(NotFoundException.of("Студента", id));

        mockMvc.perform(get("/api/admin/students/{id}", id).with(TestJwts.admin()))
                .andExpect(status().isNotFound())
                .andExpect(jsonPath("$.detail").value("Студента з ідентифікатором " + id + " не знайдено"));
    }

    @Test
    void anonymousIs401AndTeacherIs403() throws Exception {
        mockMvc.perform(get("/api/admin/students")).andExpect(status().isUnauthorized());
        mockMvc.perform(get("/api/admin/students").with(TestJwts.teacher())).andExpect(status().isForbidden());
        mockMvc.perform(get("/api/admin/groups/{id}/students", UUID.randomUUID()).with(TestJwts.teacher()))
                .andExpect(status().isForbidden());
    }

    private static StudentDetailDto detail(UUID id) {
        return new StudentDetailDto(new StudentDto(id, "Тестенко", "Марія", null, "Тестенко Марія", "Тестенко М.",
                null, null, false, null, StudentStatus.NOT_ENROLLED, null, null, null, 0), List.of(), List.of(), List.of());
    }
}
