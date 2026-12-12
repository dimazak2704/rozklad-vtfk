package ua.vtc.rozklad.core.cabinet.web;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyCollection;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalTime;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.convention.TestBean;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import ua.vtc.rozklad.contracts.ChangeStatus;
import ua.vtc.rozklad.contracts.LessonKind;
import ua.vtc.rozklad.core.cabinet.internal.notify.BotSummaryService;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.AddressedStudent;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.BotAbsences;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.BotGrade;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.BotLesson;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.BotSummaryDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.BotToday;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.DigestEntry;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.DigestGradebook;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.DisciplineDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.GroupDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.MarkDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.SemesterDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.StudentDigestDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.NotifyDtos.SubstitutionStudentsDto;
import ua.vtc.rozklad.core.cabinet.internal.notify.StudentDigestService;
import ua.vtc.rozklad.core.cabinet.internal.notify.SubstitutionAudienceService;
import ua.vtc.rozklad.core.journal.ColumnKind;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.shared.error.NotFoundException;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;
import ua.vtc.rozklad.core.timetable.LessonViewKind;

/**
 * Contracts of the cabinet's internals for notification: each answer is exactly its shared fixture in
 * {@code testdata/contracts/notify/} that lane 2-4a codes against; 404 for unknown ids; {@code since} bounds; only the
 * notification service may call them.
 */
@WebMvcTest(InternalNotifyCabinetController.class)
@Import(WebSliceTestConfiguration.class)
class InternalNotifyCabinetControllerTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final UUID STUDENT = UUID.fromString("5a1d0000-0000-4000-8000-000000000001");
    private static final UUID ACCOUNT = UUID.fromString("ac000000-0000-4000-8000-000000000001");
    private static final UUID GROUP = UUID.fromString("6b000000-0000-4000-8000-000000000001");
    private static final UUID SEMESTER = UUID.fromString("5e000000-0000-4000-8000-000000000001");
    private static final UUID GRADEBOOK = UUID.fromString("9b000000-0000-4000-8000-000000000001");

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private StudentDigestService digests;

    @MockitoBean
    private BotSummaryService summaries;

    @MockitoBean
    private SubstitutionAudienceService audiences;

    @TestBean
    private Clock clock;

    static Clock clock() {
        return Clock.fixed(Instant.parse("2026-11-20T17:00:00Z"), java.time.ZoneId.of("Europe/Kyiv"));
    }

    @Test
    void theDigestMatchesTheSharedFixture() throws Exception {
        Instant since = Instant.parse("2026-11-20T08:00:00Z");
        given(digests.digest(eq(STUDENT), eq(since), anyCollection())).willReturn(new StudentDigestDto(STUDENT,
                ACCOUNT, since, Instant.parse("2026-11-20T17:00:00Z"), 2, List.of(new DigestGradebook(GRADEBOOK,
                SEMESTER, new GroupDto(GROUP, "4КІ1"), new DisciplineDto(
                UUID.fromString("d1000000-0000-4000-8000-000000000001"), "СТП", "Сучасні технології проєктування"),
                GradeScale.FIVE, List.of(
                new DigestEntry(UUID.fromString("c0000000-0000-4000-8000-000000000001"), ColumnKind.LESSON,
                        LocalDate.of(2026, 11, 20), 2, LessonKind.LAB, null, 5, null, "Добре оформлений звіт", null,
                        Instant.parse("2026-11-20T09:40:00Z")),
                new DigestEntry(UUID.fromString("c0000000-0000-4000-8000-000000000002"), ColumnKind.LESSON,
                        LocalDate.of(2026, 11, 20), 3, LessonKind.LECTURE, null, null,
                        new MarkDto("н", "Відсутність", true, false), null, null,
                        Instant.parse("2026-11-20T11:05:00Z")))))));

        String body = mockMvc.perform(get("/api/internal/notify/students/{id}/digest", STUDENT)
                        .param("since", "2026-11-20T08:00:00Z").with(TestJwts.service()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);

        assertThat(JSON.readTree(body)).isEqualTo(fixture("student-digest.json"));
    }

    @Test
    void theDigestPassesTheChangedGradebooks() throws Exception {
        UUID other = UUID.randomUUID();
        given(digests.digest(any(), any(), anyCollection())).willReturn(new StudentDigestDto(STUDENT, null,
                Instant.parse("2026-11-20T08:00:00Z"), Instant.parse("2026-11-20T17:00:00Z"), 0, List.of()));

        mockMvc.perform(get("/api/internal/notify/students/{id}/digest", STUDENT)
                        .param("since", "2026-11-20T08:00:00Z")
                        .param("gradebookId", GRADEBOOK.toString(), other.toString())
                        .with(TestJwts.service()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accountId").isEmpty())
                .andExpect(jsonPath("$.gradebooks").isEmpty());

        then(digests).should().digest(STUDENT, Instant.parse("2026-11-20T08:00:00Z"), List.of(GRADEBOOK, other));
    }

    @Test
    void sinceIsRequiredAndBounded() throws Exception {
        mockMvc.perform(get("/api/internal/notify/students/{id}/digest", STUDENT).with(TestJwts.service()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("since"));
        mockMvc.perform(get("/api/internal/notify/students/{id}/digest", STUDENT)
                        .param("since", "2026-10-01T00:00:00Z").with(TestJwts.service()))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("since"));
        mockMvc.perform(get("/api/internal/notify/students/{id}/digest", STUDENT)
                        .param("since", "вчора").with(TestJwts.service()))
                .andExpect(status().isBadRequest());
        then(digests).shouldHaveNoInteractions();
    }

    @Test
    void theBotSummaryMatchesTheSharedFixture() throws Exception {
        given(summaries.summary(STUDENT)).willReturn(new BotSummaryDto(STUDENT, ACCOUNT, LocalDate.of(2026, 11, 20),
                new GroupDto(GROUP, "4КІ1"), new BotToday(true, null, List.of(new BotLesson(2,
                LocalTime.of(9, 50), LocalTime.of(10, 50), "СТП", "Тестенко О.П.", "204", 1,
                LessonViewKind.SUBSTITUTED, true, false))), new SemesterDto(SEMESTER, "I семестр 2026/2027"),
                List.of(new BotGrade(GRADEBOOK, "СТП", GradeScale.FIVE, new BigDecimal("4.33"), 3,
                        new BigDecimal("4"), 0, 0)), new BotAbsences(2, 4, 2, 2)));

        String body = mockMvc.perform(get("/api/internal/notify/students/{id}/bot-summary", STUDENT)
                        .with(TestJwts.service()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);

        assertThat(JSON.readTree(body)).isEqualTo(fixture("student-bot-summary.json"));
    }

    @Test
    void theSubstitutionAudienceMatchesTheSharedFixture() throws Exception {
        UUID change = UUID.fromString("c4000000-0000-4000-8000-000000000001");
        given(audiences.students(change)).willReturn(new SubstitutionStudentsDto(change, LocalDate.of(2026, 11, 20),
                2, 2, new GroupDto(GROUP, "4КІ1"), 1, ChangeStatus.APPLIED,
                List.of(new AddressedStudent(STUDENT, ACCOUNT))));

        String body = mockMvc.perform(get("/api/internal/notify/substitutions/{id}/students", change)
                        .with(TestJwts.service()))
                .andExpect(status().isOk())
                .andReturn().getResponse().getContentAsString(StandardCharsets.UTF_8);

        assertThat(JSON.readTree(body)).isEqualTo(fixture("substitution-students.json"));
    }

    @Test
    void unknownIdsAre404() throws Exception {
        UUID unknown = UUID.randomUUID();
        given(summaries.summary(unknown)).willThrow(new NotFoundException("Студента не знайдено"));
        given(audiences.students(unknown)).willThrow(new NotFoundException("Зміну розкладу не знайдено"));
        given(digests.digest(eq(unknown), any(), anyCollection()))
                .willThrow(new NotFoundException("Студента не знайдено"));

        mockMvc.perform(get("/api/internal/notify/students/{id}/bot-summary", unknown).with(TestJwts.service()))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/internal/notify/substitutions/{id}/students", unknown).with(TestJwts.service()))
                .andExpect(status().isNotFound());
        mockMvc.perform(get("/api/internal/notify/students/{id}/digest", unknown)
                        .param("since", "2026-11-20T08:00:00Z").with(TestJwts.service()))
                .andExpect(status().isNotFound());
    }

    @Test
    void onlyTheNotificationServiceReadsThem() throws Exception {
        for (String path : List.of("/api/internal/notify/students/" + STUDENT + "/bot-summary",
                "/api/internal/notify/students/" + STUDENT + "/digest?since=2026-11-20T08:00:00Z",
                "/api/internal/notify/substitutions/" + UUID.randomUUID() + "/students")) {
            mockMvc.perform(get(path)).andExpect(status().isUnauthorized());
            mockMvc.perform(get(path).with(TestJwts.admin())).andExpect(status().isForbidden());
            mockMvc.perform(get(path).with(TestJwts.teacher())).andExpect(status().isForbidden());
            mockMvc.perform(get(path).with(TestJwts.importerService())).andExpect(status().isForbidden());
            mockMvc.perform(get(path).with(TestJwts.user(ACCOUNT, "student1", "STUDENT")))
                    .andExpect(status().isForbidden());
        }
        then(digests).shouldHaveNoInteractions();
        then(summaries).shouldHaveNoInteractions();
        then(audiences).shouldHaveNoInteractions();
    }

    static JsonNode fixture(String name) throws Exception {
        String relative = "testdata/contracts/notify/" + name;
        Path dir = Path.of("").toAbsolutePath();
        while (dir != null && !Files.exists(dir.resolve(relative))) {
            dir = dir.getParent();
        }
        if (dir == null) {
            throw new IllegalStateException(relative + " not found above the working directory");
        }
        return JSON.readTree(Files.readString(dir.resolve(relative), StandardCharsets.UTF_8));
    }
}
