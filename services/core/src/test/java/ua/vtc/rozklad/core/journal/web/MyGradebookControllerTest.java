package ua.vtc.rozklad.core.journal.web;

import static org.hamcrest.Matchers.containsString;
import static org.hamcrest.Matchers.startsWith;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.BDDMockito.given;
import static org.mockito.BDDMockito.then;
import static org.mockito.BDDMockito.willThrow;
import static org.mockito.Mockito.never;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.util.Collections;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import ua.vtc.rozklad.core.journal.GradeScale;
import ua.vtc.rozklad.core.journal.GradeScaleSource;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradeScaleDto;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.WebMvcTest;
import org.springframework.context.annotation.Import;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.security.oauth2.jwt.JwtDecoder;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import ua.vtc.rozklad.core.catalog.DisciplineRef;
import ua.vtc.rozklad.core.catalog.GroupRef;
import ua.vtc.rozklad.core.journal.GradebookRole;
import ua.vtc.rozklad.core.journal.internal.CustomColumnService;
import ua.vtc.rozklad.core.journal.internal.EntryBatchService;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryOpResult;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookSummaryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.OpProblem;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.OpStatus;
import ua.vtc.rozklad.core.journal.internal.GradebookReadService;
import ua.vtc.rozklad.core.journal.internal.GradebookReadService.GradebookRead;
import ua.vtc.rozklad.core.journal.internal.GradeScaleService;
import ua.vtc.rozklad.core.journal.internal.GradebookSubgroupService;
import ua.vtc.rozklad.core.journal.internal.JournalHistoryService;
import ua.vtc.rozklad.core.journal.internal.JournalProblems;
import ua.vtc.rozklad.core.journal.internal.StudentLabelService;
import ua.vtc.rozklad.core.shared.error.BusinessRuleException;
import ua.vtc.rozklad.core.support.TestJwts;
import ua.vtc.rozklad.core.support.WebSliceTestConfiguration;

/**
 * HTTP contract of {@code /api/me/journal/gradebooks}: validation messages in Ukrainian, the codes of 403, 409 and
 * 422, ETag and 304 with private caching, the CSV download and 401 without a token.
 */
@WebMvcTest(MyGradebookController.class)
@Import(WebSliceTestConfiguration.class)
class MyGradebookControllerTest {

    private static final UUID ID = UUID.randomUUID();
    private static final String BATCH = "/api/me/journal/gradebooks/{id}/entries/batch";

    @Autowired
    private MockMvc mockMvc;

    @MockitoBean
    private JwtDecoder jwtDecoder;

    @MockitoBean
    private GradebookReadService reads;

    @MockitoBean
    private EntryBatchService batches;

    @MockitoBean
    private CustomColumnService columns;

    @MockitoBean
    private JournalHistoryService history;

    @MockitoBean
    private StudentLabelService studentLabels;

    @MockitoBean
    private GradebookSubgroupService subgroups;

    @MockitoBean
    private GradeScaleService scales;

    @Test
    void anEmptyOrUnknownBatchIs400WithUkrainianMessages() throws Exception {
        mockMvc.perform(post(BATCH, ID).with(TestJwts.teacher()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"ops\":[]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:validation"))
                .andExpect(jsonPath("$.errors[?(@.field=='ops')].message").value("Немає жодної дії."))
                .andExpect(jsonPath("$.errors[?(@.field=='source')].message").value("Вкажіть джерело запису."))
                .andExpect(jsonPath("$.errors[?(@.field=='atomic')].message")
                        .value("Вкажіть, чи пакет атомарний."));
        mockMvc.perform(post(BATCH, ID).with(TestJwts.teacher()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":true,\"source\":\"FAX\",\"ops\":[]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("source"));
        String op = "{\"opId\":\"%s\",\"columnId\":\"%s\",\"studentId\":\"%s\",\"grade\":5}"
                .formatted(UUID.randomUUID(), UUID.randomUUID(), UUID.randomUUID());
        mockMvc.perform(post(BATCH, ID).with(TestJwts.teacher()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":false,\"source\":\"GRID\",\"ops\":[%s]}"
                                .formatted(String.join(",", Collections.nCopies(501, op)))))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("ops"))
                .andExpect(jsonPath("$.errors[0].message").value("Не більше 500 дій за раз."));
        mockMvc.perform(post(BATCH, ID).with(TestJwts.teacher()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":false,\"source\":\"GRID\",\"ops\":[{\"grade\":5}]}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[?(@.field=='ops[0].opId')]").exists());
        then(batches).should(never()).apply(any(), any());
    }

    @Test
    void aRejectedAtomicBatchIs422WithEveryResult() throws Exception {
        UUID opId = UUID.randomUUID();
        given(batches.apply(eq(ID), any())).willThrow(new BusinessRuleException(JournalProblems.BATCH_REJECTED,
                "Пакет відхилено: частину клітинок записати не можна, нічого не збережено.",
                Map.of("results", List.of(new EntryOpResult(opId, OpStatus.REJECTED, null, null,
                        new OpProblem(JournalProblems.PAIR_NOT_STARTED, "Пара ще не почалася."))))));

        mockMvc.perform(post(BATCH, ID).with(TestJwts.teacher()).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"atomic\":true,\"source\":\"PASTE\",\"ops\":[{\"opId\":\"%s\",\"columnId\":\"%s\","
                                .formatted(opId, UUID.randomUUID()) + "\"studentId\":\"%s\",\"grade\":5}]}"
                                .formatted(UUID.randomUUID())))
                .andExpect(status().isUnprocessableContent())
                .andExpect(jsonPath("$.type").value("urn:rozklad:problem:business-rule"))
                .andExpect(jsonPath("$.code").value("GRADEBOOK_BATCH_REJECTED"))
                .andExpect(jsonPath("$.results[0].opId").value(opId.toString()))
                .andExpect(jsonPath("$.results[0].problem.code").value("PAIR_NOT_STARTED"));
    }

    @Test
    void theReadCarriesAPrivateEtagAndAnswers304() throws Exception {
        given(reads.read(ID, null, null)).willReturn(new GradebookRead("\"r3-abc\"", gradebook()));
        given(reads.read(ID, "\"r3-abc\"", null)).willReturn(new GradebookRead("\"r3-abc\"", null));

        mockMvc.perform(get("/api/me/journal/gradebooks/{id}", ID).with(TestJwts.teacher()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.ETAG, "\"r3-abc\""))
                .andExpect(header().string(HttpHeaders.CACHE_CONTROL, "no-cache, private"))
                .andExpect(header().string(HttpHeaders.VARY, containsString("Authorization")))
                .andExpect(jsonPath("$.revision").value(3))
                .andExpect(jsonPath("$.gradebook.role").value("OWNER"));
        mockMvc.perform(get("/api/me/journal/gradebooks/{id}", ID).with(TestJwts.teacher())
                        .header(HttpHeaders.IF_NONE_MATCH, "\"r3-abc\""))
                .andExpect(status().isNotModified())
                .andExpect(header().string(HttpHeaders.ETAG, "\"r3-abc\""));
    }

    @Test
    void someoneElsesGradebookIs403WithItsCode() throws Exception {
        given(reads.read(ID, null, null)).willThrow(JournalProblems.notOwner("Цей журнал вам недоступний."));

        mockMvc.perform(get("/api/me/journal/gradebooks/{id}", ID).with(TestJwts.teacher()))
                .andExpect(status().isForbidden())
                .andExpect(jsonPath("$.code").value("JOURNAL_NOT_OWNER"))
                .andExpect(jsonPath("$.detail").value("Цей журнал вам недоступний."));
        mockMvc.perform(get("/api/me/journal/gradebooks/{id}", ID))
                .andExpect(status().isUnauthorized());
    }

    @Test
    void aColumnWithEntriesIs409UnlessDeletedWithThem() throws Exception {
        UUID column = UUID.randomUUID();
        willThrow(JournalProblems.columnHasEntries(4)).given(columns).delete(ID, column, 2L, false, null);

        mockMvc.perform(delete("/api/me/journal/gradebooks/{id}/columns/{column}", ID, column).param("version", "2")
                        .with(TestJwts.teacher()))
                .andExpect(status().isConflict())
                .andExpect(jsonPath("$.code").value("COLUMN_HAS_ENTRIES"))
                .andExpect(jsonPath("$.entries").value(4));
        mockMvc.perform(delete("/api/me/journal/gradebooks/{id}/columns/{column}", ID, column).param("version", "2")
                        .param("withEntries", "true").with(TestJwts.teacher()))
                .andExpect(status().isNoContent());
        then(columns).should().delete(ID, column, 2L, true, null);
    }

    /** Title and date are checked by the service (a LESSON column's colour PUT has neither): see GradebookReadIT. */
    @Test
    void aColumnNeedsAKindAndAShortColourToken() throws Exception {
        mockMvc.perform(post("/api/me/journal/gradebooks/{id}/columns", ID).with(TestJwts.teacher())
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"title\":\"Модуль\",\"colour\":\"a-very-long-colour-name\"}"))
                .andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.errors[0].field").value("colour"))
                .andExpect(jsonPath("$.errors[1].field").value("kind"));
        then(columns).should(never()).create(any(), any());
    }

    @Test
    void theCsvIsADownload() throws Exception {
        given(reads.read(ID)).willReturn(gradebook());

        mockMvc.perform(get("/api/me/journal/gradebooks/{id}/export.csv", ID).with(TestJwts.teacher()))
                .andExpect(status().isOk())
                .andExpect(header().string(HttpHeaders.CONTENT_TYPE, startsWith("text/csv")))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, startsWith("attachment;")))
                .andExpect(header().string(HttpHeaders.CONTENT_DISPOSITION, containsString("filename*=UTF-8''")));
    }

    private static GradebookDto gradebook() {
        GradebookSummaryDto summary = new GradebookSummaryDto(ID, UUID.randomUUID(),
                new GroupRef(UUID.randomUUID(), "4КІ1", 4),
                new DisciplineRef(UUID.randomUUID(), "СТП", "Сучасні технології проєктування", null), List.of(),
                GradebookRole.OWNER, false, List.of(), 0, 0, 0, null, 3, GradeScale.FIVE);
        return new GradebookDto(summary, List.of(), List.of(), List.of(), List.of(), List.of(), List.of(),
                List.of(), false, 3, 2, new GradeScaleDto(GradeScale.FIVE, 1, 5, GradeScaleSource.COLLEGE, false, true, 0), List.of(),
                List.of(), List.of(), "all");
    }
}
