package ua.vtc.rozklad.core.journal.web;

import jakarta.validation.Valid;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.UUID;
import org.springframework.http.CacheControl;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ua.vtc.rozklad.core.journal.internal.CustomColumnService;
import ua.vtc.rozklad.core.journal.internal.EntryBatchService;
import ua.vtc.rozklad.core.journal.internal.GradeScaleService;
import ua.vtc.rozklad.core.journal.internal.GradebookCsv;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.AuditDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.ColumnRequest;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryBatchRequest;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryBatchResponse;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.EntryOpResult;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookColumnDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradeScaleDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradeScaleRequest;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.GradebookSummaryDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.RestoreRequest;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.StudentLabelDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.StudentLabelRequest;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.SubgroupAssignmentDto;
import ua.vtc.rozklad.core.journal.internal.GradebookDtos.SubgroupsRequest;
import ua.vtc.rozklad.core.journal.internal.GradebookReadService;
import ua.vtc.rozklad.core.journal.internal.GradebookReadService.GradebookRead;
import ua.vtc.rozklad.core.journal.internal.GradebookSubgroupService;
import ua.vtc.rozklad.core.journal.internal.JournalHistoryService;
import ua.vtc.rozklad.core.journal.internal.StudentLabelService;
import ua.vtc.rozklad.core.shared.web.Created;
import ua.vtc.rozklad.core.shared.web.PageQuery;
import ua.vtc.rozklad.core.shared.web.PageResponse;

/**
 * {@code /api/me/journal/gradebooks}: the caller's gradebooks and everything done inside one (design §5, §11). The
 * role is resolved per request (owner, substitute, curator, ADMIN; nobody else: 403 {@code JOURNAL_NOT_OWNER}).
 * The read carries an ETag and answers {@code If-None-Match} with 304; it is private to the caller.
 */
@RestController
@RequestMapping("/api/me/journal/gradebooks")
class MyGradebookController {

    private final GradebookReadService reads;
    private final EntryBatchService batches;
    private final CustomColumnService columns;
    private final JournalHistoryService history;
    private final StudentLabelService studentLabels;
    private final GradebookSubgroupService subgroups;
    private final GradeScaleService scales;

    @SuppressWarnings("java:S107") // один контролер на весь журнал викладача
    MyGradebookController(GradebookReadService reads, EntryBatchService batches, CustomColumnService columns,
                          JournalHistoryService history, StudentLabelService studentLabels,
                          GradebookSubgroupService subgroups, GradeScaleService scales) {
        this.reads = reads;
        this.batches = batches;
        this.columns = columns;
        this.history = history;
        this.studentLabels = studentLabels;
        this.subgroups = subgroups;
        this.scales = scales;
    }

    @GetMapping
    List<GradebookSummaryDto> list(@RequestParam(required = false) UUID semesterId) {
        return reads.mine(semesterId);
    }

    /** {@code range}: {@code all} (default) or one control period, {@code kp<N>} (J-01). */
    @GetMapping("/{id}")
    ResponseEntity<GradebookDto> read(@PathVariable UUID id,
                                      @RequestHeader(name = HttpHeaders.IF_NONE_MATCH, required = false)
                                      String ifNoneMatch,
                                      @RequestParam(required = false) String range) {
        GradebookRead read = reads.read(id, ifNoneMatch, range);
        ResponseEntity.BodyBuilder response = ResponseEntity
                .status(read.body() == null ? HttpStatus.NOT_MODIFIED : HttpStatus.OK)
                .eTag(read.etag())
                .cacheControl(CacheControl.noCache().cachePrivate())
                .varyBy(HttpHeaders.AUTHORIZATION);
        return read.body() == null ? response.build() : response.body(read.body());
    }

    @GetMapping("/{id}/export.csv")
    ResponseEntity<byte[]> exportCsv(@PathVariable UUID id) {
        GradebookDto gradebook = reads.read(id);
        return ResponseEntity.ok()
                .header(HttpHeaders.CONTENT_TYPE, GradebookCsv.CONTENT_TYPE)
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename(GradebookCsv.fileName(gradebook), StandardCharsets.UTF_8).build().toString())
                .cacheControl(CacheControl.noStore())
                .body(GradebookCsv.render(gradebook));
    }

    @PostMapping("/{id}/entries/batch")
    EntryBatchResponse batch(@PathVariable UUID id, @Valid @RequestBody EntryBatchRequest request) {
        return batches.apply(id, request);
    }

    @PostMapping("/{id}/columns")
    ResponseEntity<GradebookColumnDto> createColumn(@PathVariable UUID id,
                                                    @Valid @RequestBody ColumnRequest request) {
        GradebookColumnDto created = columns.create(id, request);
        return Created.at(created.id(), created);
    }

    @PutMapping("/{id}/columns/{columnId}")
    GradebookColumnDto updateColumn(@PathVariable UUID id, @PathVariable UUID columnId,
                                    @Valid @RequestBody ColumnRequest request) {
        return columns.update(id, columnId, request);
    }

    @DeleteMapping("/{id}/columns/{columnId}")
    ResponseEntity<Void> deleteColumn(@PathVariable UUID id, @PathVariable UUID columnId,
                                      @RequestParam(required = false) Long version,
                                      @RequestParam(defaultValue = "false") boolean withEntries,
                                      @RequestParam(required = false) String reason) {
        columns.delete(id, columnId, version, withEntries, reason);
        return ResponseEntity.noContent().build();
    }

    @GetMapping("/{id}/history")
    PageResponse<AuditDto> history(@PathVariable UUID id, @RequestParam(required = false) UUID columnId,
                                   @RequestParam(required = false) UUID studentId, PageQuery page) {
        return history.history(id, columnId, studentId, page);
    }

    @PostMapping("/{id}/history/{auditId}/restore")
    EntryOpResult restore(@PathVariable UUID id, @PathVariable UUID auditId,
                          @Valid @RequestBody(required = false) RestoreRequest request) {
        return history.restore(id, auditId, request == null ? null : request.reason());
    }

    @GetMapping("/{id}/student-labels")
    List<StudentLabelDto> studentLabels(@PathVariable UUID id) {
        return studentLabels.list(id);
    }

    @PostMapping("/{id}/student-labels")
    ResponseEntity<StudentLabelDto> createStudentLabel(@PathVariable UUID id,
                                                       @Valid @RequestBody StudentLabelRequest request) {
        StudentLabelDto created = studentLabels.create(id, request);
        return Created.at(created.id(), created);
    }

    @PutMapping("/{id}/student-labels/{labelId}")
    StudentLabelDto updateStudentLabel(@PathVariable UUID id, @PathVariable UUID labelId,
                                       @Valid @RequestBody StudentLabelRequest request) {
        return studentLabels.update(id, labelId, request);
    }

    @DeleteMapping("/{id}/student-labels/{labelId}")
    ResponseEntity<Void> deleteStudentLabel(@PathVariable UUID id, @PathVariable UUID labelId,
                                            @RequestParam(required = false) Long version,
                                            @RequestParam(required = false) String reason) {
        studentLabels.delete(id, labelId, version, reason);
        return ResponseEntity.noContent().build();
    }

    @PutMapping("/{id}/grade-scale")
    GradeScaleDto updateGradeScale(@PathVariable UUID id, @Valid @RequestBody GradeScaleRequest request) {
        return scales.updateGradebookScale(id, request);
    }

    @GetMapping("/{id}/subgroups")
    List<SubgroupAssignmentDto> subgroups(@PathVariable UUID id) {
        return subgroups.list(id);
    }

    @PutMapping("/{id}/subgroups")
    List<SubgroupAssignmentDto> assignSubgroups(@PathVariable UUID id, @Valid @RequestBody SubgroupsRequest request) {
        return subgroups.assign(id, request);
    }
}
