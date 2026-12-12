package ua.vtc.rozklad.core.contingent.web;

import jakarta.validation.Valid;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.UUID;
import org.springframework.http.ContentDisposition;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RequestPart;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.multipart.MultipartFile;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.ApplyRequest;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.DryRunRequest;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.ImportPreview;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.ImportResult;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportDtos.PreviewParams;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportException;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterImportService;
import ua.vtc.rozklad.core.contingent.internal.roster.RosterTemplate;
import ua.vtc.rozklad.core.identity.CurrentUserService;

/**
 * Group-list import from any Excel/CSV file (S-10), ADMIN only ({@code /api/admin/**}):
 * <pre>
 * POST /api/admin/students/import/preview   multipart: file, enrolledOn, groupId?, semesterId?, orderRef?
 *      → ImportPreview {suggestionId, version, mapping, mappingSource RULES|AI|DEMO|MANUAL, confidence, ai, bulk[]}
 * POST /api/admin/students/import/dry-run   {suggestionId, overrides?, askAi?} → ImportPreview
 * POST /api/admin/students/import/apply     {suggestionId, overrides?, version} → ImportResult
 *      404 ROSTER_IMPORT_NOT_FOUND · 409 ROSTER_IMPORT_STALE · 422 ROSTER_IMPORT_INVALID | ROSTER_LAYOUT_INVALID
 * GET  /api/admin/students/import/template.xlsx → the empty template
 * </pre>
 * File problems: 413 {@code ROSTER_FILE_TOO_LARGE}, 422 {@code ROSTER_FILE_*} with a Ukrainian hint (ODS → save as
 * .xlsx).
 */
@RestController
@RequestMapping("/api/admin/students/import")
class AdminStudentImportController {

    private static final MediaType XLSX =
            MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
    private static final long MAX_BYTES = 5L * 1024 * 1024;

    private final RosterImportService imports;
    private final RosterTemplate template;
    private final CurrentUserService currentUser;

    AdminStudentImportController(RosterImportService imports, RosterTemplate template, CurrentUserService currentUser) {
        this.imports = imports;
        this.template = template;
        this.currentUser = currentUser;
    }

    @PostMapping(path = "/preview", consumes = MediaType.MULTIPART_FORM_DATA_VALUE)
    ImportPreview preview(@RequestPart("file") MultipartFile file,
                          @RequestParam(required = false) LocalDate enrolledOn,
                          @RequestParam(required = false) UUID groupId,
                          @RequestParam(required = false) UUID semesterId,
                          @RequestParam(required = false) String orderRef) throws IOException {
        if (file.getSize() > MAX_BYTES) {
            throw RosterImportException.tooLarge(MAX_BYTES);
        }
        return imports.preview(file.getBytes(), new PreviewParams(groupId, enrolledOn, semesterId, blankToNull(orderRef)),
                currentUser.require().id());
    }

    @PostMapping("/dry-run")
    ImportPreview dryRun(@Valid @RequestBody DryRunRequest request) {
        return imports.dryRun(request, currentUser.require().id());
    }

    @PostMapping("/apply")
    ImportResult apply(@Valid @RequestBody ApplyRequest request) {
        return imports.apply(request, currentUser.require().id());
    }

    @GetMapping("/template.xlsx")
    ResponseEntity<byte[]> template() {
        return ResponseEntity.ok()
                .contentType(XLSX)
                .header(HttpHeaders.CONTENT_DISPOSITION, ContentDisposition.attachment()
                        .filename("Шаблон списку групи.xlsx", StandardCharsets.UTF_8).build().toString())
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body(template.xlsx());
    }

    private static String blankToNull(String value) {
        return value == null || value.isBlank() ? null : value.strip();
    }
}
